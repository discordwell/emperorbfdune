import { deflateSync, inflateSync } from 'fflate';
import { MAP_SPICE_BIT, MAP_TERRAIN, TerrainType } from '../rendering/TerrainRenderer';
import { TILE_SIZE } from '../utils/MathUtils';
import type { MapData, MapMetadata, MapPoint } from './MapLoader';

/**
 * A map that a player has drawn in the editor (src/editor). Plain data: the browser keeps it, a file can hold it, and every
 * battle on it takes it along, so that a saved battle does not ask what has become of the map since.
 */
export interface DrawnMap {
  id: string;
  name: string;
  width: number;
  height: number;
  /** What the map files have for each tile, see MAP_TERRAIN and MAP_SPICE_BIT; packed */
  tiles: string;
  /** How far each tile is raised, 0 to 255; packed */
  relief: string;
  /** Where the players begin, in tiles */
  places: [x: number, z: number][];
}

/** Tiles on a side */
export const LEAST_SIDE = 48, MOST_SIDE = 256;
export const MOST_PLACES = 8;

const pack = (bytes: Uint8Array): string => {
  const packed = deflateSync(bytes);
  let letters = '';
  for (let at = 0; at < packed.length; at += 32768) letters += String.fromCharCode(...packed.subarray(at, at + 32768));
  return btoa(letters);
};
const unpack = (text: string): Uint8Array => inflateSync(Uint8Array.from(atob(text), letter => letter.charCodeAt(0)));

export type Sheet = Omit<DrawnMap, 'tiles' | 'relief'> & { tiles: Uint8Array; relief: Uint8Array };

export const packMap = ({ tiles, relief, ...rest }: Sheet): DrawnMap => ({ ...rest, tiles: pack(tiles), relief: pack(relief) });
export const unpackMap = ({ tiles, relief, ...rest }: DrawnMap): Sheet => ({ ...rest, tiles: unpack(tiles), relief: unpack(relief) });

/** As if it had come from a map file */
export const mapDataOf = ({ width, height, tiles, relief }: Sheet): MapData => ({ width, height, heightMap: relief, terrain: tiles, textureIndices: new Uint8Array(tiles.length) });
export const metadataOf = (map: Sheet): MapMetadata =>
  ({ spawnPoints: map.places.map(([x, z]) => ({ x, z })), scriptPoints: [], entrances: [], spiceFields: spiceFieldsOf(map), aiWaypoints: [] });

/** What the editor wrote before */
interface Version2 {
  version: 2; name: string; width: number; height: number;
  terrain: TerrainType[]; spice: number[]; heightmap: number[]; spawnPoints: { x: number; z: number }[];
}

/** A map out of a file or the browser's storage. Null when it is none. */
export function readDrawnMap(data: unknown, id: string): DrawnMap | null {
  try {
    const sheet = (data as Version2).version === 2 ? fromVersion2(data as Version2, id) : unpackMap({ ...data as DrawnMap, id });
    const { width, height, tiles, relief, places } = sheet, isSide = (side: number): boolean => Number.isInteger(side) && side >= LEAST_SIDE && side <= MOST_SIDE;
    if (!isSide(width) || !isSide(height) || tiles.length !== width * height || relief.length !== tiles.length) return null;
    return packMap({
      id, name: String(sheet.name || 'My map').slice(0, 40), width, height, tiles, relief,
      places: places.filter(([x, z]) => x >= 0 && z >= 0 && x < width && z < height).slice(0, MOST_PLACES).map(([x, z]) => [x, z]),
    });
  } catch {
    return null;
  }
}

function fromVersion2({ name, width, height, terrain, spice, heightmap, spawnPoints }: Version2, id: string): Sheet {
  return {
    id, name, width, height, relief: Uint8Array.from(heightmap),
    tiles: Uint8Array.from(terrain, (type, i) => spice[i] > 0 ? MAP_SPICE_BIT : type === TerrainType.ConcreteSlab ? ROCK : Math.max(SAND, tileOf(type))),
    places: spawnPoints.map(({ x, z }) => [Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)]),
  };
}

/** Six maps of the homeworlds have none. */
export const hasSpice = (tiles: Uint8Array): boolean => tiles.some(tile => tile & MAP_SPICE_BIT);

/** The first buildings find room where so many tiles of rock lie within so many tiles of the start: measured with every house on rocks of many shapes. */
const BASE_REACH = 14, BASE_ROOM = 530;
/** Two bases closer than this stand in each other's way. */
const PLACES_APART = 30;

type Plan = Pick<Sheet, 'width' | 'height' | 'places' | 'tiles'>;
const tileOf = (type: TerrainType): number => MAP_TERRAIN.indexOf(type);
export const ROCK = tileOf(TerrainType.Rock), SAND = tileOf(TerrainType.Sand), CLIFF = tileOf(TerrainType.Cliff);

export function hasRoomForBase({ width, height, tiles }: Omit<Plan, 'places'>, [x, z]: DrawnMap['places'][number]): boolean {
  let rock = 0;
  for (let tz = Math.max(0, z - BASE_REACH); tz <= Math.min(height - 1, z + BASE_REACH); tz++) {
    for (let tx = Math.max(0, x - BASE_REACH); tx <= Math.min(width - 1, x + BASE_REACH); tx++) if (tiles[tz * width + tx] === ROCK) rock++;
  }
  return rock >= BASE_ROOM;
}

/** What keeps a battle on it from beginning, in one line; or empty. */
export function whatMapNeeds(map: Plan): string {
  const { places } = map;
  if (places.length < 2) return places.length ? 'Needs a second starting place' : 'Needs two starting places';
  const cramped = places.findIndex(place => !hasRoomForBase(map, place));
  if (cramped >= 0) return `Place ${cramped + 1} needs more rock to build on`;
  for (let b = 1; b < places.length; b++) for (let a = 0; a < b; a++) {
    if (Math.hypot(places[a][0] - places[b][0], places[a][1] - places[b][1]) < PLACES_APART) return `Places ${a + 1} and ${b + 1} are too close`;
  }
  return '';
}

/** What one should know before a battle on it, in one line; or empty. */
export function whatMapLacks(map: Plan): string {
  const cutOff = map.places.slice(1).findIndex(place => !isLinked(map, map.places[0], place));
  if (cutOff >= 0) return `No way on the ground from 1 to ${cutOff + 2}`;
  return hasSpice(map.tiles) ? '' : 'No spice: you begin with more money';
}

/** Tanks do not cross these. */
const BARRED = new Set([CLIFF, tileOf(TerrainType.Dunes), tileOf(TerrainType.InfantryRock)]);

function isLinked({ width, tiles, ...map }: Plan, [fromX, fromZ]: number[], [toX, toZ]: number[]): boolean {
  return connected({ width, ...map }, fromZ * width + fromX, tile => !BARRED.has(tiles[tile])).includes(toZ * width + toX);
}

/** All tiles that hang together with this one */
function connected({ width, height }: Pick<Plan, 'width' | 'height'>, from: number, belongs: (tile: number) => boolean): number[] {
  const seen = new Uint8Array(width * height), found = [from];
  seen[from] = 1;
  for (let at = 0; at < found.length; at++) {
    const x = found[at] % width, z = Math.floor(found[at] / width);
    for (const [nx, nz] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) {
      const next = nz * width + nx;
      if (nx < 0 || nz < 0 || nx >= width || nz >= height || seen[next] || !belongs(next)) continue;
      seen[next] = 1;
      found.push(next);
    }
  }
  return found;
}

/** Smaller ones are crumbs. */
const FIELD = 20;

/** The middle of each field of spice: there mounds come up once it is harvested, as on the maps of the game. */
function spiceFieldsOf(map: Plan): MapPoint[] {
  const { width, tiles } = map, taken = new Uint8Array(tiles.length), fields: MapPoint[] = [];
  const isOpen = (tile: number): boolean => (tiles[tile] & MAP_SPICE_BIT) !== 0 && !taken[tile];
  for (let tile = 0; tile < tiles.length; tile++) if (isOpen(tile)) {
    const field = connected(map, tile, isOpen);
    for (const one of field) taken[one] = 1;
    if (field.length < FIELD) continue;
    const x = field.reduce((sum, one) => sum + one % width, 0) / field.length, z = field.reduce((sum, one) => sum + Math.floor(one / width), 0) / field.length;
    const far = (one: number): number => (one % width - x) ** 2 + (Math.floor(one / width) - z) ** 2, middle = field.reduce((best, one) => far(one) < far(best) ? one : best);
    fields.push({ x: middle % width, z: Math.floor(middle / width) });
  }
  return fields;
}
