import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { Health, Owner, Position, buildingQuery } from '../core/ECS';
import { directionOf } from '../utils/Compass';
import { TILE_SIZE, worldToTile } from '../utils/MathUtils';

/** World units round our own buildings that count as the base. */
const AT_HOME = 24;

export interface Place { x: number; z: number }

/**
 * Where something is, in words: at the base, or which way from it, as the radar shows it before it is turned. Who has no
 * base is told which part of the map. Once it was always that, and a harvester south-east of a base in the north was "north-east".
 */
export function whereIs({ x, z }: Place, size: { width: number; depth: number }, base: readonly Place[]): string {
  if (base.some(at => Math.hypot(at.x - x, at.z - z) < AT_HOME)) return 'at your base';
  if (base.length > 0) return directionOf(x - base.reduce((sum, at) => sum + at.x, 0) / base.length, z - base.reduce((sum, at) => sum + at.z, 0) / base.length);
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
