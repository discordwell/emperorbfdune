import type { GameContext } from '../core/GameContext';
import { Health, Owner, Position, buildingQuery } from '../core/ECS';
import { yardOf } from '../simulation/Arrivals';
import { footprintOf, positionOf } from '../simulation/BuildingGrid';
import { NEUTRAL } from '../simulation/Diplomacy';
import { TILE_SIZE } from '../utils/MathUtils';

/** Tiles between two looks; a base needs so many good places for a yard within so many tiles */
const STEP = 4, AROUND = 12, GOOD = 12;
/** Nearer to the own base it is the same rock; nearer to somebody else's an MCV does not live long. In tiles */
const OWN = 24, FOREIGN = 40;

interface Place { x: number; z: number }

/** The nearest rock with room for a second base, from this place. */
export function otherRock(ctx: GameContext, from: Place, player: number): Place | null {
  const { buildingGrid: grid, terrain } = ctx, yard = yardOf(ctx, player);
  if (!yard) return null;
  const fp = footprintOf(yard), places: Place[] = [], far = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.z - b.z) / TILE_SIZE;
  const standing = buildingQuery(ctx.game.getWorld()).filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] < NEUTRAL)
    .map(eid => ({ x: Position.x[eid], z: Position.z[eid], room: Owner.playerId[eid] === player ? OWN : FOREIGN }));
  for (let tz = 0; tz < terrain.getMapHeight(); tz += STEP) for (let tx = 0; tx < terrain.getMapWidth(); tx += STEP) if (grid.fits(yard, tx, tz)) places.push(positionOf(fp, tx, tz));
  return places.sort((a, b) => far(a, from) - far(b, from))
    .find(at => standing.every(one => far(at, one) > one.room) && places.filter(other => far(at, other) < AROUND).length >= GOOD) ?? null;
}
