import type { GameContext } from '../core/GameContext';
import type { World } from '../core/ECS';
import { Health, MoveTarget, Owner, Position, Rotation, Speed, UnitType, hasComponent, unitQuery } from '../core/ECS';
import { stepAngle } from '../utils/MathUtils';
import { freeSpot } from './Doors';
import type { HarvestSystem } from './HarvestSystem';
import type { Point } from './Refineries';

export const Flight = { Idle: 0, Fetching: 1, Lifting: 2, Carrying: 3, Lowering: 4 } as const;
type Flight = typeof Flight[keyof typeof Flight];

/** How far the load hangs below, how near is right above, and what going down and up again takes, in steps */
const ROPE = 2.6, OVER = 3, SINK_STEPS = 18;
/** A flight has to save this many seconds */
const WORTH = 3;

interface Trip { flight: Flight; cargo: number; since: number; }

/**
 * Carryalls work by themselves, as in the original: they fetch full harvesters from the spice, set them down on a pad, carry
 * empty ones back, and lift those in danger. What a harvester wants and where it goes, HarvestSystem knows.
 */
export class Carryalls {
  private trips = new Map<number, Trip>();
  private isCarryall: boolean[] = [];

  constructor(private ctx: GameContext, private harvest: HarvestSystem) {
    this.isCarryall = ctx.typeRegistry.unitTypeNames.map(name => ctx.gameRules.units.get(name)?.carryall ?? false);
  }

  /** The carryall that hangs over a harvester or is on its way to it */
  of(harvester: number): { eid: number; near: boolean } | null {
    for (const [eid, trip] of this.trips) {
      if (trip.cargo === harvester) return { eid, near: trip.flight !== Flight.Fetching || this.over(eid, harvester) < 10 };
    }
    return null;
  }

  /** It hangs over its load and takes it, or lets it go. */
  grips(eid: number): boolean {
    const flight = this.trips.get(eid)?.flight;
    return flight === Flight.Lifting || flight === Flight.Lowering;
  }

  count(owner: number): number {
    let count = 0;
    for (const eid of this.trips.keys()) if (Owner.playerId[eid] === owner) count++;
    return count;
  }

  update(world: World, tick: number): void {
    for (const eid of unitQuery(world)) {
      if (this.isCarryall[UnitType.id[eid]] && Health.current[eid] > 0 && !this.trips.has(eid) && !this.ctx.deliverySystem.flies(eid)) {
        this.trips.set(eid, { flight: Flight.Idle, cargo: -1, since: tick });
      }
    }
    for (const [eid, trip] of [...this.trips]) {
      if (!hasComponent(world, UnitType, eid) || Health.current[eid] <= 0) {
        this.trips.delete(eid);
        if (trip.flight >= Flight.Lifting) this.drop(world, trip.cargo);
        continue;
      }
      if (trip.cargo >= 0 && (!hasComponent(world, UnitType, trip.cargo) || Health.current[trip.cargo] <= 0
        || Owner.playerId[trip.cargo] !== Owner.playerId[eid])) {
        if (trip.flight >= Flight.Lifting && Health.current[trip.cargo] > 0) this.drop(world, trip.cargo);
        this.rest(eid, trip, tick);
      }
      this.fly(world, eid, trip, tick);
    }
    if (tick % 5 === 0) this.assign(world);
  }

  private over(eid: number, p: number): number {
    return Math.hypot(Position.x[eid] - Position.x[p], Position.z[eid] - Position.z[p]);
  }

  private rest(eid: number, trip: Trip, tick: number): void {
    trip.flight = Flight.Idle;
    trip.cargo = -1;
    trip.since = tick;
    const home = this.harvest.nearestHome(eid);
    if (home) this.flyTo(eid, home);
  }

  private flyTo(eid: number, p: Point): void {
    MoveTarget.x[eid] = p.x;
    MoveTarget.z[eid] = p.z;
    MoveTarget.active[eid] = 1;
  }

  /** Free carryalls take whoever needs them most: first those in danger, then the nearest. */
  private assign(world: World): void {
    const free = [...this.trips].filter(([, trip]) => trip.flight === Flight.Idle);
    if (free.length === 0) return;
    for (const want of this.harvest.wantLift(world)) {
      if (this.of(want.eid)) continue;
      let best = -1, bestSeconds = Infinity;
      free.forEach(([eid], i) => {
        if (Owner.playerId[eid] !== Owner.playerId[want.eid] || this.trips.get(eid)!.cargo >= 0) return;
        const seconds = this.over(eid, want.eid) / Math.max(1, Speed.max[eid]);
        if (seconds < bestSeconds) { best = i; bestSeconds = seconds; }
      });
      if (best < 0) continue;
      const [eid, trip] = free[best];
      const inTheAir = 2 * SINK_STEPS / 25 * 2 + want.way / Math.max(1, Speed.max[eid]);
      if (!want.urgent && bestSeconds + inTheAir + WORTH > want.seconds) continue;
      trip.flight = Flight.Fetching;
      trip.cargo = want.eid;
    }
  }

  private fly(world: World, eid: number, trip: Trip, tick: number): void {
    const { cargo } = trip, high = this.ctx.movement.altitudeOf(eid);
    switch (trip.flight) {
      case Flight.Idle:
        return;
      case Flight.Fetching: {
        if (!this.harvest.stillWantsLift(cargo)) return this.rest(eid, trip, tick);
        this.flyTo(eid, { x: Position.x[cargo], z: Position.z[cargo] });
        if (this.over(eid, cargo) > OVER || !this.harvest.readyForLift(cargo)) return;
        this.harvest.hooked(cargo);
        trip.flight = Flight.Lifting;
        trip.since = tick;
        return;
      }
      case Flight.Lifting: {
        const ground = this.ground(cargo), down = Math.min(1, (tick - trip.since) / SINK_STEPS);
        this.hold(eid, { x: Position.x[cargo], z: Position.z[cargo] }, null);
        if (down < 1) {
          Position.y[eid] = ground + high + (ROPE - high) * down;
          return;
        }
        const up = Math.min(1, (tick - trip.since - SINK_STEPS) / SINK_STEPS);
        this.ctx.movement.setCarried(cargo, true);
        Position.y[eid] = ground + ROPE + (high - ROPE) * up;
        Position.y[cargo] = Position.y[eid] - ROPE;
        if (up < 1) return;
        trip.flight = Flight.Carrying;
        this.harvest.lifted(cargo);
        return;
      }
      case Flight.Carrying: {
        const goal = this.harvest.landing(cargo);
        const far = Math.hypot(goal.at.x - Position.x[eid], goal.at.z - Position.z[eid]);
        this.flyTo(eid, goal.at);
        this.hang(eid, cargo);
        if (far > OVER || goal.wait) return;
        trip.flight = Flight.Lowering;
        trip.since = tick;
        return;
      }
      case Flight.Lowering: {
        const goal = this.harvest.landing(cargo), ground = this.ctx.terrain.getHeightAt(goal.at.x, goal.at.z) + 0.1;
        const down = Math.min(1, (tick - trip.since) / SINK_STEPS);
        this.hold(eid, goal.at, goal.angle);
        Position.y[eid] = ground + high + (ROPE - high) * down;
        this.hang(eid, cargo);
        if (down < 1) return;
        this.ctx.movement.setCarried(cargo, false);
        Position.y[cargo] = ground;
        this.harvest.landed(cargo);
        this.rest(eid, trip, tick);
      }
    }
  }

  private ground(eid: number): number {
    return this.ctx.terrain.getHeightAt(Position.x[eid], Position.z[eid]) + 0.1;
  }

  /** Stand still in the air over a point, or glide to it. */
  private hold(eid: number, p: Point, angle: number | null): void {
    MoveTarget.active[eid] = 0;
    Speed.current[eid] = 0;
    const dx = p.x - Position.x[eid], dz = p.z - Position.z[eid], far = Math.hypot(dx, dz), step = Math.min(1, 0.35 / (far || 1));
    Position.x[eid] += dx * step;
    Position.z[eid] += dz * step;
    if (angle !== null) Rotation.y[eid] = stepAngle(Rotation.y[eid], angle, 0.15);
  }

  private hang(eid: number, cargo: number): void {
    Position.x[cargo] = Position.x[eid];
    Position.z[cargo] = Position.z[eid];
    Position.y[cargo] = Position.y[eid] - ROPE;
    Rotation.y[cargo] = Rotation.y[eid];
  }

  /** The carryall was shot down: its load falls to the ground and is damaged. */
  private drop(world: World, cargo: number): void {
    if (cargo < 0 || !hasComponent(world, UnitType, cargo) || Health.current[cargo] <= 0) return;
    this.ctx.movement.setCarried(cargo, false);
    const spot = freeSpot(this.ctx, Position.x[cargo], Position.z[cargo], false, 3);
    Position.x[cargo] = spot.x;
    Position.z[cargo] = spot.z;
    Position.y[cargo] = this.ground(cargo);
    Health.current[cargo] *= 0.5;
    this.harvest.fell(cargo);
  }
}
