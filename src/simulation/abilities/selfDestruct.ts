import type { GameContext } from '../../core/GameContext';
import { AttackTarget, Health, MoveTarget, Owner, Position, unitQuery } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';
import { TILE_SIZE } from '../../utils/MathUtils';
import { Rest } from '../combat/Fighters';
import { defOf, tell } from './Specials';

/** A Devastator's reactor takes a second to go; an Infiltrator is seen for two seconds before its bang. */
const REACTOR_FUSE = 25, INFILTRATOR_FUSE = 50;
/** How near a bomber must come. */
const TOUCH = 1.2;
const EXPOSED_FOR = 100, EXPOSING_RANGE = 10 * TILE_SIZE;

export function startFuse(ctx: GameContext, eid: number): void {
  const { specials, combatSystem } = ctx;
  if (specials.fuses.has(eid)) return;
  const def = defOf(ctx, eid)!;
  const fuse = def.selfDestruct ? REACTOR_FUSE : def.infiltrator ? INFILTRATOR_FUSE : 1;
  specials.fuses.set(eid, { until: ctx.game.getTickCount() + fuse });
  MoveTarget.active[eid] = AttackTarget.active[eid] = 0;
  combatSystem.rest(eid, Rest.Fuse, true);
  if (def.infiltrator) specials.exposed.set(eid, { until: Infinity });
  if (fuse > 1) tell('overload', eid);
}

export function updateFuses(ctx: GameContext, tick: number): void {
  for (const [eid, { until }] of ctx.specials.fuses) if (tick >= until) goOff(ctx, eid);
}

function goOff(ctx: GameContext, eid: number): void {
  const def = defOf(ctx, eid), x = Position.x[eid], z = Position.z[eid], owner = Owner.playerId[eid];
  ctx.specials.fuses.delete(eid);
  if (!def || Health.current[eid] <= 0) return;
  tell(def.selfDestruct ? 'reactor' : def.infiltrator ? 'infiltrator' : 'saboteur', eid);
  Health.current[eid] = 0;
  EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, consumed: true });
  ctx.combatSystem.damage.explode(def.resource, x, z, { eid: -1, owner });
  if (def.infiltrator) exposeAround(ctx, x, z, owner);
}

/** The bang of an Infiltrator shows whoever hides nearby. */
function exposeAround(ctx: GameContext, x: number, z: number, owner: number): void {
  const until = ctx.game.getTickCount() + EXPOSED_FOR;
  for (const eid of unitQuery(ctx.game.getWorld())) {
    if (!ctx.diplomacy.isFriend(owner, Owner.playerId[eid]) && Math.hypot(Position.x[eid] - x, Position.z[eid] - z) < EXPOSING_RANGE) ctx.specials.exposed.set(eid, { until });
  }
}

/** Saboteurs and Infiltrators run up to what they are sent against and blow up there. */
export function bombOnContact(ctx: GameContext, eid: number, target: number): void {
  if (ctx.combatSystem.approach(eid, target, TOUCH)) startFuse(ctx, eid);
}
