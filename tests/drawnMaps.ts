import { packMap, type DrawnMap } from '../src/config/DrawnMap';
import { MAP_SPICE_BIT, MAP_TERRAIN, TerrainType } from '../src/rendering/TerrainRenderer';

const tile = (type: TerrainType): number => MAP_TERRAIN.indexOf(type);

/** As somebody draws his first map: a round rock for each of two players in opposite corners, spice between them and a cliff round it all. */
export function twoRocks(id: string, side = 72): DrawnMap {
  const tiles = new Uint8Array(side * side), corner = 18, far = side - corner;
  const isNear = (x: number, z: number, cx: number, cz: number, reach: number): boolean => Math.hypot(x - cx, z - cz) < reach;
  for (let z = 0; z < side; z++) for (let x = 0; x < side; x++) {
    const isEdge = Math.min(x, z, side - 1 - x, side - 1 - z) < 2, isRock = isNear(x, z, corner, corner, 14) || isNear(x, z, far, far, 14);
    tiles[z * side + x] = isEdge ? tile(TerrainType.Cliff) : isRock ? tile(TerrainType.Rock) : isNear(x, z, side / 2, side / 2, 7) ? MAP_SPICE_BIT : tile(TerrainType.Sand);
  }
  return packMap({ id, name: 'Two rocks', width: side, height: side, tiles, relief: new Uint8Array(side * side), places: [[corner, corner], [far, far]] });
}
