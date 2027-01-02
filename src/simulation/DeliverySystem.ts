/**
 * Units that a mission script brings by air: one hanging under a carryall, or several out of a frigate. Nobody leads
 * these planes, they come from the edge of the map and go back there.
 */
import type { GameContext } from '../core/GameContext';
import { Health, MoveTarget, Owner, Position, Rotation } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { place } from '../core/CampaignSpawn';

interface Spot { x: number; z: number }

type Flight = {
  plane: number;
  side: number;
  from: Spot;
  to: Spot;
  phase: 'in' | 'down' | 'out';
  /** The step in which it began to let its load down, or lets the next one out */
  since: number;
} & ({ kind: 'carryall'; cargo: number } | { kind: 'frigate'; cargo: string[] });

/** The cargo hangs this far below the carryall. */
const ROPE = 2;
const SINK_STEPS = 18, UNLOAD_EVERY = 12;
const ARRIVED = 3;
const FRIGATE_HOLDS = 16;

export class DeliverySystem {
  private flights: Flight[] = [];

  /** Is this one of its planes? */
  flies(eid: number): boolean { return this.flights.some(flight => flight.plane === eid); }

  isCarried(eid: number): boolean {
    return this.flights.some(flight => flight.kind === 'carryall' && flight.phase !== 'out' && flight.cargo === eid);
  }

  /** A unit is brought to a place under a carryall. */
  carryIn(ctx: GameContext, cargo: number, to: Spot, from: Spot): void {
    const plane = this.launch(ctx, 'Carryall', Owner.playerId[cargo], to, from);
    if (plane < 0) return;
    ctx.movement.orderStop([cargo]);
    ctx.movement.setCarried(cargo, true);
    ctx.combatSystem.setSuppressed(cargo, true);
    this.flights.push({ kind: 'carryall', plane, side: Owner.playerId[cargo], from, to, phase: 'in', since: 0, cargo });
    this.hang(cargo, plane);
  }

  /** A frigate comes and lets units out one after the other. */
  land(ctx: GameContext, side: number, to: Spot, from: Spot, types: string[]): void {
    const plane = this.launch(ctx, 'Frigate', side, to, from);
    if (plane >= 0) this.flights.push({ kind: 'frigate', plane, side, from, to, phase: 'in', since: 0, cargo: types.slice(0, FRIGATE_HOLDS) });
  }

  private launch(ctx: GameContext, type: string, side: number, to: Spot, from: Spot): number {
    const plane = ctx.spawnUnit(ctx.game.getWorld(), type, side, from.x, from.z);
    if (plane >= 0) ctx.movement.orderMove([plane], to.x, to.z);
    return plane;
  }

  update(ctx: GameContext): void {
    if (!ctx.frozen) this.flights = this.flights.filter(flight => this.fly(ctx, flight));
  }

  /** Returns false when the flight is over. */
  private fly(ctx: GameContext, flight: Flight): boolean {
    const { plane } = flight, tick = ctx.game.getTickCount();
    if (Health.current[plane] <= 0) {
      // Shot down: what hangs under it falls to the ground and lives
      if (flight.kind === 'carryall' && flight.phase !== 'out') this.setDown(ctx, flight.cargo, { x: Position.x[plane], z: Position.z[plane] });
      return false;
    }
    if (flight.kind === 'carryall' && flight.phase !== 'out' && Health.current[flight.cargo] <= 0) this.leave(ctx, flight);
    if (flight.phase !== 'down') {
      const goal = flight.phase === 'in' ? flight.to : flight.from;
      const there = Math.hypot(Position.x[plane] - goal.x, Position.z[plane] - goal.z) < ARRIVED;
      if (flight.phase === 'out' && there) {
        Health.current[plane] = 0;
        EventBus.emit('unit:died', { entityId: plane, killerEntity: -1, silent: true });
        return false;
      }
      if (!there && MoveTarget.active[plane] === 0) ctx.movement.orderMove([plane], goal.x, goal.z);
      if (flight.kind === 'carryall' && flight.phase === 'in') this.hang(flight.cargo, plane);
      if (flight.phase === 'in' && there) { flight.phase = 'down'; flight.since = tick; }
      return true;
    }
    if (flight.kind === 'carryall') {
      const down = (tick - flight.since) / SINK_STEPS, ground = ctx.terrain.getHeightAt(flight.to.x, flight.to.z) + 0.1;
      Position.x[flight.cargo] = flight.to.x;
      Position.z[flight.cargo] = flight.to.z;
      Position.y[flight.cargo] = Math.max(ground, Position.y[plane] - ROPE + (ground - Position.y[plane] + ROPE) * down);
      if (down < 1) return true;
      this.setDown(ctx, flight.cargo, flight.to);
      this.leave(ctx, flight);
    } else if ((tick - flight.since) % UNLOAD_EVERY === 0) {
      const type = flight.cargo.shift();
      if (!type) { this.leave(ctx, flight); return true; }
      const eid = place(ctx, flight.side, type, flight.to);
      if (eid >= 0) EventBus.emit('unit:delivered', { entityId: eid, owner: flight.side });
    }
    return true;
  }

  private leave(ctx: GameContext, flight: Flight): void {
    flight.phase = 'out';
    ctx.movement.orderMove([flight.plane], flight.from.x, flight.from.z);
  }

  private hang(cargo: number, plane: number): void {
    Position.x[cargo] = Position.x[plane];
    Position.z[cargo] = Position.z[plane];
    Position.y[cargo] = Position.y[plane] - ROPE;
    Rotation.y[cargo] = Rotation.y[plane];
  }

  private setDown(ctx: GameContext, cargo: number, at: Spot): void {
    Position.x[cargo] = at.x;
    Position.z[cargo] = at.z;
    Position.y[cargo] = ctx.terrain.getHeightAt(at.x, at.z) + 0.1;
    ctx.movement.setCarried(cargo, false);
    ctx.combatSystem.setSuppressed(cargo, false);
    ctx.sandwormSystem.hasLanded(cargo);
  }
}
