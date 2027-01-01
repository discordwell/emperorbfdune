/** The raids that mission scripts send against the player come with fewer men where the difficulty says so. */
import type { GameContext } from '../../core/GameContext';
import { termsOf } from '../../ai/Skill';
import { Owner, UnitType, hasComponent } from '../../core/ECS';
import { PLAYER } from '../../simulation/Diplomacy';
import { vanish } from './SideOrders';

/**
 * Of the men whom a script has just made and never asks for again, a share stays
 * away. Whoever has a name in the script (the convoy, the general, the saboteur)
 * always comes, and so do the troops that stand on the map from the beginning.
 */
export function thinRaids(ctx: GameContext, made: number[]): void {
  const { raids } = termsOf(ctx);
  if (raids >= 1) return;
  const foes = made.filter(eid => eid >= 0 && hasComponent(ctx.game.getWorld(), UnitType, eid) && ctx.diplomacy.isEnemy(Owner.playerId[eid], PLAYER));
  // Evenly through the list, so that the mixture of the raid stays
  foes.forEach((eid, i) => { if (Math.floor((i + 1) * raids) === Math.floor(i * raids)) vanish(eid); });
}
