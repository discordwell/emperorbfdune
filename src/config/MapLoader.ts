/**
 * MapLoader — loads original Emperor: BFD map data from pre-converted .bin files.
 *
 * Binary format (.bin):
 *   Header (12 bytes):
 *     uint16 LE: width (tiles)
 *     uint16 LE: height (tiles)
 *     8 bytes unused
 *   Body (3 × W×H bytes):
 *     [W*H bytes] heightMap  — elevation 0-255
 *     [W*H bytes] terrain    — tile type 0-7 (rules.txt [TerrainTypes]), +128 where spice lies
 *     [W*H bytes] textureIdx — texture palette index 0-255
 */

import { fetchAhead } from '../import/files';

export interface MapData {
  width: number;
  height: number;
  heightMap: Uint8Array;       // W*H elevation values
  terrain: Uint8Array;         // W*H tile types, see MAP_TERRAIN and MAP_SPICE_BIT
  textureIndices: Uint8Array;  // W*H texture palette refs
}

export interface MapPoint { x: number; z: number; }
export interface MapEntrance { marker: number; x: number; z: number; }
export interface MapMetadata {
  spawnPoints: MapPoint[];
  scriptPoints: (MapPoint | null)[];  // 0-23 indexed, ScriptN → index N-1
  entrances: MapEntrance[];
  spiceFields: MapPoint[];
  aiWaypoints: MapPoint[];
}

export interface MapLighting {
  sunDirection: [number, number, number]; // towards the sun, not normalised
  ambientColor: [number, number, number]; // RGB 0-255
  sunColor: [number, number, number];     // RGB 0-255
  groundColor: [number, number, number];  // RGB 0-255
  skyColor?: [number, number, number];    // RGB 0-255 (optional)
}

export interface MapManifestEntry {
  name: string;
  w: number;
  h: number;
  players: number;
  type: string;
  binSize: number;
  hasThumb: boolean;
  lighting?: MapLighting;
  // Optional metadata from test.xbf FXData (tile coordinates)
  spawnPoints?: number[][];      // [[x, z], ...]
  scriptPoints?: (number[] | null)[];  // indexed 0-23
  entrances?: number[][];        // [[marker, x, z], ...]
  spiceFields?: number[][];      // [[x, z], ...]
  aiWaypoints?: number[][];      // [[x, z], ...]
}

export type MapManifest = Record<string, MapManifestEntry>;

/** Parse compact manifest arrays into typed MapMetadata objects */
export function getMapMetadata(entry: MapManifestEntry): MapMetadata {
  const spawnPoints: MapPoint[] = (entry.spawnPoints ?? []).map(
    ([x, z]) => ({ x, z })
  );

  const scriptPoints: (MapPoint | null)[] = (entry.scriptPoints ?? []).map(
    pt => pt ? { x: pt[0], z: pt[1] } : null
  );
  // Pad to 24 slots
  while (scriptPoints.length < 24) scriptPoints.push(null);

  const entrances: MapEntrance[] = (entry.entrances ?? []).map(
    ([marker, x, z]) => ({ marker, x, z })
  );

  const spiceFields: MapPoint[] = (entry.spiceFields ?? []).map(
    ([x, z]) => ({ x, z })
  );

  const aiWaypoints: MapPoint[] = (entry.aiWaypoints ?? []).map(
    ([x, z]) => ({ x, z })
  );

  return { spawnPoints, scriptPoints, entrances, spiceFields, aiWaypoints };
}

const HEADER_SIZE = 12; // 2 + 2 + 4 + 4 bytes

/** Also while they are still on their way */
let manifest: Promise<MapManifest> | null = null;
let lastMap: { id: string; data: Promise<MapData | null> } | null = null;

export function loadMapManifest(): Promise<MapManifest> {
  return manifest ??= readManifest();
}

async function readManifest(): Promise<MapManifest> {
  try {
    const response = await fetch('/assets/maps/manifest.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const maps = await response.json() as MapManifest;
    console.log(`Map manifest loaded: ${Object.keys(maps).length} maps`);
    return maps;
  } catch (e) {
    console.warn('Failed to load map manifest:', e);
    manifest = null;
    return {};
  }
}

/** The exact heights of a map, beside what loadMap reads */
export const heightsOf = (mapId: string): string => `/assets/maps/terrain/${mapId}.terrain.heights`;

/** What the rules need of this map begins to come. */
export function expectMap(mapId: string): void {
  void loadMapManifest();
  void loadMap(mapId);
  void fetchAhead([heightsOf(mapId)]);
}

export function loadMap(mapId: string): Promise<MapData | null> {
  if (lastMap?.id !== mapId) {
    const data = readMap(mapId), now = lastMap = { id: mapId, data };
    void data.then(read => { if (!read && lastMap === now) lastMap = null; });
  }
  return lastMap!.data;
}

async function readMap(mapId: string): Promise<MapData | null> {
  try {
    const response = await fetch(`/assets/maps/${mapId}.bin`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();

    if (buffer.byteLength < HEADER_SIZE) {
      throw new Error(`Map file too small: ${buffer.byteLength} bytes`);
    }

    const view = new DataView(buffer);
    const width = view.getUint16(0, true);
    const height = view.getUint16(2, true);

    const tileCount = width * height;
    const expectedSize = HEADER_SIZE + tileCount * 3;
    if (buffer.byteLength < expectedSize) {
      throw new Error(`Map file truncated: ${buffer.byteLength} < ${expectedSize}`);
    }

    const heightMap = new Uint8Array(buffer, HEADER_SIZE, tileCount);
    const terrain = new Uint8Array(buffer, HEADER_SIZE + tileCount, tileCount);
    const textureIndices = new Uint8Array(buffer, HEADER_SIZE + tileCount * 2, tileCount);

    const data: MapData = {
      width,
      height,
      heightMap,
      terrain,
      textureIndices,
    };

    console.log(`Map loaded: ${mapId} (${width}×${height})`);
    return data;
  } catch (e) {
    console.warn(`Failed to load map ${mapId}:`, e);
    return null;
  }
}

/** Get list of skirmish maps from manifest */
export function getSkirmishMaps(manifest: MapManifest): [string, MapManifestEntry][] {
  return Object.entries(manifest)
    .filter(([, entry]) => entry.type === 'skirmish')
    .sort((a, b) => {
      // Sort by player count, then name
      if (a[1].players !== b[1].players) return a[1].players - b[1].players;
      return a[1].name.localeCompare(b[1].name);
    });
}
