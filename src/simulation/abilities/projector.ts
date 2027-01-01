import type { GameContext } from '../../core/GameContext';
import { Health, MoveTarget, Owner, Position, UnitType, hasComponent } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';
import { GameConstants } from '../../utils/Constants';
import { TILE_SIZE } from '../../utils/MathUtils';
import { Rest } from '../combat/Fighters';
import { defOf, tell } from './Specials';

/** An enemy who comes this near sees through it. */
const SEEN_THROUGH = 1.5 * TILE_SIZE;

export function canProject(ctx: GameContext, eid: number, original: number): boolean {
  const def = defOf(ctx, original), me = Owner.playerId[eid];
  return def !== null && def.projectable && !def.canFly && original !== eid && !ctx.specials.replicas.has(original)
    && ctx.combatSystem.fighters.lives(original) && ctx.combatSystem.fighters.shownTo(original, me);
}

/** Puts a copy of any unit beside the projector, which holds still for it. One at a time. */
export function project(ctx: GameContext, eid: number, original: number): void {
  endProjection(ctx, eid);
  const side = Position.x[original] >= Position.x[eid] ? 1 : -1;
  const copy = ctx.spawnUnit(ctx.game.getWorld(), defOf(ctx, original)!.name, Owner.playerId[eid], Position.x[eid] + side * 4, Position.z[eid]);
  if (copy < 0) return;
  MoveTarget.active[eid] = 0;
  ctx.specials.replicas.set(copy, { eid, original, until: ctx.game.getTickCount() + defOf(ctx, eid)!.lifespan });
  ctx.combatSystem.fighters.replica[copy] = 1;
  if (!GameConstants.REPLICA_SHOULD_FIRE) ctx.combatSystem.rest(copy, Rest.Other, true);
  tell('projected', copy);
}

export function endProjection(ctx: GameContext, projector: number): void {
  for (const [copy, { eid }] of ctx.specials.replicas) if (eid === projector) vanish(ctx, copy);
}

export function vanish(ctx: GameContext, copy: number): void {
  if (!ctx.specials.replicas.delete(copy)) return;
  tell('replicaGone', copy);
  Health.current[copy] = 0;
  EventBus.emit('unit:died', { entityId: copy, killerEntity: -1, silent: true });
}

export function updateReplicas(ctx: GameContext, tick: number): void {
  const { fighters, nearby } = ctx.combatSystem, world = ctx.game.getWorld();
  for (const [copy, { eid, original, until }] of ctx.specials.replicas) {
    const same = fighters.lives(original) && hasComponent(world, UnitType, original);
    if (tick >= until || !fighters.lives(eid) || !same || MoveTarget.active[eid] === 1) { vanish(ctx, copy); continue; }
    if ((tick + copy) % 5 !== 0) continue;
    const count = nearby.units(Position.x[copy], Position.z[copy], SEEN_THROUGH + 2, found);
    for (let i = 0; i < count; i++) {
      if (!fighters.isFoe(Owner.playerId[found[i]], copy)) continue;
      if (fighters.gapTo(Position.x[copy], Position.z[copy], found[i]) < SEEN_THROUGH) { vanish(ctx, copy); break; }
    }
  }
}
const found = new Int32Array(64);
