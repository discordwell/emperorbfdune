import type { GameContext } from '../../core/GameContext';
import { Health, Owner, Veterancy } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';
import { tell } from './Specials';

/**
 * A soldier of the Atreides who has reached his highest rank can go back into the barracks as an instructor. He does not
 * come out again, and whoever of his kind is trained from then on starts one rank higher.
 */
export function canTeach(ctx: GameContext, man: number, school: number): boolean {
  const f = ctx.combatSystem.fighters;
  if (!f.lives(man) || !f.lives(school) || Owner.playerId[man] !== Owner.playerId[school] || ctx.specials.replicas.has(man)) return false;
  const { unit, ranks } = f.of(man), top = ranks.length - 1;
  return unit?.infantry === true && unit.primaryBuilding === 'ATBarracks' && f.of(school).name === 'ATBarracks'
    && top > 0 && Veterancy.rank[man] === top && ctx.productionSystem.firstRank(Owner.playerId[man], unit.name) < top;
}

export function teach(ctx: GameContext, man: number): void {
  ctx.productionSystem.raiseFirstRank(Owner.playerId[man], ctx.combatSystem.fighters.of(man).name);
  tell('taught', man);
  Health.current[man] = 0;
  EventBus.emit('unit:died', { entityId: man, killerEntity: -1, silent: true });
}
