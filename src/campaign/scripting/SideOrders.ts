/**
 * Orders that mission scripts give to a whole side (SideAI...).
 *
 * The first order makes a group of the side's units; units that come later
 * join it. A group has one order at a time. Without one it stays around the
 * place where it is and fights what comes near. It knows where its enemies
 * are, but it never builds anything.
 */
import type { GameContext } from '../../core/GameContext';
import { Harvester, Health, MoveTarget, Owner, Position, buildingQuery, hasComponent, unitQuery } from '../../core/ECS';
import { Hands } from '../../ai/Hands';
import { EventBus } from '../../core/EventBus';
import { TILE_SIZE } from '../../utils/MathUtils';
import { simRng } from '../../utils/DeterministicRNG';
import { entranceNear } from './tok/ScriptPlaces';

interface Spot { x: number; z: number }

export type Order =
  | { kind: 'free'; around: Spot | null }
  /** Hunts the nearest enemies, of one side only when `side` is given. Never ends. */
  | { kind: 'hunt'; side: number | null }
  | { kind: 'move'; to: Spot }
  | { kind: 'attack'; object: number }
  | { kind: 'guard'; object: number }
  /** Leaves the map by the nearest entrance */
  | { kind: 'leave'; door: Spot }
  | { kind: 'enter'; object: number }
  /** Runs about in panic. Never ends. */
  | { kind: 'panic'; around: Spot | null }
  /** Loiters. Never ends. */
  | { kind: 'loiter'; around: Spot | null };

interface Group {
  order: Order;
  /** For orders that keep going past enemies: fight them after all */
  fights: boolean;
  /** The order was carried out and nobody has asked yet */
  finished: boolean;
  /** Tick of the next look at the group */
  next: number;
  /** Where the group goes at the moment */
  goal: Spot | null;
  /** Tick since which hunters stand before something that none of them can hurt */
  baffled: number | null;
}

const LOOK_EVERY = 20;
const HUNT_EVERY = 100;
/** So long hunters stay before a building that they cannot hurt, then they look for somebody whom they can */
const BAFFLED = 1500;
const tiles = (n: number) => n * TILE_SIZE;

export class SideOrders {
  private groups = new Map<number, Group>();

  has(side: number): boolean {
    return this.groups.has(side);
  }

  /** Makes a group of the side unless it has one. */
  control(ctx: GameContext, side: number): void {
    if (!this.groups.has(side)) this.give(ctx, side, { kind: 'free', around: null });
  }

  /** A person and the computer players lead their sides themselves. */
  give(ctx: GameContext, side: number, order: Order): void {
    if (side < ctx.totalPlayers) return;
    this.groups.set(side, { order, fights: false, finished: false, next: ctx.game.getTickCount() + 1, goal: null, baffled: null });
  }

  stop(ctx: GameContext, side: number): void {
    if (this.groups.has(side)) this.give(ctx, side, { kind: 'free', around: null });
  }

  setFights(side: number, fights: boolean): void {
    const group = this.groups.get(side);
    if (group) group.fights = fights;
  }

  /** True once after an order was carried out. */
  takeFinished(side: number): boolean {
    const group = this.groups.get(side);
    if (!group?.finished) return false;
    group.finished = false;
    return true;
  }

  leave(ctx: GameContext, side: number): void {
    this.give(ctx, side, { kind: 'leave', door: entranceNear(ctx, this.middle(ctx, side)) });
  }

  panic(ctx: GameContext, side: number): void {
    this.give(ctx, side, { kind: 'panic', around: null });
  }

  loiter(ctx: GameContext, side: number): void {
    this.give(ctx, side, { kind: 'loiter', around: null });
  }

  update(ctx: GameContext, tick: number): void {
    const isQuiet = ctx.mission?.first?.isQuiet(ctx, tick);
    for (const [side, group] of this.groups) {
      if (tick < group.next || (isQuiet && group.order.kind === 'hunt')) continue;
      group.next = tick + LOOK_EVERY;
      const units = this.units(ctx, side);
      if (units.length > 0) this.lead(ctx, side, group, units, tick);
      else if (group.order.kind === 'leave' || group.order.kind === 'enter') this.finish(group, group.order.kind === 'leave' ? group.order.door : { x: 0, z: 0 });
    }
  }

  // --- carrying out ---

  private lead(ctx: GameContext, side: number, group: Group, units: number[], tick: number): void {
    const order = group.order, hands = new Hands(ctx);
    const fights = (eid: number) => ctx.combatSystem.targetOf(eid) >= 0, isIdle = (eid: number) => MoveTarget.active[eid] === 0;
    // Scripts give the order first and make the squad afterwards: its post is where the squad is found
    if ('around' in order) order.around ??= place(units[0]);
    const passing = order.kind === 'move' || order.kind === 'attack' || order.kind === 'leave' || order.kind === 'enter';
    if (order.kind !== 'hunt' && order.kind !== 'panic' && order.kind !== 'loiter' && (!passing || group.fights)) {
      const seen = this.enemyInSight(ctx, side, units);
      if (seen) {
        hands.attackMove(units.filter(eid => !fights(eid) && !hands.isGoingTo(eid, seen.x, seen.z, tiles(4))), seen.x, seen.z);
        group.goal = null;
        return;
      }
    }

    switch (order.kind) {
      case 'hunt': {
        const canHurt = this.canHurt(ctx, units), goesOn = group.baffled !== null && tick - group.baffled >= BAFFLED;
        const prey = this.nearestPrey(ctx, side, units, order.side, goesOn ? canHurt : null);
        if (prey && prey.far < tiles(8) && !canHurt(prey.eid)) group.baffled ??= tick;
        const goal = prey ?? (group.goal && !units.every(isIdle) ? group.goal : this.wander(ctx, place(units[0]), 16));
        const moved = !group.goal || distance(group.goal, goal) > tiles(4);
        hands.attackMove(units.filter(eid => !fights(eid) && (moved || isIdle(eid))), goal.x, goal.z);
        group.goal = goal;
        group.next = tick + (moved ? HUNT_EVERY : LOOK_EVERY);
        break;
      }
      case 'free': {
        if (group.goal === null || simRng.chance(LOOK_EVERY / 225)) {
          group.goal = this.wander(ctx, order.around!, 4);
          hands.move(units, group.goal.x, group.goal.z);
        }
        break;
      }
      case 'move':
        if (this.travel(hands, group, units, order.to)) this.finish(group, order.to);
        break;
      case 'attack':
      case 'guard': {
        const target = ctx.missionScriptRunner?.objects.entity(ctx.game.getWorld(), order.object) ?? -1;
        if (target < 0) { this.finish(group, place(units[0])); break; }
        if (order.kind === 'attack') hands.attack(units, target, true);
        else if (Position.x[target] < 0) break; // he sits in a transport: they wait until he comes out
        else if (!group.goal || distance(group.goal, place(target)) > tiles(4)) {
          group.goal = place(target);
          hands.move(units, group.goal.x, group.goal.z);
        }
        break;
      }
      case 'leave':
        for (const eid of units) if (distance(place(eid), order.door) < tiles(2.5)) vanish(eid);
        this.keepGoing(hands, group, units, order.door);
        break;
      case 'enter': {
        const target = ctx.missionScriptRunner?.objects.entity(ctx.game.getWorld(), order.object) ?? -1;
        if (target < 0) { this.finish(group, place(units[0])); break; }
        if (units.every(eid => distance(place(eid), place(target)) < tiles(5))) {
          for (const eid of units) vanish(eid);
          this.finish(group, place(target));
        } else this.keepGoing(hands, group, units, place(target));
        break;
      }
      case 'panic':
        for (const eid of units) {
          if (!isIdle(eid) && !simRng.chance(0.25)) continue;
          const to = this.wander(ctx, order.around!, 16);
          hands.move([eid], to.x, to.z);
        }
        break;
      case 'loiter':
        for (const eid of units) {
          if (!isIdle(eid) || !simRng.chance(LOOK_EVERY / 175)) continue;
          const step = this.wander(ctx, place(eid), 2);
          if (distance(step, order.around!) < tiles(4)) hands.move([eid], step.x, step.z);
        }
        break;
    }
  }

  private finish(group: Group, at: Spot): void {
    group.order = { kind: 'free', around: at };
    group.finished = true;
    group.goal = at;
    group.fights = false;
  }

  /** Walks to a place. True when all who can get there have arrived. */
  private travel(hands: Hands, group: Group, units: number[], to: Spot): boolean {
    this.keepGoing(hands, group, units, to);
    const reach = tiles(3 + Math.sqrt(units.length));
    return units.every(eid => distance(place(eid), to) < reach);
  }

  private keepGoing(hands: Hands, group: Group, units: number[], to: Spot): void {
    const first = !group.goal || distance(group.goal, to) > 1;
    group.goal = to;
    const reach = tiles(3 + Math.sqrt(units.length));
    hands.move(first ? units : units.filter(eid => MoveTarget.active[eid] === 0 && distance(place(eid), to) >= reach), to.x, to.z);
  }

  // --- looking ---

  /** Whom an order concerns: not the harvesters, planes that bring something, and MCVs. */
  private units(ctx: GameContext, side: number): number[] {
    const world = ctx.game.getWorld(), { fighters } = ctx.combatSystem;
    return unitQuery(world).filter(eid => {
      if (Owner.playerId[eid] !== side || Health.current[eid] <= 0 || Position.x[eid] < 0 || hasComponent(world, Harvester, eid)) return false;
      const def = fighters.of(eid).unit!;
      return !def.mcv && !def.carryall && !ctx.deliverySystem.flies(eid) && !ctx.deliverySystem.isCarried(eid);
    });
  }

  private middle(ctx: GameContext, side: number): Spot {
    const units = this.units(ctx, side);
    return units.length ? place(units[0]) : { x: 0, z: 0 };
  }

  private wander(ctx: GameContext, around: Spot, reach: number): Spot {
    const x = around.x + tiles(simRng.int(-reach, reach)), z = around.z + tiles(simRng.int(-reach, reach));
    return { x: clamp(x, 4, ctx.terrain.getMapWidth() * TILE_SIZE - 4), z: clamp(z, 4, ctx.terrain.getMapHeight() * TILE_SIZE - 4) };
  }

  /** Can one of these do that one harm? Raiders who turn men into their own stood in an emptied camp until the end because its barracks was the nearest. */
  private canHurt(ctx: GameContext, units: number[]): (target: number) => boolean {
    const { combatSystem: combat } = ctx, { fighters: f } = combat;
    const kinds = [...new Map(units.filter(eid => f.of(eid).guns.length > 0).map(eid => [f.loadout[eid], eid])).values()];
    return target => kinds.length === 0 || kinds.some(eid => f.powerAgainst(eid, target) > 0 && (combat.worth?.(eid, target) ?? 1) > 0);
  }

  /** The nearest enemy that these can get at: who cannot shoot at planes does not run after them, and nobody hunts walls and barrels. */
  private nearestPrey(ctx: GameContext, side: number, hunters: number[], only: number | null, canHurt: ((target: number) => boolean) | null): (Spot & { eid: number; far: number }) | null {
    const { fighters: f } = ctx.combatSystem, world = ctx.game.getWorld(), from = place(hunters[0]), mover = ctx.movement.moverOf(hunters[0]);
    const hitsAir = hunters.some(eid => f.of(eid).guns.some(gun => gun.hitsAir)), flies = f.flies[hunters[0]] === 1;
    const prey = [...unitQuery(world), ...buildingQuery(world)].filter(eid => {
      if (!f.lives(eid) || (only === null ? !f.isFoe(side, eid) : Owner.playerId[eid] !== only) || (canHurt ? !canHurt(eid) : f.flies[eid] && !hitsAir)) return false;
      const { building } = f.of(eid);
      return !building || (!building.wall && building.house !== 'Incidental');
    }).map(eid => ({ eid, ...place(eid), far: distance(place(eid), from) })).sort((a, b) => a.far - b.far);
    return prey.find(({ x, z }) => flies || ctx.movement.canReach(from.x, from.z, x, z, mover)) ?? null;
  }

  private nearestEnemy(ctx: GameContext, side: number, from: Spot, reach: number, canHurt: (target: number) => boolean): Spot | null {
    const world = ctx.game.getWorld(), { fighters: f } = ctx.combatSystem;
    let best = -1, bestDistance = reach;
    for (const query of [unitQuery(world), buildingQuery(world)]) for (const eid of query) {
      if (!f.lives(eid) || !f.isFoe(side, eid) || f.of(eid).building?.house === 'Incidental' || !canHurt(eid)) continue;
      const d = distance(place(eid), from);
      if (d < bestDistance) { best = eid; bestDistance = d; }
    }
    return best < 0 ? null : place(best);
  }

  private enemyInSight(ctx: GameContext, side: number, units: number[]): Spot | null {
    const canHurt = this.canHurt(ctx, units);
    // The outermost members see for the others
    for (const eid of units.length > 6 ? [units[0], units[units.length >> 1], units[units.length - 1]] : units) {
      const seen = this.nearestEnemy(ctx, side, place(eid), tiles(ctx.combatSystem.fighters.of(eid).unit!.viewRange || 8), canHurt);
      if (seen) return seen;
    }
    return null;
  }
}

const place = (eid: number): Spot => ({ x: Position.x[eid], z: Position.z[eid] });
const distance = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** Takes a unit off the map without a death. */
export function vanish(eid: number): void {
  Health.current[eid] = 0;
  EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, silent: true });
}

