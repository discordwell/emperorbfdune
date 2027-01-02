/**
 * What the functions of the mission scripts do, one by one as in the original
 * program. Distances are in tiles, times in ticks (25 a second).
 */
import type { GameContext } from '../../../core/GameContext';
import type { TokInterpreter } from './TokInterpreter';
import type { TokPos } from './TokTypes';
import { FUNC } from './TokTypes';
import { TOK_TYPE_NAMES } from './TokNames';
import { NO_OBJECT } from './ScriptObjects';
import {
  basePoint, entranceFar, entranceNear, entrances, neutralEntrance, placeOf, scriptPoint, sidePosition, unusedBasePoint,
} from './ScriptPlaces';
import {
  Body, BuildingType, Health, Owner, Position, Rotation, UnitType,
  buildingQuery, hasComponent, unitQuery,
} from '../../../core/ECS';
import { EventBus } from '../../../core/EventBus';
import { ENEMY, HOSTILE, NEUTRAL, PLAYER } from '../../../simulation/Diplomacy';
import { use } from '../../../simulation/abilities';
import { change } from '../../../simulation/abilities/deviator';
import { capture } from '../../../simulation/abilities/engineer';
import { putInside } from '../../../simulation/abilities/transport';
import { place, turnsFrom } from '../../../core/CampaignSpawn';
import { TILE_SIZE, tileToWorld, worldToTile } from '../../../utils/MathUtils';
import { simRng } from '../../../utils/DeterministicRNG';
import { getMissionMessage } from '../../CampaignData';
import { destroyAll, isBeaten, hasMcv } from '../../BattleEnd';
import { transportLine } from '../../LessonLines';
import { isCapital } from '../../Planning';
import { termsOf, type Terms } from '../../../ai/Skill';
import { vanish } from '../SideOrders';
import { helpAfter, inTime, isOldNews } from '../../MissionHelp';
import { pointAt } from '../../PointedPlaces';

export type ScriptValue = number | TokPos;

export interface Call {
  ctx: GameContext;
  script: TokInterpreter;
  tick: number;
  args: ScriptValue[];
  /** Why the script has come to this line, in words for the player */
  why(): string | null;
  /** Writes into the variable that stands as argument `index` */
  give(index: number, value: ScriptValue): void;
}

type ScriptFunction = (call: Call) => ScriptValue | void;

/** "Near" is within about five tiles of one another. */
const NEAR = 5;
const COMMON_MAKERS = /(Barracks|Factory)$/;
/** Every side a script may make, and the two that belong to the map */
const SIDES = 16;
/** Credits in a crate that a script puts down */
const CRATE_CASH = 1000;
/** The player is sent there, so he sees the place: so many tiles around it */
const BEACON = 'BeaconFlare', BEACON_LIGHT = 8;

// --- arguments ---

const int = (call: Call, i: number) => (typeof call.args[i] === 'number' ? call.args[i] as number : 0);
const pos = (call: Call, i: number): TokPos => (typeof call.args[i] === 'object' ? call.args[i] as TokPos : { x: 0, z: 0 });
const typeName = (call: Call, i: number) => {
  const name = TOK_TYPE_NAMES[int(call, i)];
  if (!name) throw new Error(`Mission script names type ${int(call, i)}`);
  return name;
};
/** The living entity of an object argument, or -1. */
const entity = (call: Call, i: number) => call.script.objects.entity(call.ctx.game.getWorld(), int(call, i));
const yes = (value: unknown) => (value ? 1 : 0);

// --- objects ---

function nameOf(ctx: GameContext, eid: number): string {
  const { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
  return (hasComponent(ctx.game.getWorld(), BuildingType, eid) ? buildingTypeNames[BuildingType.id[eid]] : unitTypeNames[UnitType.id[eid]]) ?? '';
}

function living(query: ArrayLike<number>, side: number): number[] {
  return Array.from(query).filter(eid => Owner.playerId[eid] === side && Health.current[eid] > 0);
}

const unitsOf = (ctx: GameContext, side: number) => living(unitQuery(ctx.game.getWorld()), side);
const buildingsOf = (ctx: GameContext, side: number) => living(buildingQuery(ctx.game.getWorld()), side);
const objectsOf = (ctx: GameContext, side: number) => [...unitsOf(ctx, side), ...buildingsOf(ctx, side)];

/** The computer has lost nothing yet and still has its MCV: a battle of the civil war was won after twenty seconds, before the rebels had unpacked. */
const foundsItsBase = (ctx: GameContext, side: number): boolean => side === ENEMY && ctx.gameStats.buildingsLost[ENEMY] === 0 && hasMcv(ctx, side);

function make(call: Call, side: number, name: string, at: TokPos, turns = 0): number {
  const first = side === PLAYER && objectsOf(call.ctx, PLAYER).length === 0;
  const eid = place(call.ctx, side, name, at, turns);
  if (eid < 0) return NO_OBJECT;
  const share = side > ENEMY && !call.ctx.diplomacy.isFriend(PLAYER, side) && call.ctx.gameRules.units.has(name) ? greatTerms(call.ctx)?.health ?? 1 : 1;
  if (share !== 1) Health.current[eid] = Health.max[eid] = Math.round(Health.max[eid] * share);
  // The first thing the player is given is where his view begins
  if (first) call.ctx.scene.snapTo(Position.x[eid], Position.z[eid]);
  if (side === PLAYER && call.tick > 0) call.ctx.mission?.first?.welcome(call.ctx, eid);
  if (name === BEACON) reveal(call.ctx, placeOf(eid), BEACON_LIGHT * TILE_SIZE);
  return call.script.objects.handleOf(eid);
}

/** The capitals on Arrakis, the home worlds, one's own and the enemy's, the civil war and the final battle */
function lastChapter(ctx: GameContext): boolean {
  const battle = ctx.mission?.battle;
  return battle !== undefined && (battle.special ? battle.phase >= 11 : isCapital(battle.territory ?? 0));
}

/** The three final battles, and the flight of the Duke: at the true speeds he fell in eight of twelve, and with these terms in three */
const HARDEST = /^((AT|HK|OR)ENDMission|DAT Save The Duke)$/i;

/** Only in these */
export const finalTerms = (ctx: GameContext): Terms['finalBattle'] | null => HARDEST.test(ctx.mission?.battle.script ?? '') ? termsOf(ctx).finalBattle : null;

/** What a great battle asks of the player on his level; null in every other one */
const greatTerms = (ctx: GameContext): Terms['lastChapter'] | null => finalTerms(ctx) ?? (lastChapter(ctx) ? termsOf(ctx).lastChapter : null);

/** How long the clocks of the script run, over the original */
export const clockShare = (ctx: GameContext): number => greatTerms(ctx)?.clock ?? 1;

/** Another owner: orders are dropped, the colour changes, the enemies look anew. */
export function changeSide(ctx: GameContext, eid: number, side: number): void {
  if (Owner.playerId[eid] === side) return;
  ctx.commands.forget(eid);
  if (hasComponent(ctx.game.getWorld(), BuildingType, eid)) { capture(ctx, eid, side); return; }
  ctx.specials.deviated.delete(eid);
  change(ctx, eid, side);
  // A mission that hands over a transport counts on it, and nothing else says how it is used
  if (side === PLAYER && ctx.gameRules.units.get(nameOf(ctx, eid))?.apc) ctx.report.say({ key: '', text: `Mentat : ${transportLine()}`, silent: true });
  for (const man of ctx.specials.passengers.get(eid) ?? []) changeSide(ctx, man, side);
}

/** A new unit steps into the place of an old one. */
function replace(call: Call, eid: number, name: string, side: number): number {
  const at = placeOf(eid), facing = Rotation.y[eid];
  vanish(eid);
  const handle = make(call, side, name, at);
  const fresh = call.script.objects.entity(call.ctx.game.getWorld(), handle);
  if (fresh >= 0) Rotation.y[fresh] = facing;
  return handle;
}

// --- nearness and sight ---

const tilesApart = (a: TokPos, b: TokPos) => Math.hypot(a.x - b.x, a.z - b.z) / TILE_SIZE;

/** Distance to an object in tiles; a building counts with every tile it covers. */
function tilesTo(ctx: GameContext, from: TokPos, eid: number): number {
  const at = placeOf(eid);
  if (!hasComponent(ctx.game.getWorld(), BuildingType, eid)) return tilesApart(from, at);
  const beyond = (d: number, half: number) => Math.max(0, Math.abs(d) - half) / TILE_SIZE;
  return Math.hypot(beyond(from.x - at.x, Body.halfX[eid]), beyond(from.z - at.z, Body.halfZ[eid]));
}

interface Watcher { at: TokPos; view: number }

/** Who looks out for the computer's sides: counted once a tick, for scripts ask for it all the time. */
const watches = new WeakMap<GameContext, { tick: number; sides: Map<number, Watcher[]> }>();

function watchersOf(ctx: GameContext, side: number): Watcher[] {
  const tick = ctx.game.getTickCount();
  let watch = watches.get(ctx);
  if (watch?.tick !== tick) watches.set(ctx, watch = { tick, sides: new Map() });
  let watchers = watch.sides.get(side);
  if (!watchers) {
    watchers = objectsOf(ctx, side).map(eid => {
      const name = nameOf(ctx, eid);
      return { at: placeOf(eid), view: (ctx.gameRules.units.get(name) ?? ctx.gameRules.buildings.get(name))?.viewRange ?? 6 };
    });
    watch.sides.set(side, watchers);
  }
  return watchers;
}

/** Can the side see the object? The player by what he has explored, others by what stands near enough to look. */
function sees(ctx: GameContext, side: number, eid: number): boolean {
  if (side === PLAYER) return ctx.combatSystem.sight.hasExplored(PLAYER, Position.x[eid], Position.z[eid]);
  return watchersOf(ctx, side).some(({ at, view }) => maybeWithin(at, eid, view) && tilesTo(ctx, at, eid) <= view);
}

/** The largest building reaches this many tiles from its middle */
const WIDEST = 11;

/** A rough look first: most things are far apart. */
function maybeWithin(at: TokPos, eid: number, tiles: number): boolean {
  const reach = (tiles + WIDEST) * TILE_SIZE;
  return Math.abs(Position.x[eid] - at.x) < reach && Math.abs(Position.z[eid] - at.z) < reach;
}

function nearSide(ctx: GameContext, eid: number, targets: number[], reach: number): boolean {
  const at = placeOf(eid), owner = Owner.playerId[eid];
  return targets.some(other => other !== eid && maybeWithin(at, other, reach) && tilesTo(ctx, at, other) < reach && sees(ctx, owner, other));
}

function sidesNear(ctx: GameContext, some: number[], others: number[]): boolean {
  return some.some(eid => nearSide(ctx, eid, others, NEAR));
}

// --- the table ---

export const SCRIPT_FUNCTIONS: Partial<Record<number, ScriptFunction>> = {
  [FUNC.ModelTick]: call => call.tick,
  [FUNC.Random]: call => simRng.int(0, Math.max(1, int(call, 0)) - 1),
  [FUNC.Multiplayer]: () => 0,
  [FUNC.Neg]: call => -int(call, 0),
  [FUNC.SetValue]: call => int(call, 0),
  [FUNC.BreakPoint]: () => {},

  // places
  [FUNC.GetSidePosition]: ({ ctx, ...call }) => sidePosition(ctx, int({ ctx, ...call }, 0)),
  [FUNC.GetObjectPosition]: call => { const eid = entity(call, 0); return eid < 0 ? { x: 0, z: 0 } : placeOf(eid); },
  [FUNC.GetSideBasePoint]: call => basePoint(call.ctx, int(call, 0)),
  [FUNC.GetUnusedBasePoint]: call => unusedBasePoint(call.ctx),
  [FUNC.GetScriptPoint]: call => scriptPoint(call.ctx, int(call, 0)),
  [FUNC.GetEntrancePoint]: call => entranceNear(call.ctx, sidePosition(call.ctx, int(call, 0))),
  [FUNC.GetExitPoint]: call => entranceFar(call.ctx, entranceNear(call.ctx, sidePosition(call.ctx, int(call, 0)))),
  [FUNC.GetEntrancePointByIndex]: call => entrances(call.ctx)[int(call, 0)] ?? entrances(call.ctx)[0] ?? { x: 0, z: 0 },
  [FUNC.GetEntranceNearToPos]: call => entranceNear(call.ctx, pos(call, 0)),
  [FUNC.GetEntranceFarFromPos]: call => entranceFar(call.ctx, pos(call, 0)),
  [FUNC.GetNeutralEntrancePoint]: call => neutralEntrance(call.ctx, enemySide(call.ctx)),
  [FUNC.GetNeutralExitPoint]: call => neutralEntrance(call.ctx, enemySide(call.ctx), pos(call, 0)),
  [FUNC.GetIsolatedEntrance]: call => neutralEntrance(call.ctx, enemySide(call.ctx), { x: 0, z: 0 }),
  [FUNC.SetTilePos]: call => tileToWorld(int(call, 0), int(call, 1)),

  // sides
  [FUNC.GetPlayerSide]: () => PLAYER,
  [FUNC.GetSecondPlayerSide]: () => PLAYER,
  [FUNC.GetEnemySide]: call => enemySide(call.ctx),
  [FUNC.GetNeutralSide]: () => NEUTRAL,
  [FUNC.GetObjectSide]: call => { const eid = entity(call, 0); return eid < 0 ? 0 : Owner.playerId[eid]; },
  [FUNC.CreateSide]: call => {
    const side = call.ctx.diplomacy.createSide();
    call.ctx.sandwormSystem.setSideRepelsWorms(side);
    call.ctx.sideColours.set(side, 9);
    return side;
  },
  [FUNC.SideEnemyTo]: call => call.ctx.diplomacy.set(int(call, 0), int(call, 1), 'enemy'),
  [FUNC.SideFriendTo]: call => call.ctx.diplomacy.set(int(call, 0), int(call, 1), 'friend'),
  [FUNC.SideNeutralTo]: call => call.ctx.diplomacy.set(int(call, 0), int(call, 1), 'neutral'),
  [FUNC.SideChangeSide]: call => { for (const eid of objectsOf(call.ctx, int(call, 0))) changeSide(call.ctx, eid, int(call, 1)); },
  [FUNC.SetSideColor]: call => { call.ctx.sideColours.set(int(call, 0), int(call, 1)); },
  [FUNC.GetSideColor]: call => call.ctx.sideColours.get(int(call, 0)) ?? 6,
  [FUNC.AddSideCash]: call => {
    const side = int(call, 0), terms = greatTerms(call.ctx);
    const share = (side === PLAYER ? terms?.playerMoney : side === ENEMY ? terms?.enemyMoney : finalTerms(call.ctx)?.armiesMoney) ?? 1;
    call.ctx.harvestSystem.addSolaris(side, int(call, 1) * share);
  },
  [FUNC.GetSideCash]: call => call.ctx.harvestSystem.getSolaris(int(call, 0)),
  [FUNC.GetSideSpice]: call => call.ctx.harvestSystem.getSolaris(int(call, 0)),
  [FUNC.SetSideCash]: call => {
    if (call.tick === 0) call.ctx.harvestSystem.addSolaris(int(call, 0), int(call, 1) - call.ctx.harvestSystem.getSolaris(int(call, 0)));
  },
  [FUNC.SideAttractsWorms]: call => call.ctx.sandwormSystem.setSideAttractsWorms(int(call, 0)),
  [FUNC.SideRepelsWorms]: call => call.ctx.sandwormSystem.setSideRepelsWorms(int(call, 0)),
  [FUNC.SideNuke]: call => destroyAll(call.ctx, int(call, 0)),
  [FUNC.SideNukeAll]: call => { for (let side = 0; side < SIDES; side++) destroyAll(call.ctx, side); },
  [FUNC.SetReinforcements]: call => call.ctx.mission?.reinforcements.setPercent(int(call, 0), int(call, 1)),

  // making things
  [FUNC.NewObject]: call => make(call, int(call, 0), typeName(call, 1), pos(call, 2)),
  [FUNC.NewObjectOffsetOrientation]: call => {
    const { tx, tz } = worldToTile(pos(call, 2).x, pos(call, 2).z);
    return make(call, int(call, 0), typeName(call, 1), tileToWorld(tx + int(call, 3), tz + int(call, 4)), turnsFrom(int(call, 5)));
  },
  [FUNC.NewObjectInAPC]: call => {
    const transport = entity(call, 2);
    if (transport < 0) return NO_OBJECT;
    const handle = make(call, int(call, 0), typeName(call, 1), placeOf(transport));
    const eid = call.script.objects.entity(call.ctx.game.getWorld(), handle);
    if (eid < 0) return NO_OBJECT;
    putInside(call.ctx, eid, transport);
    return handle;
  },
  [FUNC.SetVeterancy]: call => { const eid = entity(call, 0); if (eid >= 0) call.ctx.combatSystem.promote(eid, int(call, 1)); },
  [FUNC.NewCrateCash]: call => call.ctx.crates.drop({ kind: 'cash', amount: CRATE_CASH }, pos(call, 0).x, pos(call, 0).z),
  [FUNC.NewCrateUnit]: call => call.ctx.crates.drop({ kind: 'gift', object: typeName(call, 1) }, pos(call, 0).x, pos(call, 0).z),
  [FUNC.NewCrateBomb]: call => call.ctx.crates.drop({ kind: 'bomb' }, pos(call, 0).x, pos(call, 0).z),
  [FUNC.NewCrateStealth]: call => call.ctx.crates.drop({ kind: 'stealth' }, pos(call, 0).x, pos(call, 0).z),
  [FUNC.NewCrateShroud]: call => call.ctx.crates.drop({ kind: 'map' }, pos(call, 0).x, pos(call, 0).z),

  // questions
  [FUNC.ObjectValid]: call => yes(entity(call, 0) >= 0),
  [FUNC.ObjectDestroyed]: call => yes(entity(call, 0) < 0 && !call.script.objects.hasDeparted(int(call, 0))),
  [FUNC.ObjectGetHealth]: call => { const eid = entity(call, 0); return eid < 0 ? 0 : Math.ceil(Health.current[eid]); },
  [FUNC.ObjectMaxHealth]: call => { const eid = entity(call, 0); return eid < 0 ? 0 : Math.ceil(Health.max[eid]); },
  [FUNC.ObjectIsCarried]: call => { const eid = entity(call, 0); return yes(eid >= 0 && (Position.x[eid] < 0 || call.ctx.deliverySystem.isCarried(eid))); },
  [FUNC.SideUnitCount]: call => unitsOf(call.ctx, int(call, 0)).length,
  [FUNC.SideBuildingCount]: call => buildingsOf(call.ctx, int(call, 0)).length || Number(foundsItsBase(call.ctx, int(call, 0))),
  [FUNC.SideObjectCount]: call => {
    const name = typeName(call, 1);
    return objectsOf(call.ctx, int(call, 0)).filter(eid => nameOf(call.ctx, eid) === name).length;
  },
  [FUNC.ObjectVisibleToSide]: call => { const eid = entity(call, 0); return yes(eid >= 0 && sees(call.ctx, int(call, 1), eid)); },
  [FUNC.ObjectTypeVisibleToSide]: call => {
    const name = typeName(call, 0), side = int(call, 1), world = call.ctx.game.getWorld();
    return yes([...unitQuery(world), ...buildingQuery(world)].some(eid => Health.current[eid] > 0 && Owner.playerId[eid] !== side
      && nameOf(call.ctx, eid) === name && sees(call.ctx, side, eid)));
  },
  [FUNC.SideVisibleToSide]: call => yes(objectsOf(call.ctx, int(call, 0)).some(eid => sees(call.ctx, int(call, 1), eid))),
  [FUNC.SideNearToPoint]: call => yes(objectsOf(call.ctx, int(call, 0)).some(eid => tilesApart(placeOf(eid), pos(call, 1)) < NEAR)),
  [FUNC.ObjectNearToObject]: call => {
    const a = entity(call, 0), b = entity(call, 1);
    return yes(a >= 0 && b >= 0 && tilesTo(call.ctx, placeOf(a), b) < NEAR + 1);
  },
  [FUNC.ObjectNearToSide]: call => {
    const eid = entity(call, 0);
    return yes(eid >= 0 && nearSide(call.ctx, eid, objectsOf(call.ctx, int(call, 1)), NEAR + 1));
  },
  [FUNC.ObjectNearToSideBase]: call => {
    const eid = entity(call, 0);
    return yes(eid >= 0 && nearSide(call.ctx, eid, buildingsOf(call.ctx, int(call, 1)), NEAR + 2));
  },
  [FUNC.SideNearToSide]: call => yes(sidesNear(call.ctx, objectsOf(call.ctx, int(call, 0)), objectsOf(call.ctx, int(call, 1)))),
  [FUNC.SideNearToSideBase]: call => yes(sidesNear(call.ctx, objectsOf(call.ctx, int(call, 0)), buildingsOf(call.ctx, int(call, 1)))),

  // events of the last tick
  [FUNC.EventSideAttacksSide]: call => yes(call.script.events.find('attack', e => e.bySide === int(call, 0) && e.onSide === int(call, 1))),
  [FUNC.EventObjectAttacksSide]: call => yes(call.script.events.find('attack', e => e.attacker === call.script.objects.latest(int(call, 0)) && e.onSide === int(call, 1))),
  [FUNC.EventObjectDestroyed]: call => yes(call.script.events.find('destroyed', e => e.object === call.script.objects.latest(int(call, 0)))),
  [FUNC.EventObjectConstructed]: call => {
    const event = call.script.events.find('constructed', e => e.side === int(call, 0));
    if (event) call.give(1, event.object);
    return yes(event);
  },
  [FUNC.EventObjectTypeConstructed]: call => {
    const name = typeName(call, 1);
    const event = call.script.events.find('constructed', e => e.side === int(call, 0) && e.typeName === name);
    if (event) call.give(2, event.object);
    return yes(event);
  },
  [FUNC.EventObjectDelivered]: call => {
    const event = call.script.events.find('delivered', e => e.side === int(call, 0));
    if (event) call.give(1, event.object);
    return yes(event);
  },

  // changing objects
  [FUNC.ObjectChangeSide]: call => { const eid = entity(call, 0); if (eid >= 0) changeSide(call.ctx, eid, int(call, 1)); },
  [FUNC.ObjectSetHealth]: call => {
    const eid = entity(call, 0);
    if (eid < 0) return;
    Health.current[eid] = int(call, 1);
    if (int(call, 1) <= 0) EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 });
  },
  // The scripts go on with the same variable afterwards, where ObjectChange gives them a new one
  [FUNC.ObjectInfect]: call => {
    const eid = entity(call, 0), { objects } = call.script;
    if (eid >= 0) objects.inherit(objects.latest(int(call, 0)), replace(call, eid, typeName(call, 1), int(call, 2)));
  },
  [FUNC.ObjectChange]: call => { const eid = entity(call, 0); return eid < 0 ? NO_OBJECT : replace(call, eid, typeName(call, 1), int(call, 2)); },
  [FUNC.ObjectDetonate]: call => {
    const eid = entity(call, 0);
    if (eid < 0) return;
    const at = placeOf(eid), side = Owner.playerId[eid];
    Health.current[eid] = 0;
    EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, deathType: 'explode' });
    call.ctx.combatSystem.damage.explode(typeName(call, 1), at.x, at.z, { eid: -1, owner: side });
  },
  [FUNC.ObjectToolTip]: call => { if (entity(call, 0) >= 0) call.script.state.tips.set(int(call, 0), int(call, 1)); },
  [FUNC.ObjectDeploy]: call => { const eid = entity(call, 0); if (eid >= 0 && !call.ctx.combatSystem.isDeployed(eid)) use(call.ctx, eid); },
  [FUNC.ObjectUndeploy]: call => { const eid = entity(call, 0); if (eid >= 0 && call.ctx.combatSystem.isDeployed(eid)) use(call.ctx, eid); },
  [FUNC.ObjectSell]: call => { const eid = entity(call, 0); if (eid >= 0) call.ctx.sellBuilding(eid); },
  [FUNC.ObjectRemove]: call => { const eid = entity(call, 0); if (eid >= 0) vanish(eid); },

  // orders to a side
  [FUNC.SideAIControl]: call => call.ctx.sideOrders.control(call.ctx, int(call, 0)),
  [FUNC.SideAIAggressive]: call => { if (!call.ctx.mission?.first?.staysHome(int(call, 0))) call.ctx.sideOrders.give(call.ctx, int(call, 0), { kind: 'hunt', side: null }); },
  [FUNC.SideAIAggressiveTowards]: call => call.ctx.sideOrders.give(call.ctx, int(call, 0), { kind: 'hunt', side: int(call, 1) }),
  [FUNC.SideAIMove]: call => call.ctx.sideOrders.give(call.ctx, int(call, 0), { kind: 'move', to: pos(call, 1) }),
  [FUNC.SideAIStop]: call => call.ctx.sideOrders.stop(call.ctx, int(call, 0)),
  [FUNC.SideAIAttackObject]: call => call.ctx.sideOrders.give(call.ctx, int(call, 0), { kind: 'attack', object: int(call, 1) }),
  [FUNC.SideAIGuardObject]: call => call.ctx.sideOrders.give(call.ctx, int(call, 0), { kind: 'guard', object: int(call, 1) }),
  [FUNC.SideAIExitMap]: call => call.ctx.sideOrders.leave(call.ctx, int(call, 0)),
  [FUNC.SideAIEnterBuilding]: call => call.ctx.sideOrders.give(call.ctx, int(call, 0), { kind: 'enter', object: int(call, 1) }),
  [FUNC.SideAIHeadlessChicken]: call => call.ctx.sideOrders.panic(call.ctx, int(call, 0)),
  [FUNC.SideAIShuffle]: call => call.ctx.sideOrders.loiter(call.ctx, int(call, 0)),
  [FUNC.SideAIEncounterAttack]: call => call.ctx.sideOrders.setFights(int(call, 0), true),
  [FUNC.SideAIEncounterIgnore]: call => call.ctx.sideOrders.setFights(int(call, 0), false),
  [FUNC.SideAIDone]: call => yes(call.ctx.sideOrders.takeFinished(int(call, 0))),
  [FUNC.SideAIBehaviourNormal]: call => computerPlayer(call)?.setBehaviour('normal'),
  [FUNC.SideAIBehaviourAggressive]: call => computerPlayer(call)?.setBehaviour('aggressive'),
  [FUNC.SideAIBehaviourDefensive]: call => computerPlayer(call)?.setBehaviour('defensive'),
  [FUNC.SideAIBehaviourRetreat]: call => { const { mission } = call.ctx; if (mission && computerPlayer(call)) mission.retreat.start(call.ctx, int(call, 0), mission.battle); },
  [FUNC.SetThreatLevel]: call => call.ctx.combatSystem.setThreatLevel(typeName(call, 0), int(call, 1)),

  // production, deliveries, raids
  [FUNC.BuildObject]: call => {
    const { ctx } = call, name = typeName(call, 1);
    // The last battles are tuned to flesh vats that stay empty: with a stream of beasts out of them one in five was won instead of four
    if (lastChapter(ctx) && !COMMON_MAKERS.test(ctx.gameRules.units.get(name)?.primaryBuilding ?? '')) return;
    ctx.productionSystem.startProduction(int(call, 0), name, false);
  },
  [FUNC.CarryAllDelivery]: call => {
    const handle = make(call, int(call, 0), typeName(call, 1), pos(call, 2));
    const eid = call.script.objects.entity(call.ctx.game.getWorld(), handle);
    if (eid >= 0) call.ctx.deliverySystem.carryIn(call.ctx, eid, placeOf(eid), mapEdgeNear(call.ctx, pos(call, 2)));
    return handle;
  },
  [FUNC.Delivery]: call => call.ctx.deliverySystem.land(call.ctx, int(call, 0), pos(call, 1), mapEdgeNear(call.ctx, pos(call, 1)), call.args.slice(2).map((_, i) => typeName(call, i + 2))),
  [FUNC.StarportDelivery]: call => {
    const pad = buildingsOf(call.ctx, int(call, 0)).find(eid => nameOf(call.ctx, eid).endsWith('Starport'));
    if (pad === undefined) return;
    call.ctx.deliverySystem.land(call.ctx, int(call, 0), placeOf(pad), mapEdgeNear(call.ctx, placeOf(pad)), call.args.slice(1).map((_, i) => typeName(call, i + 1)));
  },
  [FUNC.AirStrike]: call => {
    const { ctx, script } = call;
    const side = int(call, 0), victim = int(call, 2);
    const target = buildingsOf(ctx, victim)[0];
    if (target === undefined) return;
    const from = mapEdgeNear(ctx, pos(call, 1));
    for (let i = 3; i < call.args.length; i++) make(call, side, typeName(call, i), from);
    ctx.diplomacy.set(side, victim, 'enemy');
    ctx.diplomacy.set(victim, side, 'enemy');
    const goal = script.objects.handleOf(target);
    script.state.raids.set(side, goal);
    ctx.sideOrders.give(ctx, side, { kind: 'attack', object: goal });
  },
  [FUNC.AirStrikeDone]: call => {
    const { ctx, script } = call;
    const side = int(call, 0), goal = script.state.raids.get(side);
    const planes = unitsOf(ctx, side);
    if (planes.length === 0) return 1;
    const spent = planes.every(eid => ctx.aircraftAmmo.get(eid) === 0);
    if (goal !== undefined && (spent || script.objects.entity(ctx.game.getWorld(), goal) < 0)) {
      script.state.raids.delete(side);
      ctx.sideOrders.leave(ctx, side);
    }
    return 0;
  },
  [FUNC.FireSpecialWeapon]: call => call.ctx.superweaponSystem.launch('DeathHand', int(call, 0), pos(call, 2).x, pos(call, 2).z),
  [FUNC.ForceWormStrike]: call => {
    const { x, z } = pos(call, 0);
    if (x !== 0 || z !== 0) call.ctx.sandwormSystem.strike(x, z); // else it was meant for a side that is no more
  },

  // the end
  [FUNC.MissionOutcome]: call => call.ctx.mission?.end.tellObjective(int(call, 0) !== 0, call.tick),
  [FUNC.EndGameWin]: call => call.ctx.mission?.end.win(call.ctx),
  [FUNC.EndGameLose]: call => call.ctx.mission?.end.lose(call.ctx, call.why()),
  [FUNC.NormalConditionLose]: call => yes(isBeaten(call.ctx, int(call, 0))),

  // words and signs
  [FUNC.Message]: call => {
    const line = getMissionMessage(int(call, 0));
    if (!call.ctx.mission?.first?.isTooEarly(call.ctx, line.key) && !isOldNews(call.ctx, line.key)) call.ctx.report.say(inTime(line));
    helpAfter(call.ctx, call.script.getScriptId(), line.key);
  },
  [FUNC.GiftingMessage]: () => {},
  [FUNC.TimerMessageRemove]: call => call.ctx.report.setClock(null),
  [FUNC.RadarAlert]: call => pointAt(call.ctx, pos(call, 0)),
  [FUNC.RadarEnabled]: call => { call.ctx.radarGiven = true; },
  [FUNC.PlaySound]: () => {},
  [FUNC.RemoveShroud]: call => reveal(call.ctx, pos(call, 0), int(call, 1) * TILE_SIZE),
  [FUNC.ReplaceShroud]: call => {
    const { x, z } = pos(call, 0), range = int(call, 1) * TILE_SIZE;
    call.ctx.combatSystem.sight.forget(PLAYER, x, z, range);
    call.ctx.fogOfWar.coverWorldArea(x, z, range);
    // The small picture would go on showing black
    call.script.state.releasePicture(call.tick, 0);
  },
  [FUNC.RemoveMapShroud]: ({ ctx }) => {
    const x = ctx.terrain.getMapWidth() * TILE_SIZE / 2, z = ctx.terrain.getMapHeight() * TILE_SIZE / 2;
    reveal(ctx, { x, z }, Math.hypot(x, z));
  },
  [FUNC.FreezeGame]: call => { call.ctx.frozen = true; },
  [FUNC.UnFreezeGame]: call => { call.ctx.frozen = false; },
  [FUNC.DisableUI]: call => call.ctx.report.setFilm(true),
  [FUNC.EnableUI]: call => call.ctx.report.setFilm(false),
  [FUNC.CentreCursor]: () => {},

  // cameras
  [FUNC.CameraLookAtPoint]: call => { const { x, z } = filmed(call); call.script.state.camera.lookAt(call.ctx.scene, x, z); },
  [FUNC.CameraPanToPoint]: call => { const { x, z } = filmed(call); call.script.state.camera.panTo(call.ctx.scene, x, z, int(call, 1)); },
  [FUNC.CameraScrollToPoint]: call => { const { x, z } = filmed(call); call.script.state.camera.panTo(call.ctx.scene, x, z, 50); },
  [FUNC.CameraZoomTo]: call => call.script.state.camera.zoomTo(call.ctx.scene, int(call, 0), int(call, 1)),
  [FUNC.CameraStartRotate]: call => call.script.state.camera.rotate(int(call, 0), int(call, 1)),
  [FUNC.CameraStopRotate]: call => call.script.state.camera.stopRotating(),
  [FUNC.CameraTrackObject]: call => call.script.state.camera.track(int(call, 0)),
  [FUNC.CameraStopTrack]: call => call.script.state.camera.track(NO_OBJECT),
  [FUNC.CameraStore]: call => call.script.state.camera.store(call.ctx.scene),
  [FUNC.CameraRestore]: call => call.script.state.camera.restore(call.ctx.scene, int(call, 0)),
  [FUNC.CameraIsPanning]: call => yes(call.script.state.camera.isGliding),
  [FUNC.CameraIsScrolling]: call => yes(call.script.state.camera.isGliding),
  [FUNC.CameraIsSpinning]: () => 0,

  [FUNC.PIPCameraLookAtPoint]: call => { call.script.state.openPicture(call.ctx).panTo(call.ctx.pipRenderer, pos(call, 0).x, pos(call, 0).z, 1); },
  [FUNC.PIPCameraPanToPoint]: call => { call.script.state.openPicture(call.ctx).panTo(call.ctx.pipRenderer, pos(call, 0).x, pos(call, 0).z, int(call, 1)); },
  [FUNC.PIPCameraScrollToPoint]: call => { call.script.state.openPicture(call.ctx).panTo(call.ctx.pipRenderer, pos(call, 0).x, pos(call, 0).z, 50); },
  [FUNC.PIPCameraZoomTo]: call => { call.script.state.openPicture(call.ctx).zoomTo(call.ctx.pipRenderer, int(call, 0), int(call, 1)); },
  [FUNC.PIPCameraStartRotate]: call => { call.script.state.openPicture(call.ctx).rotate(int(call, 0), int(call, 1)); },
  [FUNC.PIPCameraStopRotate]: call => { call.script.state.openPicture(call.ctx).stopRotating(); },
  [FUNC.PIPCameraTrackObject]: call => { call.script.state.openPicture(call.ctx).track(int(call, 0)); },
  [FUNC.PIPCameraStopTrack]: call => { call.script.state.openPicture(call.ctx).track(NO_OBJECT); },
  [FUNC.PIPCameraStore]: call => { call.script.state.openPicture(call.ctx).store(call.ctx.pipRenderer); },
  [FUNC.PIPCameraRestore]: call => { call.script.state.openPicture(call.ctx).restore(call.ctx.pipRenderer, int(call, 0)); },
  [FUNC.PIPCameraIsPanning]: call => yes(call.script.state.picture.isGliding),
  [FUNC.PIPCameraIsScrolling]: call => yes(call.script.state.picture.isGliding),
  [FUNC.PIPCameraIsSpinning]: () => 0,
  [FUNC.PIPRelease]: call => call.script.state.releasePicture(call.tick),
};

// --- small helpers ---

/** The rules remember what the player has explored, and the picture shows it. */
function reveal(ctx: GameContext, { x, z }: TokPos, range: number): void {
  ctx.combatSystem.sight.explore(PLAYER, x, z, range);
  ctx.fogOfWar.revealWorldArea(x, z, range);
}

/** A film shows the place it flies to. Most scripts lift the shroud there themselves, a few forget it (ATP1M6FR, ATP1D6FR, ATP1D7FR). */
function filmed(call: Call): TokPos {
  const place = pos(call, 0);
  reveal(call.ctx, place, 12 * TILE_SIZE);
  return place;
}

/** The lowest-numbered side that is not the player: the computer's house, the first side a script made, or the garrison of the map. */
function enemySide(ctx: GameContext): number {
  return ctx.diplomacy.sideCount > 1 ? 1 : HOSTILE;
}

function computerPlayer(call: Call) {
  return call.ctx.aiPlayers[int(call, 0) - 1];
}

function mapEdgeNear(ctx: GameContext, at: TokPos): TokPos {
  const width = ctx.terrain.getMapWidth() * TILE_SIZE, height = ctx.terrain.getMapHeight() * TILE_SIZE;
  const edges: TokPos[] = [{ x: 2, z: at.z }, { x: width - 2, z: at.z }, { x: at.x, z: 2 }, { x: at.x, z: height - 2 }];
  return edges.reduce((best, edge) => (tilesApart(edge, at) < tilesApart(best, at) ? edge : best));
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds)), two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(s / 3600);
  return `${hours ? `${hours}:` : ''}${hours ? two(Math.floor(s / 60) % 60) : Math.floor(s / 60)}:${two(s % 60)}`;
}

