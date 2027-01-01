/**
 * One number for everything that decides how a game goes on. Two computers, or a game and its replay, that have the same
 * number in the same step are still the same game. Cheap enough for every second: about 0.1 ms with 600 bodies.
 */

import {
  Position, Rotation, TurretRotation, Health, Owner, UnitType, BuildingType,
  MoveTarget, AttackTarget, Harvester, Veterancy, Combat, Shield, Speed,
  unitQuery, buildingQuery, hasComponent,
} from './ECS';
import type { World } from './ECS';
import type { GameContext } from './GameContext';
import { simRng } from '../utils/DeterministicRNG';

let h = 0;
const float = new Float64Array(1), words = new Int32Array(float.buffer);

function mixInt(value: number): void {
  h = Math.imul(h ^ value, 0x5bd1e995);
  h ^= h >>> 15;
}

function mix(value: number): void {
  float[0] = value;
  mixInt(words[0]);
  mixInt(words[1]);
}

/** `besides`: numbers that are not in the world of units and buildings, like the players' credits. */
export function computeSimulationHash(world: World, besides: number[] = []): number {
  h = 0x811c9dc5 | 0;
  for (const word of simRng.getState()) mixInt(word);
  for (const value of besides) mix(value);
  for (const eid of unitQuery(world)) {
    mixBody(world, eid, UnitType.id[eid]);
    mix(Position.y[eid]);
    mix(Speed.max[eid]);
    mix(Speed.current[eid]);
    mixInt(Veterancy.xp[eid]);
    if (hasComponent(world, Harvester, eid)) {
      mixInt(Harvester.state[eid]);
      mix(Harvester.spiceCarried[eid]);
    }
    if (hasComponent(world, Shield, eid)) mix(Shield.current[eid]);
  }
  for (const eid of buildingQuery(world)) mixBody(world, eid, BuildingType.id[eid]);
  return h >>> 0;
}

function mixBody(world: World, eid: number, type: number): void {
  mixInt(eid);
  mixInt(type);
  mixInt(Owner.playerId[eid]);
  mix(Position.x[eid]);
  mix(Position.z[eid]);
  mix(Health.current[eid]);
  mix(Rotation.y[eid]);
  if (hasComponent(world, MoveTarget, eid) && MoveTarget.active[eid]) {
    mix(MoveTarget.x[eid]);
    mix(MoveTarget.z[eid]);
  }
  if (!hasComponent(world, Combat, eid)) return;
  mix(Combat.fireTimer[eid]);
  if (hasComponent(world, TurretRotation, eid)) mix(TurretRotation.y[eid]);
  if (AttackTarget.active[eid]) mixInt(AttackTarget.entityId[eid]);
}

/** The whole game: the world and what each player owns, builds and waits for. */
export function hashGame(ctx: GameContext): number {
  const besides = [ctx.game.getTickCount(), ctx.deferredActions.length];
  for (let player = 0; player < ctx.totalPlayers; player++) {
    const { produced, consumed } = ctx.productionSystem.getPowerInfo(player);
    besides.push(ctx.harvestSystem.getSolaris(player), produced, consumed);
    for (const queue of [
      ctx.productionSystem.getQueue(player, true),
      ctx.productionSystem.getQueue(player, false, 'infantry'),
      ctx.productionSystem.getQueue(player, false, 'vehicle'),
    ]) besides.push(queue.length, queue[0]?.progress ?? 0);
    for (const ship of ctx.productionSystem.getShips(player)) besides.push(ship.ticksLeft, ship.goods.length);
  }
  for (const { id, x, z } of ctx.crates.lying()) besides.push(id, x, z);
  for (const { x, z, ticksLeft } of ctx.groundSplats) besides.push(x, z, ticksLeft);
  for (const { playerId, charge } of ctx.superweaponSystem.getChargeState()) besides.push(playerId, charge);
  for (const [eid, shots] of ctx.aircraftAmmo) besides.push(eid, shots);
  const storm = ctx.sandstorm.at;
  if (storm) besides.push(storm.x, storm.z);
  return computeSimulationHash(ctx.game.getWorld(), besides);
}

/**
 * Hash history for desync detection.
 * Uses a Map for sparse tick recording (hashes computed every N ticks).
 * Automatically evicts entries older than maxAge ticks.
 */
export class SimulationHashTracker {
  private hashes = new Map<number, number>();

  constructor(private maxAge = 6400) {} // ~256 seconds at 25 TPS

  /** Record a hash for the given tick */
  record(tick: number, hash: number): void {
    this.hashes.set(tick, hash);
    // Evict old entries
    if (this.hashes.size > this.maxAge / 25) {
      const cutoff = tick - this.maxAge;
      for (const t of this.hashes.keys()) {
        if (t <= cutoff) this.hashes.delete(t);
        else break; // Map iterates in insertion order
      }
    }
  }

  /** Get the hash for a specific tick, or null if not available */
  getHash(tick: number): number | null {
    return this.hashes.get(tick) ?? null;
  }

  /** Compare a remote hash against our recorded hash for the same tick */
  verify(tick: number, remoteHash: number): 'match' | 'mismatch' | 'unavailable' {
    const local = this.getHash(tick);
    if (local === null) return 'unavailable';
    return local === remoteHash ? 'match' : 'mismatch';
  }

  /** Get the most recent recorded tick number */
  getLatestTick(): number {
    let latest = 0;
    for (const t of this.hashes.keys()) {
      latest = t;
    }
    return latest;
  }

  /** Reset the tracker */
  reset(): void {
    this.hashes.clear();
  }
}
