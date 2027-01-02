/** What the engine in Rust knows of a map: how high it is, who can go where, and where infantry rock and sand are (`ground` in rust/src/world.rs). */
import { TerrainType, type TerrainRenderer } from '../rendering/TerrainRenderer';
import type { Engine } from './Engine';

/** Bits of `ground` */
const ROCK = 1, MEN = 2, VEHICLES = 4, HOVERERS = 8, SAND = 16;

/** A new map. Who can go where is settled with this: spice that is harvested later closes no way. */
export function layGround(engine: Engine, terrain: TerrainRenderer): void {
  const w = terrain.getMapWidth(), h = terrain.getMapHeight(), { ground } = engine.columns;
  for (let z = 0, i = 0; z < h; z++) {
    for (let x = 0; x < w; x++, i++) {
      ground[i] = (terrain.isPassable(x, z) ? MEN : 0) | (terrain.isPassableVehicle(x, z) ? VEHICLES : 0) | (terrain.isPassableVehicle(x, z, true) ? HOVERERS : 0);
    }
  }
  layHeights(engine, terrain);
}

/** The rest, which a saved battle takes from the map again */
export function layHeights(engine: Engine, terrain: TerrainRenderer): void {
  const { heights, map_width, map_height } = engine.columns, { float32Heights, baseTerrain } = terrain as unknown as Inside;
  [map_width[0], map_height[0]] = [terrain.getMapWidth(), terrain.getMapHeight()];
  if (float32Heights) heights.set(float32Heights);
  markSoil(engine, terrain, baseTerrain.keys());
}

interface Inside { float32Heights: Float32Array | null; baseTerrain: Uint8Array }

export function markSoil({ columns: { ground } }: Engine, terrain: TerrainRenderer, tiles: Iterable<number>): void {
  const w = terrain.getMapWidth();
  for (const tile of tiles) {
    const x = tile % w, z = Math.floor(tile / w);
    ground[tile] = ground[tile] & ~(ROCK | SAND) | (terrain.getTerrainType(x, z) === TerrainType.InfantryRock ? ROCK : 0) | (terrain.isSand(x, z) ? SAND : 0);
  }
}

/** Tiles where spice covers something else than sand: harvested, they are that again. */
export function coveredSoil(terrain: TerrainRenderer): number[] {
  const { baseTerrain } = terrain as unknown as Inside, w = terrain.getMapWidth();
  return [...baseTerrain.keys()].filter(tile => baseTerrain[tile] !== TerrainType.Sand && terrain.getTerrainType(tile % w, Math.floor(tile / w)) !== baseTerrain[tile]);
}
