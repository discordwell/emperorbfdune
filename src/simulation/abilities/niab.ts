import type { GameContext } from '../../core/GameContext';
import { AttackTarget, Body, MoveTarget, Position } from '../../core/ECS';
import { VEHICLE } from '../Navigation';
import { Rest } from '../combat/Fighters';
import { defOf, tell } from './Specials';

export function canFold(ctx: GameContext, eid: number, x: number, z: number): boolean {
  if (ctx.specials.asleep.has(eid)) return false;
  const reach = Body.radius[eid], w = ctx.terrain.getMapWidth() * 2, h = ctx.terrain.getMapHeight() * 2;
  return x > reach && z > reach && x < w - reach && z < h - reach && !ctx.movement.isBlocked(x, z, VEHICLE);
}

/** The navigator folds space: the tank is there at once, and rests. */
export function fold(ctx: GameContext, eid: number, x: number, z: number): void {
  tell('foldFrom', eid);
  Position.x[eid] = x;
  Position.z[eid] = z;
  Position.y[eid] = ctx.terrain.getHeightAt(x, z) + 0.1;
  MoveTarget.active[eid] = AttackTarget.active[eid] = 0;
  ctx.combatSystem.forgetOrders(eid);
  ctx.specials.asleep.set(eid, { until: ctx.game.getTickCount() + defOf(ctx, eid)!.teleportSleepTime });
  ctx.combatSystem.rest(eid, Rest.Asleep, true);
  tell('foldTo', eid);
}

export function updateAsleep(ctx: GameContext, tick: number): void {
  for (const [eid, { until }] of ctx.specials.asleep) {
    if (tick < until) continue;
    ctx.specials.asleep.delete(eid);
    ctx.combatSystem.rest(eid, Rest.Asleep, false);
  }
}
