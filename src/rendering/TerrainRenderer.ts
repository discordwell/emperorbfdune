import { Ground } from './Ground';
import type { Cover } from './drawnMesh';
import { cornersOf, OPEN, PLATEAU, shapeOf, WALL, type DrawnGround } from './drawnShape';
import { openFile } from '../import/files';
import { TILE_SIZE } from '../utils/MathUtils';
import type { SceneManager } from './SceneManager';
import { heightsOf, type MapData } from '../config/MapLoader';

// Terrain types matching EBFD
export enum TerrainType {
  Sand = 0,
  Rock = 1, // The only ground buildings stand on
  SpiceLow = 2,
  SpiceHigh = 3,
  Dunes = 4, // Dust bowl: only hovering vehicles cross it
  Cliff = 5,
  ConcreteSlab = 6,
  InfantryRock = 7, // Infantry only, with bonuses
  NBRock = 8, // Rock to drive on, not to build on
  Ramp = 9,
}

// Maximum terrain height from heightmap values (world units)
const MAX_ELEVATION = 3.0;

/** Tile types of the map files (rules.txt [TerrainTypes]): Sand, Rock, Cliff, NBRock, InfRock, DustBowl, MapEdge, Ramp */
export const MAP_TERRAIN: readonly TerrainType[] = [
  TerrainType.Sand, TerrainType.Rock, TerrainType.Cliff, TerrainType.NBRock,
  TerrainType.InfantryRock, TerrainType.Dunes, TerrainType.Cliff, TerrainType.Ramp,
];
/** Set in the map files where spice lies */
export const MAP_SPICE_BIT = 128;
/**
 * How much lies on each of these tiles (1 = SpiceValue = 200 credits). The map files say only where. A base has 40-150 such
 * tiles about 30 tiles from its start point: at 240 credits each they feed three harvesters for 10 to 15 minutes.
 */
const MAP_SPICE_DENSITY = 1.2;

/** How a drawn map stands and looks where it is not sand: see drawnShape.ts and drawnMesh.ts */
const STANDS: Partial<Record<TerrainType, number>> = { [TerrainType.Rock]: PLATEAU, [TerrainType.NBRock]: PLATEAU, [TerrainType.Cliff]: WALL };
const SAND: Cover = [0, 0, 0, 0];
const COVERS: Partial<Record<TerrainType, Cover>> = {
  [TerrainType.Rock]: [1, 0, 0, 0], [TerrainType.NBRock]: [1, 0, 0.5, 0], [TerrainType.Cliff]: [0, 1, 0, 0],
  [TerrainType.InfantryRock]: [0, 0, 1, 0], [TerrainType.Dunes]: [0, 0, 0, 1], [TerrainType.Ramp]: [0.5, 0, 0, 0],
};

export class TerrainRenderer {
  /** All else is the map, which every battle loads anew. */
  static readonly state = ['terrainData', 'spiceAmount'];

  private terrainData: Uint8Array; // TerrainType per tile (visual only)
  private baseTerrain: Uint8Array; // Original terrain before spice overlay
  private spiceAmount: Float32Array; // Spice density 0-1 per tile
  private spiceVisualsDirty = false;
  /** Told of every change of a tile's spice, with what it gained */
  onSpiceChange: ((tx: number, tz: number, gain: number) => void) | null = null;
  private readonly ground: Ground;

  // Variable map dimensions
  private mapWidth = 128;
  private mapHeight = 128;

  // Heightmap data from real maps (null for proc-gen)
  private heightData: Uint8Array | null = null;

  private float32Heights: Float32Array | null = null;
  private heightGridW = 0;
  private heightGridH = 0;

  constructor(sceneManager: SceneManager) {
    this.ground = new Ground(sceneManager.scene);
    sceneManager.onFrame((_alpha, seconds) => {
      this.ground.setTime(performance.now() / 1000);
      if (seconds > 0) this.ground.prepare(sceneManager.renderer, seconds);
    });
    this.terrainData = new Uint8Array(this.mapWidth * this.mapHeight);
    this.baseTerrain = new Uint8Array(this.mapWidth * this.mapHeight);
    this.spiceAmount = new Float32Array(this.mapWidth * this.mapHeight);
  }

  getMapWidth(): number { return this.mapWidth; }
  getMapHeight(): number { return this.mapHeight; }

  getTerrainType(tx: number, tz: number): TerrainType {
    if (tx < 0 || tx >= this.mapWidth || tz < 0 || tz >= this.mapHeight) return TerrainType.Cliff;
    return this.terrainData[tz * this.mapWidth + tx];
  }

  setTerrainType(tx: number, tz: number, type: TerrainType): void {
    if (tx < 0 || tx >= this.mapWidth || tz < 0 || tz >= this.mapHeight) return;
    this.terrainData[tz * this.mapWidth + tx] = type;
  }

  /** Get interpolated terrain height at world coordinates */
  getHeightAt(worldX: number, worldZ: number): number {
    // Convert world coords to fractional tile coords
    const fx = worldX / TILE_SIZE;
    const fz = worldZ / TILE_SIZE;
    const tx = Math.floor(fx);
    const tz = Math.floor(fz);

    // Use float32 heights from XBF terrain if available (most accurate)
    if (this.float32Heights) {
      const gw = this.heightGridW;
      const gh = this.heightGridH;
      const tx0 = tx < 0 ? 0 : tx >= gw ? gw - 1 : tx;
      const tz0 = tz < 0 ? 0 : tz >= gh ? gh - 1 : tz;
      const tx1 = Math.min(tx0 + 1, gw); // grid is (W+1) wide
      const tz1 = Math.min(tz0 + 1, gh); // grid is (H+1) tall
      const fracX = Math.max(0, Math.min(1, fx - tx));
      const fracZ = Math.max(0, Math.min(1, fz - tz));

      const stride = gw + 1; // (W+1) values per row
      const h00 = this.float32Heights[tz0 * stride + tx0];
      const h10 = this.float32Heights[tz0 * stride + tx1];
      const h01 = this.float32Heights[tz1 * stride + tx0];
      const h11 = this.float32Heights[tz1 * stride + tx1];

      const top = h00 + (h10 - h00) * fracX;
      const bot = h01 + (h11 - h01) * fracX;
      return top + (bot - top) * fracZ;
    }

    if (!this.heightData) {
      return 0;
    }

    // Bilinear interpolation of uint8 heightmap
    const w = this.mapWidth;
    const h = this.mapHeight;
    const tx0 = tx < 0 ? 0 : tx >= w ? w - 1 : tx;
    const tz0 = tz < 0 ? 0 : tz >= h ? h - 1 : tz;
    const tx1 = tx + 1 >= w ? w - 1 : tx + 1 < 0 ? 0 : tx + 1;
    const tz1 = tz + 1 >= h ? h - 1 : tz + 1 < 0 ? 0 : tz + 1;
    const fracX = fx - tx;
    const fracZ = fz - tz;

    const scale = MAX_ELEVATION / 255.0;
    const h00 = this.heightData[tz0 * w + tx0] * scale;
    const h10 = this.heightData[tz0 * w + tx1] * scale;
    const h01 = this.heightData[tz1 * w + tx0] * scale;
    const h11 = this.heightData[tz1 * w + tx1] * scale;

    const top = h00 + (h10 - h00) * fracX;
    const bot = h01 + (h11 - h01) * fracX;
    return top + (bot - top) * fracZ;
  }

  getSpice(tx: number, tz: number): number {
    if (tx < 0 || tx >= this.mapWidth || tz < 0 || tz >= this.mapHeight) return 0;
    return this.spiceAmount[tz * this.mapWidth + tx];
  }

  setSpice(tx: number, tz: number, amount: number): void {
    if (tx < 0 || tx >= this.mapWidth || tz < 0 || tz >= this.mapHeight) return;
    const idx = tz * this.mapWidth + tx, before = this.spiceAmount[idx];
    this.spiceAmount[idx] = Math.max(0, amount);
    if (this.spiceAmount[idx] === before) return;
    this.onSpiceChange?.(tx, tz, this.spiceAmount[idx] - before);
    if (amount > 0.6) {
      this.terrainData[idx] = TerrainType.SpiceHigh;
    } else if (amount > 0) {
      this.terrainData[idx] = TerrainType.SpiceLow;
    } else {
      // Spice depleted - revert to original terrain
      this.terrainData[idx] = this.baseTerrain[idx] || TerrainType.Sand;
    }
    this.spiceVisualsDirty = true;
  }

  /** Check and flush pending spice visual updates (call from game loop) */
  flushSpiceVisuals(): void {
    if (this.spiceVisualsDirty) {
      this.updateSpiceVisuals();
      this.spiceVisualsDirty = false;
    }
  }

  /** Sand, dust or spice: where worms move, storms blow and spice grows */
  isSand(tx: number, tz: number): boolean {
    const type = this.getTerrainType(tx, tz);
    return type === TerrainType.Sand || type === TerrainType.Dunes
      || type === TerrainType.SpiceLow || type === TerrainType.SpiceHigh;
  }

  isPassable(tx: number, tz: number): boolean {
    const type = this.getTerrainType(tx, tz);
    return type !== TerrainType.Cliff && type !== TerrainType.Dunes;
  }

  isPassableVehicle(tx: number, tz: number, hovers = false): boolean {
    const type = this.getTerrainType(tx, tz);
    if (type === TerrainType.Dunes) return hovers;
    return type !== TerrainType.Cliff && type !== TerrainType.InfantryRock;
  }

  /** Load terrain from real map data (replaces proc-gen) */
  async loadFromMapData(data: MapData): Promise<void> {
    this.mapWidth = data.width;
    this.mapHeight = data.height;

    const tileCount = this.mapWidth * this.mapHeight;
    this.terrainData = new Uint8Array(tileCount);
    this.baseTerrain = new Uint8Array(tileCount);
    this.spiceAmount = new Float32Array(tileCount);
    this.heightData = new Uint8Array(tileCount);

    // Copy height data
    this.heightData.set(data.heightMap);

    for (let i = 0; i < tileCount; i++) {
      const tile = data.terrain[i];
      this.baseTerrain[i] = MAP_TERRAIN[tile & ~MAP_SPICE_BIT] ?? TerrainType.Sand;
      if (tile & MAP_SPICE_BIT) {
        this.terrainData[i] = TerrainType.SpiceHigh;
        this.spiceAmount[i] = MAP_SPICE_DENSITY;
      } else {
        this.terrainData[i] = this.baseTerrain[i];
      }
    }

    this.float32Heights = null;
  }

  /** Draws the spice as it lies now. */
  updateSpiceVisuals(): void { this.ground.setSpice(this.spiceAmount, this.mapWidth, this.mapHeight); }

  /** Draws the ground of a map that a player has made, with its spice. */
  layGround(): Promise<void> {
    this.updateSpiceVisuals();
    const { mapWidth: width, mapHeight: height, baseTerrain } = this;
    const ground: DrawnGround = { width, height, kinds: baseTerrain.map(type => STANDS[type as TerrainType] ?? OPEN), relief: this.heightData! }, shape = shapeOf(ground);
    this.float32Heights = cornersOf(shape, width, height);
    this.heightGridW = width;
    this.heightGridH = height;
    return this.ground.lay(ground, shape, tile => COVERS[baseTerrain[tile] as TerrainType] ?? SAND);
  }

  /** The original ground of a map, with exact heights. */
  async loadTerrainMesh(mapId: string): Promise<void> {
    await Promise.all([this.ground.load(mapId, this.mapWidth, this.mapHeight), this.loadHeights(mapId)]);
    this.updateSpiceVisuals();
  }

  private async loadHeights(mapId: string): Promise<void> {
    const file = await openFile(heightsOf(mapId));
    if (!file) throw new Error(`No heights for map ${mapId}`);
    const view = new DataView(file.buffer);
    this.heightGridW = view.getUint16(0, true);
    this.heightGridH = view.getUint16(2, true);
    this.float32Heights = new Float32Array(file.buffer, 8, (this.heightGridW + 1) * (this.heightGridH + 1));
  }

  /** After the browser has lost the graphics card and got it back. */
  refill(): Promise<void> { return this.ground.refill(); }

  dispose(): void {
    this.ground.dispose();
    this.float32Heights = null;
  }
}
