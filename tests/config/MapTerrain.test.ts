import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MAP_SPICE_BIT, MAP_TERRAIN, TerrainType } from '../../src/rendering/TerrainRenderer';
import type { MapManifest } from '../../src/config/MapLoader';

const mapsDir = join(__dirname, '../../assets/maps');
const manifest: MapManifest = JSON.parse(readFileSync(join(mapsDir, 'manifest.json'), 'utf8'));

function loadTiles(id: string) {
  const file = readFileSync(join(mapsDir, `${id}.bin`));
  const w = file.readUInt16LE(0), h = file.readUInt16LE(2);
  const tiles = file.subarray(12 + w * h, 12 + 2 * w * h);
  return {
    type: (x: number, z: number) => MAP_TERRAIN[tiles[Math.floor(z) * w + Math.floor(x)] & ~MAP_SPICE_BIT],
    spice: (x: number, z: number) => (tiles[Math.floor(z) * w + Math.floor(x)] & MAP_SPICE_BIT) !== 0,
    count: (type: TerrainType) => tiles.reduce((n, t) => n + (MAP_TERRAIN[t & ~MAP_SPICE_BIT] === type ? 1 : 0), 0),
  };
}

// The terrain of every map was read from the wrong file once: cliffs, rock and spice were noise.
describe('terrain in the converted maps', () => {
  const skirmish = Object.entries(manifest).filter(([, m]) => m.type === 'skirmish');

  it.each(skirmish)('%s: bases start on rock with room to build', (id, map) => {
    const tiles = loadTiles(id);
    expect(tiles.count(TerrainType.Rock)).toBeGreaterThan(1500);
    for (const [x, z] of map.spawnPoints!) {
      let rock = 0;
      for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
        if (tiles.type(Math.max(0, x + dx), Math.max(0, z + dz)) === TerrainType.Rock) rock++;
      }
      expect(rock).toBeGreaterThan(24);
    }
  });

  it.each(skirmish.filter(([, m]) => m.spiceFields?.length))('%s: spice lies round its spice fields', (id, map) => {
    const tiles = loadTiles(id);
    const near = map.spiceFields!.filter(([x, z]) => {
      for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) if (tiles.spice(x + dx, z + dz)) return true;
      return false;
    });
    expect(near.length).toBeGreaterThanOrEqual(map.spiceFields!.length / 2);
  });
});
