import type { GameContext } from '../../core/GameContext';
import { AttackTarget, MoveTarget, Position } from '../../core/ECS';
import { isOnArrakis } from '../../config/Worlds';
import { GameConstants } from '../../utils/Constants';
import { simRng } from '../../utils/DeterministicRNG';
import { worldToTile } from '../../utils/MathUtils';
import { Rest } from '../combat/Fighters';
import { tell } from './Specials';

function onSand(ctx: GameContext, eid: number): boolean {
  const tile = worldToTile(Position.x[eid], Position.z[eid]);
  return ctx.terrain.isSand(tile.tx, tile.tz);
}

/** Snow and dust of other worlds are no sand. */
export const canCallWorm = (ctx: GameContext, eid: number) => isOnArrakis(ctx.activeMapId) && onSand(ctx, eid);

/** A Fedaykin sets out a thumper and waits beside it; the same again takes it back in. */
export function callWorm(ctx: GameContext, eid: number): void {
  if (ctx.specials.calling.has(eid)) { giveUp(ctx, eid); return; }
  const wait = GameConstants.MIN_WORM_RIDE_WAIT + Math.floor(simRng.random() * (GameConstants.MAX_WORM_RIDE_WAIT - GameConstants.MIN_WORM_RIDE_WAIT));
  ctx.specials.calling.set(eid, { until: ctx.game.getTickCount() + wait });
  MoveTarget.active[eid] = AttackTarget.active[eid] = 0;
  ctx.combatSystem.rest(eid, Rest.Calling, true);
  tell('thumper', eid);
}

function giveUp(ctx: GameContext, eid: number): void {
  ctx.specials.calling.delete(eid);
  ctx.combatSystem.rest(eid, Rest.Calling, false);
}

export function updateCalling(ctx: GameContext, tick: number): void {
  for (const [eid, { until }] of ctx.specials.calling) {
    if (MoveTarget.active[eid] === 1) giveUp(ctx, eid); // he was sent away
    else if (tick >= until) {
      giveUp(ctx, eid);
      ctx.sandwormSystem.mount(ctx, eid);
    } else if ((until - tick) % 75 === 0) tell('thumping', eid);
  }
}

export function dismount(ctx: GameContext, worm: number): void {
  ctx.sandwormSystem.dismount(ctx, worm);
}
