/** What the allies of a computer player have: it settles elsewhere, does not look for the enemy there, and spares them. Nothing where everybody fights for himself. */
import type { GameContext } from '../core/GameContext';
import { Health, Owner, Position, buildingQuery, unitQuery } from '../core/ECS';
import type { Point } from './Ground';

function placesOf({ game, diplomacy }: GameContext, player: number, query: typeof buildingQuery): Point[] {
  return query(game.getWorld()).filter(eid => diplomacy.isAlly(player, Owner.playerId[eid]) && Health.current[eid] > 0 && Position.x[eid] >= 0)
    .map(eid => ({ x: Position.x[eid], z: Position.z[eid] }));
}

export const buildingsOfAllies = (ctx: GameContext, player: number): Point[] => placesOf(ctx, player, buildingQuery);
export const unitsOfAllies = (ctx: GameContext, player: number): Point[] => placesOf(ctx, player, unitQuery);
