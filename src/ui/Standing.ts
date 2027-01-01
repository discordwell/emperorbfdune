import type { GameContext } from '../core/GameContext';
import { Harvester, Health, MoveTarget, Owner, Position, UnitType, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { getShortName } from '../config/DisplayNames';
import { HarvesterState } from '../simulation/HarvestSystem';
import { poolRadius } from '../simulation/Hazards';
import { HAZE } from '../simulation/Sandstorm';
import { worldToTile } from '../utils/MathUtils';
import type { Message } from './MessageFeed';
import { placesOf } from './Places';
import { sideName } from './Sides';

const PLAYER = 0;
/** World units round the flying sand in which one should get out of its way */
const STORM_COMES = HAZE + 16;
/** World units that an army walks in about ten seconds */
const MARCH = 80;
/** Steps after which a harvester without work is a matter for the player */
const IDLE = 150;
const SECOND = 25;

/** Spice that the player has seen; what still lies in the dark must not be given away. */
export function isSpiceKnown(terrain: Pick<GameContext['terrain'], 'getMapWidth' | 'getMapHeight' | 'getSpice'>, fog: Pick<GameContext['fogOfWar'], 'isTileExplored'>): boolean {
  for (let tz = 0; tz < terrain.getMapHeight(); tz++) for (let tx = 0; tx < terrain.getMapWidth(); tx++) {
    if (terrain.getSpice(tx, tz) > 0 && fog.isTileExplored(tx, tz)) return true;
  }
  return false;
}

/** Whom of the player's units the ground hurts where they are now: as far as the rules reach, from the edge of the body on. */
export function inPoison(ctx: GameContext, units: number[]): number[] {
  const { commands, combatSystem: { damage } } = ctx, pools = ctx.groundSplats.filter(({ type, ownerPlayerId }) => type === 'fallout' || ownerPlayerId !== PLAYER);
  const suffers = (eid: number, type: string): boolean => !commands.unitDef(eid)?.canFly && (type === 'fallout' || commands.unitDef(eid)?.infantry === true);
  return pools.length === 0 ? [] : units.filter(eid => pools.some(({ x, z, type }) => suffers(eid, type) && damage.blastGap(x, z, eid) < poolRadius(ctx, type)));
}

/** How the player stands: lines that stay as long as something is wrong, each with what helps. A press on one leads there. */
export function showStanding(ctx: GameContext): void {
  const { game, terrain, fogOfWar, scene, harvestSystem, productionSystem, selectionManager, gameRules, commands, sidebar, minimapRenderer, repairingBuildings, house } = ctx;
  const { feed } = ctx.selectionPanel, { lookAt } = placesOf(ctx);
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

  /** Does its way lead through the storm within the next seconds? An army that only heard of it when it was there lost four men of five. */
  const marchesInto = (eid: number, at: { x: number; z: number }): boolean => {
    if (MoveTarget.active[eid] !== 1) return false;
    const x = Position.x[eid], z = Position.z[eid], dx = MoveTarget.x[eid] - x, dz = MoveTarget.z[eid] - z, way = Math.hypot(dx, dz), far = Math.min(way, MARCH);
    if (way < 1) return false;
    const along = Math.max(0, Math.min(far, ((at.x - x) * dx + (at.z - z) * dz) / way));
    return Math.hypot(x + dx / way * along - at.x, z + dz / way * along - at.z) < HAZE;
  };

  /** Harvesters get out of its way by themselves. */
  const storm = (units: number[]): Message | null => {
    const { at } = ctx.sandstorm;
    if (!at) return null;
    const inDanger = units.filter(eid => {
      const { tx, tz } = worldToTile(Position.x[eid], Position.z[eid]);
      if (marchesInto(eid, at)) return !hasComponent(game.getWorld(), Harvester, eid) && !commands.unitDef(eid)?.canFly;
      return !hasComponent(game.getWorld(), Harvester, eid) && !commands.unitDef(eid)?.canFly && terrain.isSand(tx, tz) && Math.hypot(at.x - Position.x[eid], at.z - Position.z[eid]) < STORM_COMES;
    });
    return inDanger.length ? { text: `Sandstorm: ${namesOf(inDanger)} in its way, get off the sand`, weight: 'warning', color: 'var(--bad)', go: take(inDanger) } : null;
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

  /** Each goes the shortest way out. Who was chosen stays chosen: the line took the army out of the hand in the middle of a fight. */
  const leavePoison = (units: number[]): void => {
    for (const eid of units.filter(mine)) {
      const x = Position.x[eid], z = Position.z[eid], isClean = (at: { x: number; z: number }): boolean => ctx.groundSplats.every(pool => Math.hypot(pool.x - at.x, pool.z - at.z) > poolRadius(ctx, pool.type) + 2);
      for (let far = 4, found = false; far <= 40 && !found; far += 3) for (let turn = 0; turn < 12 && !found; turn++) {
        const at = { x: x + Math.cos(turn * Math.PI / 6) * far, z: z + Math.sin(turn * Math.PI / 6) * far };
        found = isClean(at) && !ctx.movement.isBlocked(at.x, at.z, ctx.movement.moverOf(eid)) && commands.canReach([eid], at);
        if (found) ctx.orders.give({ type: 'move', eids: [eid], ...at });
      }
    }
  };

  /** They do not leave by themselves, and one saw them die with no enemy near. */
  const poison = (units: number[]): Message | null => {
    const hurt = inPoison(ctx, units);
    if (hurt.length === 0) return null;
    return { text: `${hurt.length} ${hurt.length > 1 ? 'units stand' : 'unit stands'} in poison. Press here: out of it`, weight: 'warning', color: 'var(--bad)', go: () => leavePoison(hurt) };
  };

  /** Nobody should march round the whole map for the last building: a press goes from one to the next. */
  let looked = 0;
  const end = (): Message | null => {
    const rest = [...minimapRenderer.alwaysShown], isBuildings = rest.some(eid => !hasComponent(game.getWorld(), UnitType, eid));
    if (rest.length === 0) return null;
    const sides = new Set(rest.map(eid => Owner.playerId[eid])), thing = `${isBuildings ? 'building' : 'unit'}${rest.length > 1 ? 's' : ''} left`;
    // Another enemy may still have his whole base
    const what = ctx.opponents.length > 1 && sides.size === 1 ? `${sideName(ctx, [...sides][0])}: ${rest.length} ${thing}` : `${rest.length} enemy ${thing}`;
    return {
      text: `${what}${minimapRenderer.isRadarActive() ? ', shown on the radar' : ''}`, weight: 'warning',
      go: () => { const eid = rest[looked++ % rest.length]; (lookAt({ x: Position.x[eid], z: Position.z[eid] }) ?? (() => minimapRenderer.flashPing(Position.x[eid], Position.z[eid], '#ff7a5c')))(); },
    };
  };

  EventBus.on('game:tick', ({ tick, steps }) => {
    if (tick % SECOND >= steps) return;
    const units = unitQuery(game.getWorld()).filter(mine), harvesters = units.filter(eid => hasComponent(game.getWorld(), Harvester, eid) && gameRules.units.get(commands.unitDef(eid)?.name ?? '')?.harvester);
    feed.hold('storm', storm(units));
    feed.hold('power', power());
    feed.hold('idle', idle(harvesters, tick));
    feed.hold('no harvester', noHarvester(harvesters));
    feed.hold('money', money(harvesters));
    feed.hold('poison', poison(units));
    feed.hold('left', end());
  });
}
