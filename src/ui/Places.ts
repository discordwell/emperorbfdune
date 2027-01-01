import type { GameContext } from '../core/GameContext';
import { Health, Owner, Position, buildingQuery } from '../core/ECS';
import { directionOf } from '../utils/Compass';
import { TILE_SIZE, worldToTile } from '../utils/MathUtils';

const PLAYER = 0;
/** World units round our own buildings that count as the base. */
const AT_HOME = 24;

export interface Place { x: number; z: number }

/** Where something is, in words: at the base, or which part of the map, as the radar shows it before it is turned. */
export function whereIs({ x, z }: Place, size: { width: number; depth: number }, base: readonly Place[]): string {
  if (base.some(at => Math.hypot(at.x - x, at.z - z) < AT_HOME)) return 'at your base';
  const dx = x / size.width * 2 - 1, dz = z / size.depth * 2 - 1;
  return Math.hypot(dx, dz) < 0.3 ? 'middle of the map' : directionOf(dx, dz);
}

/** The same for a battle that goes on, and the way there. */
export function placesOf({ terrain, game, fogOfWar, scene }: GameContext): { where: (at: Place) => string; lookAt: (at: Place) => (() => void) | undefined } {
  return {
    where: at => whereIs(at, { width: terrain.getMapWidth() * TILE_SIZE, depth: terrain.getMapHeight() * TILE_SIZE }, buildingQuery(game.getWorld())
      .filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0).map(eid => ({ x: Position.x[eid], z: Position.z[eid] }))),
    // Never to black ground
    lookAt: ({ x, z }) => {
      const { tx, tz } = worldToTile(x, z);
      return !fogOfWar.isEnabled() || fogOfWar.isTileExplored(tx, tz) ? () => scene.panTo(x, z) : undefined;
    },
  };
}
