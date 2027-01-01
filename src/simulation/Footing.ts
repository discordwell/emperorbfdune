/** Whoever stands badly goes to better ground nearby: out of poison, and out of the reach of somebody who shells him from far off. */
import type { GameContext } from '../core/GameContext';
import { TILE_SIZE } from '../utils/MathUtils';
import { Body, Combat, Harvester, Position, hasComponent, unitQuery } from '../core/ECS';
import { poolsFor, type Pool } from './Hazards';
import { packToLeave } from './abilities/bigGuns';

interface Place { x: number; z: number }

/** So far he looks, in so many directions. */
const LOOKS = 14 * TILE_SIZE, DIRECTIONS = 16;
/** A stretch out of reach of his target counts so many times. */
const OUT_OF_REACH = 3;
/** So much farther than a gun shoots somebody is safe from it. */
const SAFE = 2 * TILE_SIZE;

/** Who stands in poison steps out of it, and who is away from his post does not return into it. */
export function leavePoison(ctx: GameContext): void {
  const { combatSystem: combat } = ctx, world = ctx.game.getWorld();
  for (const eid of unitQuery(world)) {
    if (hasComponent(world, Harvester, eid)) continue;
    const isSetUp = combat.isDeployed(eid) && combat.getStance(eid) !== 2;
    if (isSetUp || combat.mayStepAside(eid)) {
      const target = combat.targetOf(eid), loses = (x: number, z: number) => target < 0 ? 0
        : OUT_OF_REACH * Math.max(0, combat.fighters.gapTo(x, z, target) - Combat.attackRange[eid]);
      const clean = cleanGround(ctx, eid, { x: Position.x[eid], z: Position.z[eid] }, loses);
      if (clean && isSetUp) packToLeave(ctx, eid);
      else if (clean) combat.stepAside(eid, clean.x, clean.z);
    }
    const post = combat.isWaiting(eid) ? combat.getGuardPosition(eid) : undefined;
    if (!post || Math.hypot(post.x - Position.x[eid], post.z - Position.z[eid]) < TILE_SIZE) continue;
    const clean = cleanGround(ctx, eid, post);
    if (clean) combat.setGuardPosition(eid, clean.x, clean.z);
  }
}

/** Out of the reach of somebody whom he cannot answer. */
export function stepBack(ctx: GameContext, eid: number, shooter: number): void {
  const { combatSystem: combat } = ctx, px = Position.x[eid], pz = Position.z[eid], reach = Combat.attackRange[shooter] + Body.radius[eid] + SAFE;
  if (!combat.mayStepAside(eid)) return;
  const pools = poolsFor(ctx, eid, px, pz, 2 * LOOKS);
  const place = nearestGround(ctx, eid, { x: px, z: pz }, (x, z) => isOutOf(pools, x, z) && Math.hypot(Position.x[shooter] - x, Position.z[shooter] - z) > reach);
  if (place) combat.stepAside(eid, place.x, place.z);
}

export function standsInPoison(ctx: GameContext, eid: number): boolean {
  return ctx.groundSplats.length > 0 && !isOutOf(poolsFor(ctx, eid, Position.x[eid], Position.z[eid], 2 * LOOKS), Position.x[eid], Position.z[eid]);
}

const isOutOf = (pools: Pool[], x: number, z: number) => pools.every(pool => Math.hypot(pool.x - x, pool.z - z) >= pool.room);

/** Null when the place is clean, or when there is no better one. */
function cleanGround(ctx: GameContext, eid: number, at: Place, loses?: (x: number, z: number) => number): Place | null {
  const pools = poolsFor(ctx, eid, at.x, at.z, 2 * LOOKS);
  return isOutOf(pools, at.x, at.z) ? null : nearestGround(ctx, eid, at, (x, z) => isOutOf(pools, x, z), loses);
}

function nearestGround(ctx: GameContext, eid: number, at: Place, suits: (x: number, z: number) => boolean, loses: (x: number, z: number) => number = () => 0): Place | null {
  const { movement } = ctx, mover = movement.moverOf(eid);
  let best = Infinity, place: Place | null = null;
  for (let far = TILE_SIZE; far <= LOOKS && far < best; far += TILE_SIZE) {
    for (let k = 0; k < DIRECTIONS; k++) {
      const turn = (k / DIRECTIONS + eid * 0.618) * 2 * Math.PI, x = at.x + Math.cos(turn) * far, z = at.z + Math.sin(turn) * far;
      const score = far + loses(x, z);
      if (score >= best || !suits(x, z) || movement.isBlocked(x, z, mover) || isTaken(ctx, eid, x, z)) continue;
      best = score;
      place = { x, z };
    }
  }
  return place;
}

const others = new Int32Array(64);
function isTaken(ctx: GameContext, eid: number, x: number, z: number): boolean {
  const { nearby } = ctx.combatSystem, room = Body.radius[eid], count = nearby.units(x, z, room + 2, others);
  for (let i = 0; i < count; i++) if (others[i] !== eid && Math.hypot(Position.x[others[i]] - x, Position.z[others[i]] - z) < room + Body.radius[others[i]]) return true;
  return false;
}
