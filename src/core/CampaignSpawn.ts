/**
 * How a campaign battle begins, by the original's rules.
 *
 * The attacker comes in at the entrance of the territory he starts from, with
 * an MCV and a handful of units. The defender stands on the map's base point
 * with a small base, or with what outlived the last battle here. A mission of
 * the story brings its own forces: there only the attacker's MCV, if any.
 */
import type { GameContext } from './GameContext';
import type { BattleSide, CampaignBattle } from '../campaign/Battle';
import type { Battlefield } from '../campaign/Battlefield';
import { HOUSE_NAMES, type House } from '../campaign/Arrakis';
import { SIDE_HOUSE_IN_RULES, SIDE_HOUSE_PREFIX, type SideHouse } from '../campaign/Battle';
import { computersAlly } from '../campaign/ComputerSide';
import { isLesson } from '../campaign/Lesson';
import { barrelsBesideShips } from '../campaign/Squad';
import { findFreePlace } from './Placement';
import { firstForces, termsOf, usualTroops } from '../ai/Skill';
import { GameConstants } from '../utils/Constants';
import { TILE_SIZE, worldToTile } from '../utils/MathUtils';
import { simRng } from '../utils/DeterministicRNG';
import { isForSale } from '../config/UnitDefs';
import { isGiftOfBomb } from '../campaign/scripting/tok/Repairs';
import { sidePosition } from '../campaign/scripting/tok/ScriptPlaces';
import { PACE } from '../simulation/combat/Damage';
import { ENEMY, HOSTILE, NEUTRAL, PLAYER } from '../simulation/Diplomacy';
import { BuildingType, Health, Owner, Position, Rotation, buildingQuery } from './ECS';

interface Spot { x: number; z: number }

/** The original knows no limit for the player, and the scripts of the last chapter bring two hundred: this one only keeps the game fast. How many the computer trains says ai/Skill.ts. */
const MOST_UNITS = 200;
/** So far around its yard what the map gave the computer belongs to its base */
const BASE_REACH = 50 * TILE_SIZE;

/**
 * Maps and scripts count quarter turns clockwise, seen from above, and begin with a front that looks away from the usual
 * view. Read otherwise, starports and factories open onto a cliff: of 89 fronts on 16 maps every second row was blocked.
 */
export const turnsFrom = (clockwise: number): number => 2 - clockwise & 3;

/** A ship lies beside its dock, half over nothing. The search for solid ground put one at the other end of the Heighliner. */
const DOCKED = /FactoryFrigate$/;

/**
 * Puts a unit or building on the free place nearest to a spot. Returns -1 when the map is full or the name unknown.
 * `turns`: where its front is, 0 towards +z, 1 +x, 2 -z, 3 -x.
 */
export function place(ctx: GameContext, side: number, typeName: string, spot: Spot, turns = 0, margin = 0): number {
  const free = DOCKED.test(typeName) ? spot : findFreePlace(ctx, typeName, spot.x, spot.z, turns, margin);
  if (!free) return -1;
  const world = ctx.game.getWorld();
  if (ctx.gameRules.buildings.has(typeName)) return ctx.spawnBuilding(world, typeName, side, free.x, free.z, turns);
  const eid = ctx.spawnUnit(world, typeName, side, free.x, free.z);
  if (eid < 0) return -1;
  Rotation.y[eid] = (turns & 3) * (Math.PI / 2);
  ctx.sandwormSystem.hasLanded(eid);
  return eid;
}

/**
 * Turns a value into units: any type of the house up to its tech level, thrown
 * at random until the value is used up. The last one may cost one too many.
 */
export function unitsWorth(ctx: GameContext, side: Pick<BattleSide, 'house' | 'tech'>, value: number): string[] {
  const types = [...ctx.gameRules.units.values()]
    .filter(u => u.name.startsWith(side.house) && isForSale(u) && u.techLevel <= side.tech && u.reinforcementValue > 0);
  const chosen: string[] = [];
  while (value > 0 && types.some(u => u.reinforcementValue <= value + 1)) {
    const unit = simRng.pick(types);
    if (unit.reinforcementValue > value + 1) continue;
    chosen.push(unit.name);
    value -= unit.reinforcementValue;
  }
  return chosen;
}

export function spawnCampaignBattle(ctx: GameContext, battle: CampaignBattle, field: Battlefield): void {
  const sides: [number, BattleSide | null, attacks: boolean][] = [
    [PLAYER, battle.player, battle.playerAttacks],
    [ENEMY, battle.enemy, !battle.playerAttacks],
  ];

  const garrison = placeMapObjects(ctx, field, battle);
  // The lesson has no outpost, and its beacons are found on the radar
  if (isLesson(battle)) ctx.radarGiven = true;
  ctx.startPositions = sides.filter(([, side]) => side).map(([, side, attacks]) => startOf(ctx, field, battle, side!, attacks));

  for (const [id, side, attacks] of sides) {
    if (!side) continue;
    const start = ctx.startPositions[id];
    const yard = { x: start.x - 4 * TILE_SIZE, z: start.z - 6 * TILE_SIZE };
    ctx.aiPlayers[id - 1]?.setBasePosition(start.x, start.z);
    if (attacks) {
      if (!battle.special || battle.attackerGetsMcv) {
        place(ctx, id, 'MCV', yard);
        settle(ctx, id, side.house, yard);
      }
    } else if (!battle.special) {
      startBase(ctx, id, side, yard);
      if (id === ENEMY) guardBase(ctx, side, forcesOf(ctx, battle).turrets);
    }
    if (battle.special) continue;
    const value = id === ENEMY ? forcesOf(ctx, battle).troops : usualTroops(attacks) + termsOf(ctx).playerTroops;
    for (const name of unitsWorth(ctx, side, value)) {
      place(ctx, id, name, { x: start.x + (4 + simRng.random() * 2) * TILE_SIZE, z: start.z });
    }
  }
  if (!battle.special) {
    for (let army = 0; army < battle.player.armies; army++) {
      for (const name of unitsWorth(ctx, battle.player, GameConstants.UNIT_VALUE_RESERVES)) {
        ctx.combatSystem.promote(place(ctx, PLAYER, name, ctx.startPositions[PLAYER]), 2);
      }
    }
  }

  // Men of the map stay at their posts, and so do its turrets, unless they stand around the computer's own base
  const base = sidePosition(ctx, ENEMY);
  for (const eid of garrison) {
    const isOfTheBase = ctx.combatSystem.fighters.building[eid] && Math.hypot(Position.x[eid] - base.x, Position.z[eid] - base.z) < BASE_REACH;
    if (!isOfTheBase) ctx.combatSystem.post(eid);
  }
  const view = sidePosition(ctx, PLAYER);
  ctx.scene.snapTo(view.x, view.z);
}

function forcesOf(ctx: GameContext, { enemy, playerAttacks, player, phase }: CampaignBattle): { troops: number; turrets: number } {
  return firstForces(termsOf(ctx), enemy!.temper, { attacks: !playerAttacks, armies: player.armies, phase });
}

/** Houses, barrels, garrisons and the great bases that belong to the map itself. Returns what is the computer's. */
function placeMapObjects(ctx: GameContext, field: Battlefield, battle: CampaignBattle): number[] {
  const garrison: number[] = [];
  const owners = [PLAYER, battle.enemy ? ENEMY : HOSTILE, NEUTRAL, HOSTILE], isLeftOut = barrelsBesideShips(ctx, field, battle);
  for (const [name, owner, x, z, clockwise] of field.objects) {
    if (/^INBarrel/.test(name) && isLeftOut(x, z)) continue;
    const spot = { x: x * TILE_SIZE, z: z * TILE_SIZE }, turns = turnsFrom(clockwise);
    const crate = ctx.gameRules.crates.get(name);
    if (crate) ctx.crates.drop({ kind: 'gift', object: crate.crateGiftObject }, spot.x, spot.z);
    else {
      // Scenery stands where the map says, also on ground nobody could build on
      const eid = ctx.gameRules.buildings.has(name) ? ctx.spawnBuilding(ctx.game.getWorld(), name, owners[owner], spot.x, spot.z, turns)
        : place(ctx, owners[owner], name, spot, turns);
      if (eid >= 0 && owners[owner] === ENEMY) garrison.push(eid);
    }
  }
  return garrison;
}

/** Tells a computer player where to found its base: on the nearest rock that is wide enough. */
export function settle(ctx: GameContext, side: number, house: House, near: Spot): void {
  const { x, z } = findFreePlace(ctx, `${house}ConYard`, near.x, near.z, 0, 1) ?? near;
  ctx.aiPlayers[side - 1]?.setBasePosition(x, z);
}

function startOf(ctx: GameContext, field: Battlefield, battle: CampaignBattle, side: BattleSide, attacks: boolean): Spot {
  const inWorld = (x: number, z: number) => ({ x: x * TILE_SIZE, z: z * TILE_SIZE });
  if (attacks) {
    const entrances = ctx.mapMetadata?.entrances ?? [];
    const door = (battle.special ? undefined : entrances.find(e => e.marker === battle.from)) ?? entrances[0];
    if (door) return inWorld(door.x, door.z);
  }
  const standing = side.buildings[0];
  const bases = field.bases.filter(([kind]) => kind === 'Default' || (standing && kind === 'Primary'));
  const distance = ([, x, z]: Battlefield['bases'][number]) => (standing ? Math.hypot(x - standing.x, z - standing.z) : 0);
  const base = bases.sort((a, b) => distance(a) - distance(b))[0] ?? ['Default', 20, 20];
  return inWorld(base[1], base[2]);
}

/** What is left from the last battle, filled up to a yard, a barracks, a refinery and two windtraps. */
function startBase(ctx: GameContext, id: number, side: BattleSide, yard: Spot): void {
  const has = (kind: string) => (ctx.productionSystem.getPlayerBuildings(id)?.get(side.house + kind) ?? 0);
  for (const b of side.buildings) place(ctx, id, b.type, { x: b.x * TILE_SIZE, z: b.z * TILE_SIZE }, b.turns);
  if (!has('ConYard')) place(ctx, id, `${side.house}ConYard`, yard, 0, 1);
  const centre = sidePosition(ctx, id);
  for (const [kind, wanted] of [['SmWindtrap', 2], ['Refinery', 1], ['Barracks', 1]] as const) {
    for (let n = has(kind); n < wanted; n++) {
      const eid = place(ctx, id, side.house + kind, centre, 0, 1);
      if (kind === 'Refinery' && eid >= 0) place(ctx, id, 'Harvester', centre);
    }
  }
  // The refinery of the last battle stood there without one, and no money came
  if (side.buildings.some(({ type }) => type === `${side.house}Refinery`)) place(ctx, id, 'Harvester', centre);
}

/** Turrets in front of the computer's base, in a row across the way from the player. */
function guardBase(ctx: GameContext, side: BattleSide, turrets: number): void {
  const kinds = [...ctx.gameRules.buildings.values()].filter(def => def.aiDefence && !def.wall && def.name.startsWith(side.house)).sort((a, b) => a.techLevel - b.techLevel);
  const allowed = kinds.filter((def, i) => i === 0 || def.techLevel <= side.tech);
  const base = sidePosition(ctx, ENEMY), from = ctx.startPositions[PLAYER];
  const away = Math.hypot(from.x - base.x, from.z - base.z) || 1;
  const ahead = { x: (from.x - base.x) / away, z: (from.z - base.z) / away };
  for (let i = 0; i < turrets && allowed.length > 0; i++) {
    const along = (i - (turrets - 1) / 2) * 12;
    place(ctx, ENEMY, allowed[i % allowed.length].name, { x: base.x + ahead.x * 22 - ahead.z * along, z: base.z + ahead.z * 22 + ahead.x * along }, 0, 1);
  }
}

/** The buildings a side keeps for the next battle here: at most one of each of seven kinds. */
export function standingBuildings(ctx: GameContext, side: number, house: string): CampaignBattle['player']['buildings'] {
  const kept = new Map<string, CampaignBattle['player']['buildings'][number]>();
  for (const eid of buildingQuery(ctx.game.getWorld())) {
    const name = ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] ?? '';
    if (Owner.playerId[eid] !== side || Health.current[eid] <= 0 || kept.has(name)) continue;
    if (!KEPT.some(kind => name === house + kind)) continue;
    const { tx, tz } = worldToTile(Position.x[eid], Position.z[eid]);
    kept.set(name, { type: name, x: tx, z: tz, turns: Math.round(Rotation.y[eid] / (Math.PI / 2)) & 3 });
  }
  return [...kept.values()];
}
const KEPT = ['ConYard', 'Barracks', 'Factory', 'Hanger', 'Outpost', 'Refinery', 'SmWindtrap'];

export function sideHousePrefixes(battle: CampaignBattle): string[] {
  return battle.player.sideHouses.map(house => SIDE_HOUSE_PREFIX[house]);
}

/** At its true speed a beast that has to come near makes so much more of its way before it is shot than when the missions were tuned */
const FARTHER = 25 / 16;

/** What each side of a battle may build, and who stands beside it. */
export function setUpSides(ctx: GameContext, battle: CampaignBattle): void {
  ctx.victorySystem.setEnabled(false); // ctx.mission says when a battle of the campaign is over
  ctx.productionSystem.setMaxUnits(MOST_UNITS);
  const allow = (side: number, { house, tech }: BattleSide, friends: readonly SideHouse[]) => {
    ctx.productionSystem.setTechLevel(side, tech);
    ctx.productionSystem.setHouses(side, [HOUSE_NAMES[house], ...friends.map(friend => SIDE_HOUSE_IN_RULES[friend])]);
  };
  allow(PLAYER, battle.player, battle.player.sideHouses);
  const { arsenal } = ctx.combatSystem;
  // One touch of theirs kills. If they stood more than in the original, a handful would overrun every squad of a mission.
  // More than whole since they run at their true speed: otherwise the robot saves Duke Achillus in 3 battles of 25 and not in 11
  arsenal.takeWholeHits(({ name }) => name === 'TLContaminator', FARTHER);
  // Leeches the same, but no more than that: two missions in which they come all the time were won in 12 battles of 40, and so in 28
  arsenal.takeWholeHits(({ name }) => name === 'TLLeech', PACE.units * FARTHER);
  // The harvester with the bomb has to be stopped on its way by what stands there in the second minute. Where raids come with fewer men it stands less
  if (isGiftOfBomb(battle.script)) arsenal.takeWholeHits(({ name }) => name === 'FakeHarvester', 1 / termsOf(ctx).raids);
  // Five scouts on wheels must be able to fell a base
  if (isLesson(battle)) arsenal.takeWholeHits(({ building, guns }) => building !== null && !building.wall && guns.length === 0);
  const ally = computersAlly(battle, termsOf(ctx));
  if (battle.enemy) allow(ENEMY, battle.enemy, ally ? [ally] : []);
}
