import type { GameContext, GroundSplat } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { Harvester, Health, MoveTarget, Owner, Position, UnitType, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { getShortName } from '../config/DisplayNames';
import { HarvesterState } from '../simulation/HarvestSystem';
import { poolRadius } from '../simulation/Hazards';
import { HAZE } from '../simulation/Sandstorm';
import { worldToTile } from '../utils/MathUtils';
import type { Message } from './MessageFeed';
import { hintedButton } from './FirstSteps';
import { byFinger } from './hand';
import { buildingToFall, enemiesOf, ownSide, sideName } from './Sides';

/** World units round the flying sand in which one should get out of its way */
const STORM_COMES = HAZE + 16;
/** Steps after which a harvester without work is a matter for the player */
const IDLE = 150;
const SECOND = 25;
/** World units: no unit is wider from its middle on. */
const LARGEST = 8;
/** Steps after which one who stands in poison does not leave it by himself */
const STAYS = 2 * SECOND;
/** Steps after which a finished building, or money, has been forgotten */
const FORGOTTEN = 30 * SECOND;
/** So long an arrow stands over what is left of the enemy after a press */
const POINTED = 20 * SECOND;
/** So much money is more than one needs, but not in the first minutes */
const SPARE = 4000, EARLY = 180 * SECOND;

/** Spice that the player has seen; what still lies in the dark must not be given away. */
export function isSpiceKnown(terrain: Pick<GameContext['terrain'], 'getMapWidth' | 'getMapHeight' | 'getSpice'>, fog: Pick<GameContext['fogOfWar'], 'isTileExplored'>): boolean {
  for (let tz = 0; tz < terrain.getMapHeight(); tz++) for (let tx = 0; tx < terrain.getMapWidth(); tx++) {
    if (terrain.getSpice(tx, tz) > 0 && fog.isTileExplored(tx, tz)) return true;
  }
  return false;
}

/** Ink vine does nothing to the men of whoever threw it, until it burns. */
export const hurtsOwn = ({ type, ownerPlayerId }: GroundSplat): boolean => type !== 'inkvine' || ownerPlayerId !== PLAYER;

/** Whom of the player's units the ground hurts where they are now: as far as the rules reach, from the edge of the body on. */
export function inPoison(ctx: GameContext, units: number[]): number[] {
  const { commands, combatSystem: { damage } } = ctx;
  const pools = ctx.groundSplats.filter(hurtsOwn).map(({ x, z, type }) => ({ x, z, isFallout: type === 'fallout', radius: poolRadius(ctx, type) }));
  if (pools.length === 0) return [];
  // A thousand units and hundreds of pools: each looks only at those in the cells round it
  const wide = Math.max(...pools.map(({ radius }) => radius)) + LARGEST, cells = new Map<number, typeof pools>();
  const cellOf = (x: number, z: number): number => Math.floor(z / wide) * CELLS + Math.floor(x / wide);
  for (const pool of pools) { const at = cellOf(pool.x, pool.z), there = cells.get(at); if (there) there.push(pool); else cells.set(at, [pool]); }
  return units.filter(eid => {
    const def = commands.unitDef(eid), x = Position.x[eid], z = Position.z[eid], middle = cellOf(x, z);
    if (!def || def.canFly) return false;
    for (let row = -CELLS; row <= CELLS; row += CELLS) for (let at = middle + row - 1; at <= middle + row + 1; at++) {
      if (cells.get(at)?.some(pool => (pool.isFallout || def.infantry) && damage.blastGap(pool.x, pool.z, eid) < pool.radius)) return true;
    }
    return false;
  });
}
/** More than there are beside each other on any map */
const CELLS = 4096;

/** How the player stands: lines that stay as long as something is wrong, each with what helps. A press on one leads there. */
export function showStanding(ctx: GameContext): void {
  const { game, terrain, fogOfWar, scene, harvestSystem, productionSystem, selectionManager, gameRules, commands, sidebar, minimapRenderer, repairingBuildings, combatSystem } = ctx, house = ownSide(ctx);
  const { feed } = ctx.selectionPanel;
  const own = (suffix: string): string => house.prefix + suffix;
  const nameOf = (eid: number): string => getShortName(commands.unitDef(eid)?.name ?? '');
  const namesOf = (eids: number[]): string => eids.length === 1 ? nameOf(eids[0]) : `${eids.length} units`;
  const mine = (eid: number): boolean => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0 && Position.x[eid] >= 0;
  /** To these units, with all of them selected, so that the next press sends them away. */
  const take = (eids: number[]) => (): void => {
    const alive = eids.filter(mine);
    if (alive.length === 0) return;
    selectionManager.select(alive);
    scene.panTo(Position.x[alive[0]], Position.z[alive[0]]);
  };

  /** Each of them to the nearest place that is good. Who was chosen stays chosen: the line took the army out of the hand in the middle of a fight. */
  const sendTo = (units: number[], isGood: (x: number, z: number) => boolean, farthest: number): void => {
    for (const eid of units.filter(mine)) {
      const x = Position.x[eid], z = Position.z[eid];
      for (let far = 4, found = false; far <= farthest && !found; far += 3) for (let turn = 0; turn < 12 && !found; turn++) {
        const at = { x: x + Math.cos(turn * Math.PI / 6) * far, z: z + Math.sin(turn * Math.PI / 6) * far };
        found = isGood(at.x, at.z) && !ctx.movement.isBlocked(at.x, at.z, ctx.movement.moverOf(eid)) && commands.canReach([eid], at);
        if (found) ctx.orders.give({ type: 'move', eids: [eid], ...at });
      }
    }
  };
  const leavePoison = (units: number[]): void => sendTo(units, (x, z) => ctx.groundSplats.every(pool => Math.hypot(pool.x - x, pool.z - z) > poolRadius(ctx, pool.type) + 2), 40);
  /** On rock or out of its reach */
  const leaveStorm = (units: number[]): void => {
    const { at } = ctx.sandstorm;
    if (at) sendTo(units, (x, z) => { const { tx, tz } = worldToTile(x, z); return !terrain.isSand(tx, tz) || Math.hypot(at.x - x, at.z - z) > STORM_COMES + 8; }, 70);
  };

  /** Most go out of its way by themselves. Guns that are set up do not, nor whoever was told to stay. */
  const storm = (units: number[]): Message | null => {
    const { at } = ctx.sandstorm;
    if (!at) return null;
    const inDanger = units.filter(eid => {
      const { tx, tz } = worldToTile(Position.x[eid], Position.z[eid]);
      return MoveTarget.active[eid] === 0 && !combatSystem.mayStepAside(eid) && !hasComponent(game.getWorld(), Harvester, eid) && !commands.unitDef(eid)?.canFly
        && terrain.isSand(tx, tz) && Math.hypot(at.x - Position.x[eid], at.z - Position.z[eid]) < STORM_COMES;
    });
    return inDanger.length ? { text: `Sandstorm: ${namesOf(inDanger)} in its way. Press here: out of it`, weight: 'warning', color: 'var(--bad)', go: () => leaveStorm(inDanger) } : null;
  };

  /** Since when each harvester stands idle */
  const idleSince = new Map<number, number>();
  const idle = (harvesters: number[], tick: number): Message | null => {
    for (const eid of [...idleSince.keys()]) if (!harvesters.includes(eid)) idleSince.delete(eid);
    for (const eid of harvesters) {
      if (Harvester.state[eid] !== HarvesterState.Idle || MoveTarget.active[eid] === 1) idleSince.delete(eid);
      else if (!idleSince.has(eid)) idleSince.set(eid, tick);
    }
    const list = [...idleSince].filter(([, since]) => tick - since > IDLE).map(([eid]) => eid), isOne = list.length === 1;
    if (list.length === 0) return null;
    const who = isOne ? 'Harvester stands' : `${list.length} Harvesters stand`;
    if (!productionSystem.ownsAnyBuildingSuffix(PLAYER, 'Refinery')) return { text: `${who} idle: no Refinery`, weight: 'warning', go: take(list) };
    return isSpiceKnown(terrain, fogOfWar) ? { text: `${who} idle: send ${isOne ? 'it' : 'them'} to spice`, weight: 'warning', go: take(list) }
      : { text: `${isOne ? 'The Harvester waits' : 'The Harvesters wait'}: no spice in sight`, weight: 'news' };
  };

  const noHarvester = (harvesters: number[]): Message | null => {
    if (harvesters.length > 0 || !productionSystem.ownsAnyBuildingSuffix(PLAYER, 'Refinery') || !isSpiceKnown(terrain, fogOfWar)) return null;
    // The first one comes with the Refinery, as soon as that stands
    if (buildingQuery(game.getWorld()).some(eid => Owner.playerId[eid] === PLAYER && ctx.rising.has(eid) && commands.buildingDef(eid)?.refinery)) return null;
    const steps = harvestSystem.nextReplacement(PLAYER);
    if (steps !== null) return { text: `No Harvester: a new one comes in ${Math.ceil(steps / SECOND)} s`, weight: 'warning' };
    if (productionSystem.getQueue(PLAYER, false, 'vehicle').some(({ typeName }) => typeName === 'Harvester')) return { text: 'No Harvester: a new one is being built', weight: 'warning' };
    const canBuy = productionSystem.ownsAnyBuildingSuffix(PLAYER, 'Factory'), price = productionSystem.getAdjustedCost(PLAYER, 'Harvester', false);
    return { text: canBuy ? `No Harvester: buy one in the Factory, $${price}` : 'No Harvester: build a Factory to get one', weight: 'warning', color: 'var(--bad)', go: () => sidebar.point(canBuy ? 'Harvester' : own('Factory')) };
  };

  /** A windtrap is ordered, waits for its place or rises already. */
  const powerComes = (): boolean => {
    const gives = (name: string): boolean => (gameRules.buildings.get(name)?.powerGenerated ?? 0) > 0;
    return productionSystem.getQueue(PLAYER, true).some(({ typeName }) => gives(typeName)) || (ctx.finishedBuildings[PLAYER] ?? []).some(gives)
      || [...ctx.rising.keys()].some(eid => Owner.playerId[eid] === PLAYER && gives(commands.buildingDef(eid)?.name ?? ''));
  };

  const power = (): Message | null => {
    const { produced, consumed } = productionSystem.getPowerInfo(PLAYER);
    if (consumed <= produced) return null;
    const guns = buildingQuery(game.getWorld()).some(eid => mine(eid) && commands.buildingDef(eid)?.disableWithLowPower), canBuild = !powerComes() && productionSystem.ownsAnyBuildingSuffix(PLAYER, 'ConYard');
    return {
      text: `Low power: building is slow${guns ? ', turrets are off' : ''}${canBuild ? '. Build a Windtrap' : ''}`, weight: 'warning', color: 'var(--bad)',
      go: canBuild ? () => sidebar.point(own('SmWindtrap')) : undefined,
    };
  };

  const money = (harvesters: number[]): Message | null => {
    const wants = repairingBuildings.size > 0 || [true, false].some(isBuilding => productionSystem.getQueue(PLAYER, isBuilding).length > 0);
    if (!wants || harvesters.length === 0 || harvestSystem.getSolaris(PLAYER) >= 50) return null;
    return { text: 'Money is gone: wait for the Harvester', weight: 'warning', go: take([harvesters[0]]) };
  };

  /** Since when each of them stands in it */
  const poisonedSince = new Map<number, number>();
  /** Most step out of it by themselves. Who was told to stay does not, nor who finds no way, and one saw them die with no enemy near. */
  const poison = (units: number[], tick: number): Message | null => {
    const inIt = inPoison(ctx, units);
    for (const eid of [...poisonedSince.keys()]) if (!inIt.includes(eid)) poisonedSince.delete(eid);
    for (const eid of inIt) if (!poisonedSince.has(eid)) poisonedSince.set(eid, tick);
    const hurt = inIt.filter(eid => tick - poisonedSince.get(eid)! >= STAYS && MoveTarget.active[eid] === 0);
    if (hurt.length === 0) return null;
    return { text: `${hurt.length} ${hurt.length > 1 ? 'units stand' : 'unit stands'} in poison. Press here: out of it`, weight: 'warning', color: 'var(--bad)', go: () => leavePoison(hurt) };
  };

  let waiting = 0, waitsSince = 0;
  /** A finished building is forgotten in a fight. The time begins anew whenever one of them is placed. */
  const place = (tick: number): Message | null => {
    const finished = ctx.buildingPlacement.waiting();
    if (finished.length === 0 || finished.length < waiting || waiting === 0) waitsSince = tick;
    waiting = finished.length;
    // The line for beginners may say so already
    if (finished.length === 0 || tick - waitsSince < FORGOTTEN || finished.includes(hintedButton() ?? '')) return null;
    const what = finished.length === 1 ? `The ${getShortName(finished[0])} still waits` : `${finished.length} buildings still wait`;
    return { text: `${what} for a place. Press here${byFinger() ? '' : ' or B'}`, weight: 'news', go: () => ctx.buildingPlacement.takeNext() };
  };

  let richSince = 0, hasToldOfMoney = false;
  /** Once in a battle: much money lies there while a barracks or factory has more orders than it gets done. */
  const tellOfSpareMoney = (tick: number): void => {
    if (hasToldOfMoney) return;
    const busy = (['infantry', 'vehicle'] as const).find(line => productionSystem.getQueue(PLAYER, false, line).length > 1 && productionSystem.speedOf(PLAYER, line) > 0 && productionSystem.speedOf(PLAYER, line) < 3);
    if (!busy || tick < EARLY || harvestSystem.getSolaris(PLAYER) < SPARE || !productionSystem.ownsAnyBuildingSuffix(PLAYER, 'ConYard')) { richSince = tick; return; }
    if (tick - richSince < FORGOTTEN) return;
    hasToldOfMoney = true;
    const maker = own(busy === 'infantry' ? 'Barracks' : 'Factory');
    feed.tell({ text: `Money lies unused: a ${productionSystem.speedOf(PLAYER, busy) === 1 ? 'second' : 'third'} ${getShortName(maker)} works at full speed, too`, go: () => sidebar.point(maker) });
  };

  /** Nobody should march round the whole map for the last building: a press goes from one to the next. */
  let looked = 0;
  const end = (): Message | null => {
    const rest = [...minimapRenderer.alwaysShown].filter(eid => Health.current[eid] > 0), isBuildings = rest.some(eid => !hasComponent(game.getWorld(), UnitType, eid));
    if (rest.length === 0) return null;
    const sides = new Set(rest.map(eid => Owner.playerId[eid])), thing = `${isBuildings ? buildingToFall(ctx) : 'unit'}${rest.length > 1 ? 's' : ''} left`;
    // Another enemy may still have his whole base
    const what = enemiesOf(ctx).length > 1 && sides.size === 1 ? `${sideName(ctx, [...sides][0])}: ${rest.length} ${thing}` : `${rest.length} enemy ${thing}`;
    return {
      text: `${what}${minimapRenderer.isRadarActive() ? ', shown on the radar' : ''}`, weight: 'warning',
      // Also where nobody has been yet: an arrow stands there in the dark, or the press seems to do nothing
      go: () => {
        const eid = rest[looked++ % rest.length], x = Position.x[eid], z = Position.z[eid];
        scene.panTo(x, z);
        minimapRenderer.flashPing(x, z, '#ff7a5c');
        ctx.report.pointAt({ x, z, side: null, who: 'Enemies', until: game.getTickCount() + POINTED });
      },
    };
  };

  // The steps end with the battle, and "1 unit left" stood there beside "is beaten"
  EventBus.on('game:decided', () => feed.hold('left', null));
  EventBus.on('game:tick', ({ tick, steps }) => {
    if (tick % SECOND >= steps) return;
    // Who is out has nothing to do any more
    if (ctx.victorySystem.isBeaten(PLAYER)) {
      for (const key of ['storm', 'power', 'idle', 'no harvester', 'money', 'poison', 'place', 'left']) feed.hold(key, null);
      return;
    }
    const units = unitQuery(game.getWorld()).filter(mine), harvesters = units.filter(eid => hasComponent(game.getWorld(), Harvester, eid) && gameRules.units.get(commands.unitDef(eid)?.name ?? '')?.harvester);
    feed.hold('storm', storm(units));
    feed.hold('power', power());
    feed.hold('idle', idle(harvesters, tick));
    feed.hold('no harvester', noHarvester(harvesters));
    feed.hold('money', money(harvesters));
    feed.hold('poison', poison(units, tick));
    feed.hold('place', place(tick));
    tellOfSpareMoney(tick);
    feed.hold('left', end());
  });
}
