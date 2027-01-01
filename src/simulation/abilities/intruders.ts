import type { GameContext } from '../../core/GameContext';
import { Health, Owner, Position, buildingQuery, unitQuery } from '../../core/ECS';
import { TILE_SIZE } from '../../utils/MathUtils';
import { leadingComputer } from '../Leaders';
import { defOf } from './Specials';

/** Steps between two looks, and how near to a building an engineer or saboteur has come for it */
const LOOK = 5, NEAR = 15 * TILE_SIZE;

/** Whoever of a person's stands near a building that an enemy engineer or saboteur walks to goes for him first. A computer player has its own guard. */
export function interceptIntruders(ctx: GameContext, tick: number): void {
  if (tick % LOOK !== 0) return;
  const { combatSystem: combat } = ctx, { fighters: f, sight } = combat, world = ctx.game.getWorld();
  const intruders = unitQuery(world).filter(eid => { const def = defOf(ctx, eid); return (def?.engineer || def?.saboteur) && f.lives(eid) && !f.flies[eid]; });
  if (intruders.length === 0) return;
  for (const building of buildingQuery(world)) {
    const owner = Owner.playerId[building];
    if (Health.current[building] <= 0 || f.loadout[building] < 0 || f.of(building).building!.wall || leadingComputer(ctx, owner)) continue;
    for (const eid of intruders) {
      if (Owner.playerId[eid] === owner || f.gapTo(Position.x[eid], Position.z[eid], building) > NEAR) continue;
      if (f.shownTo(eid, owner) && sight.sees(owner, Position.x[eid], Position.z[eid], f.onRock[eid] === 1)) combat.intercept(eid, building);
    }
  }
}
