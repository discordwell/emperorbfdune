import type { GameContext } from '../../core/GameContext';
import type { Culprit } from '../combat/Damage';
import { AttackTarget, MoveTarget, Owner } from '../../core/ECS';
import { GameConstants } from '../../utils/Constants';
import { defOf, tell } from './Specials';

export function canBeDeviated(ctx: GameContext, eid: number): boolean {
  const def = defOf(ctx, eid);
  return def !== null && def.canBeDeviated && !def.infantry && !def.canFly;
}

/** The gas makes a vehicle fight for whoever fired it, for a while. */
export function deviate(ctx: GameContext, target: number, by: Culprit): boolean {
  const owner = Owner.playerId[target];
  if (ctx.diplomacy.isFriend(by.owner, owner) || !canBeDeviated(ctx, target)) return false;
  const until = ctx.game.getTickCount() + GameConstants.DEVIATE_DURATION;
  const before = ctx.specials.deviated.get(target), isBack = before?.owner === by.owner;
  if (isBack) ctx.specials.deviated.delete(target);
  else ctx.specials.deviated.set(target, { owner: before?.owner ?? owner, until });
  change(ctx, target, by.owner);
  tell(isBack ? 'deviationOver' : 'deviated', target, by.owner, owner);
  return true;
}

export function updateDeviated(ctx: GameContext, tick: number): void {
  for (const [eid, { owner, until }] of ctx.specials.deviated) {
    if (tick < until) continue;
    const holder = Owner.playerId[eid];
    ctx.specials.deviated.delete(eid);
    change(ctx, eid, owner);
    tell('deviationOver', eid, owner, holder);
  }
}

/** A unit fights for somebody else now, and everything it was told is over. */
export function change(ctx: GameContext, eid: number, owner: number): void {
  Owner.playerId[eid] = owner;
  AttackTarget.active[eid] = MoveTarget.active[eid] = 0;
  ctx.combatSystem.forgetOrders(eid);
}
