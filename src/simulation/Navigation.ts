import type { TerrainRenderer } from '../rendering/TerrainRenderer';
import { DECK, type BuildingGrid } from './BuildingGrid';
import { TILE_SIZE } from '../utils/MathUtils';

/** Who drives where: `Terrain` in rules.txt. */
export const INFANTRY = 0;
export const VEHICLE = 1;
export const HOVERER = 2;
export type Mover = typeof INFANTRY | typeof VEHICLE | typeof HOVERER;
const MOVERS: readonly Mover[] = [INFANTRY, VEHICLE, HOVERER];

/**
 * What a tile is to a mover: from OPEN on, how far it is to the next wall. Gaps of one tile are walls to all but men,
 * or a vehicle that is pushed into one would stand where no way leads.
 */
export const WALL = 0;
export const OPEN = 1;
const WIDEST = OPEN + 3;

const NEVER = 65535;
const CHUNK = 8;
/** Separate pieces of ground within one chunk */
const PIECES = 16;
const NEIGHBOURS = 12;
const BUCKETS = 64;
const GRAIN_BITS = 5;
const GRAIN = 1 << GRAIN_BITS;
const MAX_FIELDS = 64;
const MAX_ROUTES = 128;
const MAX_ROADS = 32;
/** What a stretch of the group's road costs its members against any other: who stands aside or has another ground joins it, unless that is twice as far. */
const TOGETHER = 0.5;

/** The way that a whole group takes, whatever each of them drives on and wherever he stands. */
export interface Road {
  mover: Mover;
  goal: number;
  /** One tile in every chunk on the way */
  tiles: number[];
}

/** Ways from everywhere (that somebody asked for) to one goal, for one kind of mover. */
export interface Field {
  mover: Mover;
  goal: number;
  /** All who go by it keep to this road where they can. */
  road: Road | null;
  /** The connected ground that the ways lie in */
  land: number;
  /** Cost to the goal per tile, 10 for a tile straight on; NEVER where nobody asked yet */
  cost: Uint16Array;
  /** Pieces of ground from which somebody has asked already */
  asked: Uint8Array;
  /** Per chunk: 0 not asked for, 1 asked for, 2 worked out */
  band: Uint8Array;
  sources: number[];
  outdated: boolean;
  queued: boolean;
  lastUse: number;
  serial: number;
}

type Buildings = Pick<BuildingGrid, 'isSolid' | 'version'> & Partial<Pick<BuildingGrid, 'cellAt' | 'buildingAt'>>;

interface Route { mover: Mover; node: number; road: Road | null; dist: Float32Array; next: Int32Array; lastUse: number; }

/** Straight-line order of tiles by distance, for "the nearest place that ..." */
const RINGS: Int16Array = (() => {
  const all: [number, number][] = [];
  for (let z = -24; z <= 24; z++) for (let x = -24; x <= 24; x++) if (x * x + z * z <= 24 * 24) all.push([x, z]);
  all.sort((a, b) => a[0] * a[0] + a[1] * a[1] - b[0] * b[0] - b[1] * b[1] || a[1] - b[1] || a[0] - b[0]);
  return Int16Array.from(all.flat());
})();
const RING_FAR = Float32Array.from({ length: RINGS.length / 2 }, (_, k) => Math.sqrt(RINGS[2 * k] ** 2 + RINGS[2 * k + 1] ** 2));

/**
 * The ground as units see it: what is passable, how wide it is there, what is connected, and the ways to a goal.
 * Everything is counted in tiles and is the same in every run.
 */
export class Navigation {
  /** What `mapOut` and the questions after it work out again just the same */
  static readonly transient = [
    'cells', 'nodeOf', 'pieces', 'nodeX', 'nodeZ', 'links', 'linkCount', 'lands',
    'routes', 'clock', 'nearest', 'beside', 'stack', 'heapNode', 'heapKey', 'soFar', 'left',
  ];

  width = 0;
  height = 0;
  /** Grows whenever ground opens or closes. */
  version = 0;
  /** One map per mover: WALL, or OPEN and wider */
  cells: Uint8Array[] = [];
  private ground = new Uint8Array(0);
  private solid = new Uint8Array(0);
  protected seenBuildings = -1;

  private chunksX = 0;
  private chunksZ = 0;
  private nodeOf: Int32Array[] = [];
  private pieces: Uint8Array[] = [];
  private nodeX: Float32Array[] = [];
  private nodeZ: Float32Array[] = [];
  private links: Int32Array[] = [];
  private linkCount: Uint8Array[] = [];
  private lands: Int32Array[] = [];

  private nearest = new Map<number, number>();
  private beside = MOVERS.map(() => new Map<number, { body: Set<number>; goal: number; around: number[] }>());
  private routes: Route[] = [];
  private roads: Road[] = [];
  private fields: Field[] = [];
  private queue: Field[] = [];
  private job: Field | null = null;
  private jobCost: Uint16Array = new Uint16Array(0);
  private spareCost: Uint16Array = new Uint16Array(0);
  private serial = 0;
  private clock = 0;

  /** The rest of the chart of the whole map, while it is made a piece at a time */
  private left: Iterator<void> | null = null;

  private bucketHead = new Int32Array(BUCKETS).fill(-1);
  private entryTile = new Int32Array(4096);
  private entryCost = new Int32Array(4096);
  private entryNext = new Int32Array(4096);
  private entryFree = -1;
  private entryUsed = 0;
  private entriesWaiting = 0;
  private bucketAt = 0;

  private stack = new Int32Array(1024);
  /** Lengths of a search that ends early; Infinity everywhere between two of them */
  private soFar = new Float32Array(0);
  private heapNode = new Int32Array(1024);
  private heapKey = new Float32Array(1024);

  constructor(protected terrain: TerrainRenderer | null, protected buildings: Buildings | null = null) {}

  /** Without dust bowls on the map, hoverers go where all vehicles go. */
  hasDunes = false;

  setTerrain(terrain: TerrainRenderer): void {
    this.terrain = terrain;
    this.width = this.height = 0;
  }

  /** Take over new and lost buildings. Cheap when nothing changed. */
  refresh(): void {
    if (!this.terrain) return;
    const w = this.terrain.getMapWidth(), h = this.terrain.getMapHeight();
    if (w !== this.width || h !== this.height) this.reset(w, h);
    while (this.left) this.goOn();
    if (!this.buildings || this.buildings.version === this.seenBuildings) return;
    this.seenBuildings = this.buildings.version;
    let x0 = w, z0 = h, x1 = -1, z1 = -1;
    for (let z = 0, i = 0; z < h; z++) {
      for (let x = 0; x < w; x++, i++) {
        const solid = this.buildings.isSolid(x, z) ? 1 : 0;
        if (solid === this.solid[i]) continue;
        this.solid[i] = solid;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
    }
    if (x1 >= 0) this.rebuild(x0, z0, x1, z1);
  }

  /** The first look at a whole map takes a while. This does it a piece at a time, with a pause before each; whoever asks for a way meanwhile gets the rest of it done at once. */
  async refreshInPieces(pause: () => Promise<void>): Promise<void> {
    if (!this.terrain || this.width > 0) return;
    await pause();
    if (this.width === 0) this.reset(this.terrain.getMapWidth(), this.terrain.getMapHeight());
    while (this.left) { await pause(); this.goOn(); }
  }

  private goOn(): void { if (this.left?.next().done) this.left = null; }

  private reset(w: number, h: number): void {
    const n = w * h;
    this.width = w;
    this.height = h;
    this.chunksX = Math.ceil(w / CHUNK);
    this.chunksZ = Math.ceil(h / CHUNK);
    this.ground = new Uint8Array(n);
    this.solid = new Uint8Array(n);
    this.jobCost = new Uint16Array(n);
    this.spareCost = new Uint16Array(n);
    this.fields = [];
    this.queue = [];
    this.routes = [];
    this.roads = [];
    this.job = null;
    this.clearBuckets();
    for (let z = 0, i = 0; z < h; z++) {
      for (let x = 0; x < w; x++, i++) {
        this.ground[i] = (this.terrain!.isPassable(x, z) ? 1 << INFANTRY : 0)
          | (this.terrain!.isPassableVehicle(x, z) ? 1 << VEHICLE : 0)
          | (this.terrain!.isPassableVehicle(x, z, true) ? 1 << HOVERER : 0);
        this.solid[i] = this.buildings?.isSolid(x, z) ? 1 : 0;
      }
    }
    this.seenBuildings = this.buildings?.version ?? -1;
    this.emptyMaps();
    this.hasDunes = this.ground.some(bits => (bits & 1 << HOVERER) !== 0 && (bits & 1 << VEHICLE) === 0);
    this.version++;
    this.routes.length = 0;
    this.nearest.clear();
    for (const known of this.beside) known.clear();
    this.left = this.charting(0, 0, this.chunksX - 1, this.chunksZ - 1);
  }

  private emptyMaps(): void {
    const n = this.width * this.height, nodes = this.chunksX * this.chunksZ * PIECES;
    this.cells = MOVERS.map(() => new Uint8Array(n));
    this.nodeOf = MOVERS.map(() => new Int32Array(n).fill(-1));
    this.pieces = MOVERS.map(() => new Uint8Array(this.chunksX * this.chunksZ));
    this.nodeX = MOVERS.map(() => new Float32Array(nodes));
    this.nodeZ = MOVERS.map(() => new Float32Array(nodes));
    this.links = MOVERS.map(() => new Int32Array(nodes * NEIGHBOURS));
    this.linkCount = MOVERS.map(() => new Uint8Array(nodes));
    this.lands = MOVERS.map(() => new Int32Array(nodes).fill(-1));
  }

  /** After loading: everything that follows from the ground and its buildings. What was known belongs to the battle that stood here before. */
  mapOut(): void {
    if (this.width === 0) return;
    this.left = null;
    this.routes.length = 0;
    this.nearest.clear();
    for (const known of this.beside) known.clear();
    this.emptyMaps();
    this.chart(0, 0, this.chunksX - 1, this.chunksZ - 1);
  }

  /** Work out again what depends on the tiles of a rectangle. */
  private rebuild(x0: number, z0: number, x1: number, z1: number): void {
    const reach = WIDEST;
    const cx0 = Math.max(0, Math.floor((x0 - reach) / CHUNK)), cx1 = Math.min(this.chunksX - 1, Math.floor((x1 + reach) / CHUNK));
    const cz0 = Math.max(0, Math.floor((z0 - reach) / CHUNK)), cz1 = Math.min(this.chunksZ - 1, Math.floor((z1 + reach) / CHUNK));
    this.version++;
    this.routes.length = 0;
    this.nearest.clear();
    for (const known of this.beside) known.clear();
    this.chart(cx0, cz0, cx1, cz1);
    for (const field of this.fields) {
      let touched = this.cells[field.mover][field.goal] < OPEN || field.sources[0] !== field.goal;
      for (let cz = cz0; cz <= cz1 && !touched; cz++) {
        for (let cx = cx0; cx <= cx1; cx++) if (field.band[cz * this.chunksX + cx]) { touched = true; break; }
      }
      const land = this.landOfSources(field);
      if (land < 0) { field.goal = -1; field.serial = 0; continue; }
      field.land = land;
      if (touched) {
        field.outdated = true;
        this.enqueue(field);
      }
    }
    this.fields = this.fields.filter(field => field.goal >= 0);
    this.queue = this.queue.filter(field => field.goal >= 0);
    if (this.job && this.job.goal < 0) { this.job = null; this.clearBuckets(); }
  }

  /** For a rectangle of chunks: how wide the ground is, its pieces, and what is connected. */
  private chart(cx0: number, cz0: number, cx1: number, cz1: number): void {
    for (const _ of this.charting(cx0, cz0, cx1, cz1));
  }

  /** The same in pieces */
  private *charting(cx0: number, cz0: number, cx1: number, cz1: number): Generator<void> {
    for (const mover of MOVERS) {
      this.measure(mover, cx0 * CHUNK, cz0 * CHUNK, Math.min(this.width, (cx1 + 1) * CHUNK), Math.min(this.height, (cz1 + 1) * CHUNK));
      yield;
      for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) this.splitChunk(mover, cx, cz);
      yield;
      for (let cz = Math.max(0, cz0 - 1); cz <= Math.min(this.chunksZ - 1, cz1 + 1); cz++) {
        for (let cx = Math.max(0, cx0 - 1); cx <= Math.min(this.chunksX - 1, cx1 + 1); cx++) this.linkChunk(mover, cx, cz);
      }
      yield;
      this.nameLands(mover);
      yield;
    }
  }

  /** How wide is the ground? Chebyshev distance to the next wall, counted up to WIDEST. */
  private measure(mover: Mover, x0: number, z0: number, x1: number, z1: number): void {
    const { width: w, height: h, ground, solid } = this, cells = this.cells[mover], bit = 1 << mover;
    const margin = WIDEST;
    const ax = Math.max(0, x0 - margin), az = Math.max(0, z0 - margin), bx = Math.min(w, x1 + margin), bz = Math.min(h, z1 + margin);
    const mw = bx - ax, mh = bz - az;
    if (this.stack.length < mw * mh) this.stack = new Int32Array(mw * mh);
    const d = this.stack, cap = WIDEST;
    const free = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h && (ground[z * w + x] & bit) !== 0 && solid[z * w + x] === 0;
    const at = (x: number, z: number) => x < 0 || z < 0 || x >= w || z >= h ? 0
      : x < ax || z < az || x >= bx || z >= bz ? cap : d[(z - az) * mw + x - ax];
    for (let z = az; z < bz; z++) {
      for (let x = ax; x < bx; x++) {
        d[(z - az) * mw + x - ax] = free(x, z)
          ? Math.min(cap, 1 + Math.min(at(x - 1, z), at(x - 1, z - 1), at(x, z - 1), at(x + 1, z - 1))) : 0;
      }
    }
    for (let z = bz - 1; z >= az; z--) {
      for (let x = bx - 1; x >= ax; x--) {
        const i = (z - az) * mw + x - ax;
        if (d[i] > 0) d[i] = Math.min(d[i], 1 + Math.min(at(x + 1, z), at(x + 1, z + 1), at(x, z + 1), at(x - 1, z + 1)));
      }
    }
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const wide = d[(z - az) * mw + x - ax];
        let cell = wide;
        if (wide === OPEN && mover !== INFANTRY) {
          const l = free(x - 1, z), r = free(x + 1, z), u = free(x, z - 1), b = free(x, z + 1);
          const roomy = (l && u && free(x - 1, z - 1)) || (r && u && free(x + 1, z - 1))
            || (l && b && free(x - 1, z + 1)) || (r && b && free(x + 1, z + 1));
          if (!roomy) cell = WALL;
        }
        cells[z * w + x] = cell;
      }
    }
  }

  private splitChunk(mover: Mover, cx: number, cz: number): void {
    const { width: w } = this, cells = this.cells[mover], nodeOf = this.nodeOf[mover], chunk = cz * this.chunksX + cx;
    const x0 = cx * CHUNK, z0 = cz * CHUNK, x1 = Math.min(w, x0 + CHUNK), z1 = Math.min(this.height, z0 + CHUNK);
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) nodeOf[z * w + x] = -1;
    let count = 0;
    for (let z = z0; z < z1 && count < PIECES; z++) {
      for (let x = x0; x < x1 && count < PIECES; x++) {
        const start = z * w + x;
        if (cells[start] < OPEN || nodeOf[start] >= 0) continue;
        const node = chunk * PIECES + count++;
        let top = 0, sumX = 0, sumZ = 0, tiles = 0;
        this.stack[top++] = start;
        nodeOf[start] = node;
        while (top > 0) {
          const i = this.stack[--top], ix = i % w, iz = (i - ix) / w;
          sumX += ix; sumZ += iz; tiles++;
          if (ix > x0 && cells[i - 1] >= OPEN && nodeOf[i - 1] < 0) { nodeOf[i - 1] = node; this.stack[top++] = i - 1; }
          if (ix < x1 - 1 && cells[i + 1] >= OPEN && nodeOf[i + 1] < 0) { nodeOf[i + 1] = node; this.stack[top++] = i + 1; }
          if (iz > z0 && cells[i - w] >= OPEN && nodeOf[i - w] < 0) { nodeOf[i - w] = node; this.stack[top++] = i - w; }
          if (iz < z1 - 1 && cells[i + w] >= OPEN && nodeOf[i + w] < 0) { nodeOf[i + w] = node; this.stack[top++] = i + w; }
        }
        this.nodeX[mover][node] = (sumX / tiles + 0.5) * TILE_SIZE;
        this.nodeZ[mover][node] = (sumZ / tiles + 0.5) * TILE_SIZE;
      }
    }
    this.pieces[mover][chunk] = count;
  }

  private linkChunk(mover: Mover, cx: number, cz: number): void {
    const { width: w, height: h } = this, nodeOf = this.nodeOf[mover], chunk = cz * this.chunksX + cx;
    const links = this.links[mover], linkCount = this.linkCount[mover];
    for (let k = 0; k < PIECES; k++) linkCount[chunk * PIECES + k] = 0;
    const link = (a: number, b: number) => {
      if (a < 0 || b < 0) return;
      const n = linkCount[a];
      for (let k = 0; k < n; k++) if (links[a * NEIGHBOURS + k] === b) return;
      if (n < NEIGHBOURS) { links[a * NEIGHBOURS + n] = b; linkCount[a] = n + 1; }
    };
    const x0 = cx * CHUNK, z0 = cz * CHUNK, x1 = Math.min(w, x0 + CHUNK), z1 = Math.min(h, z0 + CHUNK);
    for (let z = z0; z < z1; z++) {
      if (x0 > 0) link(nodeOf[z * w + x0], nodeOf[z * w + x0 - 1]);
      if (x1 < w) link(nodeOf[z * w + x1 - 1], nodeOf[z * w + x1]);
    }
    for (let x = x0; x < x1; x++) {
      if (z0 > 0) link(nodeOf[z0 * w + x], nodeOf[(z0 - 1) * w + x]);
      if (z1 < h) link(nodeOf[(z1 - 1) * w + x], nodeOf[z1 * w + x]);
    }
  }

  private nameLands(mover: Mover): void {
    const lands = this.lands[mover], links = this.links[mover], linkCount = this.linkCount[mover], pieces = this.pieces[mover];
    lands.fill(-1);
    if (this.stack.length < lands.length) this.stack = new Int32Array(lands.length);
    for (let chunk = 0; chunk < pieces.length; chunk++) {
      for (let k = 0; k < pieces[chunk]; k++) {
        const start = chunk * PIECES + k;
        if (lands[start] >= 0) continue;
        let top = 0;
        this.stack[top++] = start;
        lands[start] = start;
        while (top > 0) {
          const node = this.stack[--top];
          for (let l = 0; l < linkCount[node]; l++) {
            const other = links[node * NEIGHBOURS + l];
            if (lands[other] < 0) { lands[other] = start; this.stack[top++] = other; }
          }
        }
      }
    }
  }

  // --- Questions about places ---

  tileAt(x: number, z: number): number {
    const tx = Math.floor(x / TILE_SIZE), tz = Math.floor(z / TILE_SIZE);
    return tx < 0 || tz < 0 || tx >= this.width || tz >= this.height ? -1 : tz * this.width + tx;
  }

  cellAt(mover: Mover, x: number, z: number): number {
    const tile = this.tileAt(x, z);
    return tile < 0 ? WALL : this.cells[mover][tile];
  }

  /** A deck or pad of a building, where aircraft land */
  isDeck(x: number, z: number): boolean {
    return this.buildings?.cellAt?.(Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)) === DECK;
  }

  /** The connected ground a tile belongs to, -1 for none */
  landOf(mover: Mover, tile: number): number {
    const node = tile < 0 ? -1 : this.nodeOf[mover][tile];
    return node < 0 ? -1 : this.lands[mover][node];
  }

  /** The open tile nearest to a place, on one land if given; -1 if there is none within reach. */
  nearestOpen(mover: Mover, x: number, z: number, land = -1, towardsX = x, towardsZ = z): number {
    const { width: w, height: h } = this, cells = this.cells[mover];
    const tx = Math.max(0, Math.min(w - 1, Math.floor(x / TILE_SIZE))), tz = Math.max(0, Math.min(h - 1, Math.floor(z / TILE_SIZE)));
    const good = (tile: number) => cells[tile] >= OPEN && (land < 0 || this.landOf(mover, tile) === land);
    if (good(tz * w + tx)) return tz * w + tx;
    const biased = towardsX !== x || towardsZ !== z, key = ((tz * w + tx) * 3 + mover) * 65536 + land;
    if (!biased) {
      const known = this.nearest.get(key);
      if (known !== undefined) return known;
    }
    // The way there counts a little too: rather on this side than behind it.
    const detour = (px: number, pz: number) => biased ? 0.35 * Math.sqrt((px + 0.5 - towardsX / TILE_SIZE) ** 2 + (pz + 0.5 - towardsZ / TILE_SIZE) ** 2) : 0;
    let best = -1, bestScore = Infinity, limit = Infinity;
    for (let k = 0; k < RING_FAR.length && RING_FAR[k] <= limit; k++) {
      const px = tx + RINGS[2 * k], pz = tz + RINGS[2 * k + 1];
      if (px < 0 || pz < 0 || px >= w || pz >= h || !good(pz * w + px)) continue;
      const score = RING_FAR[k] + detour(px, pz);
      if (score >= bestScore) continue;
      if (best < 0) limit = biased ? RING_FAR[k] * 1.5 + 2 : RING_FAR[k];
      best = pz * w + px;
      bestScore = score;
    }
    if (best < 0 && land >= 0) {
      for (let i = 0; i < cells.length; i++) {
        if (!good(i)) continue;
        const px = i % w, pz = (i - px) / w, score = Math.sqrt((px - tx) ** 2 + (pz - tz) ** 2) + detour(px, pz);
        if (score < bestScore) { bestScore = score; best = i; }
      }
    }
    if (!biased) this.nearest.set(key, best);
    return best;
  }

  /** The open tiles right beside the building that covers a tile, and one tile that stands for the whole building */
  private besideBuilding(mover: Mover, tile: number): { goal: number; around: number[] } {
    const { width: w, height: h, solid } = this, cells = this.cells[mover];
    const idAt = (i: number) => solid[i] ? this.buildings?.buildingAt?.(i % w, Math.floor(i / w)) ?? 0 : -1;
    const id = idAt(tile), known = this.beside[mover].get(id);
    if (known && known.body.has(tile)) return known;
    const body = new Set([tile]), around = new Set<number>();
    for (const i of body) {
      const x = i % w, z = (i - x) / w;
      for (let k = 0; k < 4; k++) {
        const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0), nz = z + (k === 2 ? 1 : k === 3 ? -1 : 0), j = nz * w + nx;
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
        if (cells[j] >= OPEN) around.add(j);
        else if (idAt(j) === id) body.add(j);
      }
    }
    // In an order that does not tell from which side somebody asked first: a person's pointer asks at one screen and not at the others
    const found = { body, goal: Math.min(...body), around: [...around].sort((a, b) => a - b) };
    this.beside[mover].set(id, found);
    return found;
  }

  /** Can a unit that stands at one place get to another, or right beside it when a building stands there? */
  canReach(mover: Mover, x0: number, z0: number, x1: number, z1: number): boolean {
    const from = this.nearestOpen(mover, x0, z0), land = this.landOf(mover, from), to = this.tileAt(x1, z1);
    if (land < 0 || to < 0) return false;
    if (this.cells[mover][to] >= OPEN) return this.landOf(mover, to) === land;
    if (this.solid[to]) return this.besideBuilding(mover, to).around.some(tile => this.landOf(mover, tile) === land);
    return false;
  }

  /** Length of the way in world units, about; Infinity when there is none, or none as short as `most`. */
  travelDistance(mover: Mover, x0: number, z0: number, x1: number, z1: number, most = Infinity): number {
    const straight = Math.hypot(x1 - x0, z1 - z0);
    const from = this.nearestOpen(mover, x0, z0);
    const land = this.landOf(mover, from);
    if (land < 0) return Infinity;
    let to = this.tileAt(x1, z1);
    if (to < 0) return Infinity;
    if (this.cells[mover][to] < OPEN) {
      const beside = this.solid[to] ? this.besideBuilding(mover, to).around : [];
      to = beside.length > 0 ? beside.find(tile => this.landOf(mover, tile) === land) ?? -1 : this.nearestOpen(mover, x1, z1);
    }
    if (this.landOf(mover, to) !== land) return Infinity;
    if (straight < 40 && this.clear(mover, x0, z0, this.xOf(to), this.zOf(to), OPEN)) return straight;
    const a = this.nodeOf[mover][from], b = this.nodeOf[mover][to];
    const known = most < Infinity ? this.knownRoute(mover, b, null) : this.routeTo(mover, b);
    const way = Math.max(straight, known ? known.dist[a] : this.shortWay(mover, b, a, most));
    return way > most ? Infinity : way;
  }

  xOf(tile: number): number { return (tile % this.width + 0.5) * TILE_SIZE; }
  zOf(tile: number): number { return (Math.floor(tile / this.width) + 0.5) * TILE_SIZE; }

  /** Is every tile on the straight line at least this wide? */
  clear(mover: Mover, x0: number, z0: number, x1: number, z1: number, cell: number): boolean {
    // In 32nds of a tile: whole numbers leave no garbage.
    const scale = GRAIN / TILE_SIZE, ax = Math.floor(x0 * scale), az = Math.floor(z0 * scale), bx = Math.floor(x1 * scale), bz = Math.floor(z1 * scale);
    const w = this.width, right = w * GRAIN, bottom = this.height * GRAIN;
    if (ax < 0 || az < 0 || bx < 0 || bz < 0 || ax >= right || bx >= right || az >= bottom || bz >= bottom) return false;
    const cells = this.cells[mover], sx = bx > ax ? 1 : -1, sz = bz > az ? w : -w;
    const dx = Math.abs(bx - ax), dz = Math.abs(bz - az), stepX = GRAIN * dz, stepZ = GRAIN * dx;
    const left = ax % GRAIN, above = az % GRAIN;
    let nextX = (sx > 0 ? GRAIN - left : left + 1) * dz, nextZ = (sz > 0 ? GRAIN - above : above + 1) * dx;
    let tile = (az >> GRAIN_BITS) * w + (ax >> GRAIN_BITS);
    let crossX = Math.abs((bx >> GRAIN_BITS) - (ax >> GRAIN_BITS)), crossZ = Math.abs((bz >> GRAIN_BITS) - (az >> GRAIN_BITS));
    while (cells[tile] >= cell) {
      if (crossX === 0 && crossZ === 0) return true;
      if (crossZ === 0 || (crossX > 0 && nextX < nextZ)) { tile += sx; nextX += stepX; crossX--; }
      else { tile += sz; nextZ += stepZ; crossZ--; }
    }
    return false;
  }

  /** The same for a body: no wall within `room` on either side */
  clearFor(mover: Mover, x0: number, z0: number, x1: number, z1: number, cell: number, room: number): boolean {
    if (!this.clear(mover, x0, z0, x1, z1, cell)) return false;
    const dx = x1 - x0, dz = z1 - z0, far = Math.sqrt(dx * dx + dz * dz) || 1, sx = -dz / far * room, sz = dx / far * room;
    // The first stretch does not count: who stands at a wall can still walk away from it.
    const ax = x0 + dx / far * Math.min(far, room), az = z0 + dz / far * Math.min(far, room);
    return this.clear(mover, ax + sx, az + sz, x1 + sx, z1 + sz, OPEN) && this.clear(mover, ax - sx, az - sz, x1 - sx, z1 - sz, OPEN);
  }

  // --- Rough ways from chunk to chunk ---

  /** For a group from its middle to a place. The next group that comes along the same way to the same place takes the same road. */
  roadTo(mover: Mover, fromX: number, fromZ: number, x: number, z: number): Road | null {
    const from = this.nearestOpen(mover, fromX, fromZ), land = this.landOf(mover, from), at = land < 0 ? null : this.goalOf(mover, x, z, land);
    if (!at) return null;
    const isNear = (a: number, b: number, tiles: number) => Math.abs(a % this.width - b % this.width) <= tiles && Math.abs(Math.floor(a / this.width) - Math.floor(b / this.width)) <= tiles;
    const known = this.roads.findIndex(road => road.mover === mover && isNear(road.goal, at.goal, 2) && road.tiles.some(tile => isNear(tile, from, CHUNK)));
    const [road] = known >= 0 ? this.roads.splice(known, 1) : [{ mover, goal: at.goal, tiles: [] as number[] }];
    if (known < 0) {
      const { next } = this.routeTo(mover, this.nodeOf[mover][at.sources[0]]);
      for (let node = this.nodeOf[mover][from]; node >= 0; node = next[node]) road.tiles.push(this.tileAt(this.nodeX[mover][node], this.nodeZ[mover][node]));
      if (this.roads.length === MAX_ROADS) this.roads.shift();
    }
    this.roads.push(road);
    return road;
  }

  private knownRoute(mover: Mover, goal: number, road: Road | null): Route | null {
    const route = this.routes.find(one => one.mover === mover && one.node === goal && one.road === road) ?? null;
    if (route) route.lastUse = ++this.clock;
    return route;
  }

  /**
   * The same as the way in `routeTo`, but the search ends at `from` or at `most`. Who asks whether an enemy is worth a detour
   * asks about another place each time: with all the ways of the map it was half of the time for finding ways.
   */
  private shortWay(mover: Mover, goal: number, from: number, most: number): number {
    const nodes = this.lands[mover].length, links = this.links[mover], linkCount = this.linkCount[mover], nodeX = this.nodeX[mover], nodeZ = this.nodeZ[mover];
    if (this.soFar.length < nodes) this.soFar = new Float32Array(nodes).fill(Infinity);
    const { soFar } = this, seen = [goal];
    soFar[goal] = 0;
    let size = this.heapPush(0, goal, 0), found = Infinity;
    while (size > 0) {
      const node = this.heapNode[0], key = this.heapKey[0];
      if (key > most) break;
      if (node === from) { found = soFar[node]; break; }
      size = this.heapPop(size);
      if (key > soFar[node]) continue;
      for (let l = 0; l < linkCount[node]; l++) {
        const other = links[node * NEIGHBOURS + l];
        const far = key + Math.sqrt((nodeX[node] - nodeX[other]) ** 2 + (nodeZ[node] - nodeZ[other]) ** 2);
        if (far >= soFar[other] - 1e-4) continue;
        if (soFar[other] === Infinity) seen.push(other);
        soFar[other] = far;
        size = this.heapPush(size, other, far);
      }
    }
    for (const node of seen) soFar[node] = Infinity;
    return found;
  }

  private routeTo(mover: Mover, goal: number, road: Road | null = null): Route {
    const known = this.knownRoute(mover, goal, road);
    if (known) return known;
    let route: Route;
    if (this.routes.length < MAX_ROUTES) {
      const nodes = this.lands[mover].length;
      route = { mover, node: goal, road, dist: new Float32Array(nodes), next: new Int32Array(nodes), lastUse: 0 };
      this.routes.push(route);
    } else {
      route = this.routes.reduce((a, b) => a.lastUse < b.lastUse ? a : b);
      route.mover = mover;
      route.node = goal;
      route.road = road;
    }
    route.lastUse = ++this.clock;
    const onRoad = new Set(road?.tiles.map(tile => this.nodeOf[mover][this.nearestOpen(mover, this.xOf(tile), this.zOf(tile))]));
    const { dist, next } = route, links = this.links[mover], linkCount = this.linkCount[mover];
    const nodeX = this.nodeX[mover], nodeZ = this.nodeZ[mover];
    dist.fill(Infinity);
    next.fill(-1);
    dist[goal] = 0;
    let size = this.heapPush(0, goal, 0);
    while (size > 0) {
      const node = this.heapNode[0], key = this.heapKey[0];
      size = this.heapPop(size);
      if (key > dist[node]) continue;
      for (let l = 0; l < linkCount[node]; l++) {
        const other = links[node * NEIGHBOURS + l];
        const far = key + Math.sqrt((nodeX[node] - nodeX[other]) ** 2 + (nodeZ[node] - nodeZ[other]) ** 2) * (onRoad.has(node) && onRoad.has(other) ? TOGETHER : 1);
        if (far >= dist[other] - 1e-4) continue;
        dist[other] = far;
        next[other] = node;
        size = this.heapPush(size, other, far);
      }
    }
    return route;
  }

  private heapPush(size: number, node: number, key: number): number {
    if (size >= this.heapNode.length) {
      const nodes = new Int32Array(size * 2), keys = new Float32Array(size * 2);
      nodes.set(this.heapNode);
      keys.set(this.heapKey);
      this.heapNode = nodes;
      this.heapKey = keys;
    }
    const { heapNode, heapKey } = this;
    let i = size;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (heapKey[up] <= key) break;
      heapNode[i] = heapNode[up];
      heapKey[i] = heapKey[up];
      i = up;
    }
    heapNode[i] = node;
    heapKey[i] = key;
    return size + 1;
  }

  private heapPop(size: number): number {
    const { heapNode, heapKey } = this;
    const last = size - 1, node = heapNode[last], key = heapKey[last];
    let i = 0;
    for (;;) {
      let down = 2 * i + 1;
      if (down >= last) break;
      if (down + 1 < last && heapKey[down + 1] < heapKey[down]) down++;
      if (heapKey[down] >= key) break;
      heapNode[i] = heapNode[down];
      heapKey[i] = heapKey[down];
      i = down;
    }
    heapNode[i] = node;
    heapKey[i] = key;
    return last;
  }

  // --- Exact ways, shared by all who go to the same place ---

  /**
   * The ways to a place for somebody who stands on `from`. Beside a building, all its sides are goals.
   * Who is still far away may follow others who go somewhere within `reach` and in sight of the place.
   */
  fieldTo(mover: Mover, x: number, z: number, from: number, now: number, reach = 0, road: Road | null = null): Field | null {
    const land = this.landOf(mover, from), at = land < 0 ? null : this.goalOf(mover, x, z, land);
    if (!at) return null;
    const { goal, sources } = at;
    let known: Field | null = null, closest = Math.max(1, reach / TILE_SIZE);
    for (const field of this.fields) {
      if (field.mover !== mover || field.land !== land || field.road !== road) continue;
      const fx = field.goal % this.width, off = Math.sqrt((fx - goal % this.width) ** 2 + ((field.goal - fx) / this.width - Math.floor(goal / this.width)) ** 2);
      if (off < closest && (off === 0 || this.clear(mover, this.xOf(field.goal), this.zOf(field.goal), this.xOf(goal), this.zOf(goal), OPEN))) { known = field; closest = off; }
    }
    if (known) { known.lastUse = now; return known; }
    const field = this.freeField(now);
    field.mover = mover;
    field.goal = goal;
    field.road = road;
    field.land = land;
    field.sources = sources;
    field.cost.fill(NEVER);
    field.band.fill(0);
    field.asked.fill(0);
    field.outdated = true;
    field.lastUse = now;
    field.serial = ++this.serial;
    return field;
  }

  /** The tiles where somebody on this land has arrived at a place, and one that stands for them. */
  private goalOf(mover: Mover, x: number, z: number, land: number): { goal: number; sources: number[] } | null {
    const tx = Math.max(0, Math.min(this.width - 1, Math.floor(x / TILE_SIZE)));
    const tz = Math.max(0, Math.min(this.height - 1, Math.floor(z / TILE_SIZE)));
    let goal = tz * this.width + tx, sources: number[] = [];
    if (this.landOf(mover, goal) !== land && this.solid[goal]) {
      const building = this.besideBuilding(mover, goal);
      sources = building.around.filter(tile => this.landOf(mover, tile) === land);
      if (sources.length > 0) goal = building.goal;
    }
    if (sources.length === 0) {
      goal = this.nearestOpen(mover, this.xOf(goal), this.zOf(goal), land);
      if (goal < 0) return null;
      sources = [goal];
    }
    return { goal, sources };
  }

  private freeField(now: number): Field {
    if (this.fields.length >= MAX_FIELDS) {
      let oldest: Field | null = null;
      for (const field of this.fields) {
        if (field !== this.job && !field.queued && (!oldest || field.lastUse < oldest.lastUse)) oldest = field;
      }
      if (oldest && oldest.lastUse < now) return oldest;
    }
    const field: Field = {
      mover: INFANTRY, goal: -1, road: null, land: -1, cost: new Uint16Array(this.width * this.height),
      asked: new Uint8Array(this.chunksX * this.chunksZ * PIECES), band: new Uint8Array(this.chunksX * this.chunksZ), sources: [], outdated: true, queued: false, lastUse: now, serial: 0,
    };
    this.fields.push(field);
    return field;
  }

  private landOfSources(field: Field): number {
    const cells = this.cells[field.mover];
    if (this.solid[field.goal] || field.sources[0] !== field.goal) {
      const beside = this.solid[field.goal] ? this.besideBuilding(field.mover, field.goal).around : [];
      if (beside.length > 0) field.sources = beside;
      else if (cells[field.goal] >= OPEN) field.sources = [field.goal];
      else return -1;
      const land = this.landOf(field.mover, field.sources[0]);
      field.sources = field.sources.filter(tile => this.landOf(field.mover, tile) === land);
      return land;
    }
    return cells[field.goal] >= OPEN ? this.landOf(field.mover, field.goal) : -1;
  }

  /** Does the field know the way from this tile? If not, it will be worked out within the next steps. */
  ask(field: Field, from: number): boolean {
    if (field.cost[from] !== NEVER) return true;
    const node = this.nodeOf[field.mover][from];
    if (node < 0 || this.lands[field.mover][node] !== field.land) return false;
    if (field.asked[node]) return false;
    field.asked[node] = 1;
    const { chunksX, chunksZ } = this, goal = this.nodeOf[field.mover][field.sources[0]];
    const route = this.routeTo(field.mover, goal, field.road);
    let asked = false;
    for (let at = node; at >= 0; at = route.next[at]) {
      const chunk = Math.floor(at / PIECES), cx = chunk % chunksX, cz = (chunk - cx) / chunksX;
      for (let z = Math.max(0, cz - 1); z <= Math.min(chunksZ - 1, cz + 1); z++) {
        for (let x = Math.max(0, cx - 1); x <= Math.min(chunksX - 1, cx + 1); x++) {
          if (field.band[z * chunksX + x] === 0) { field.band[z * chunksX + x] = 1; asked = true; }
        }
      }
    }
    for (const source of field.sources) {
      const chunk = Math.floor(this.nodeOf[field.mover][source] / PIECES);
      if (field.band[chunk] === 0) { field.band[chunk] = 1; asked = true; }
    }
    if (asked) this.enqueue(field);
    return false;
  }

  private enqueue(field: Field): void {
    if (field.queued) return;
    field.queued = true;
    this.queue.push(field);
  }

  /** Work on the ways that were asked for, at most so many tiles. */
  work(budget: number): void {
    while (budget > 0) {
      if (!this.job) {
        const next = this.queue.shift();
        if (!next) return;
        this.begin(next);
      }
      budget = this.spread(budget);
      if (this.entriesWaiting > 0) return;
      const done = this.job!;
      if (this.jobCost !== done.cost) {
        const old = done.cost;
        done.cost = this.jobCost;
        this.spareCost = old;
      }
      this.job = null;
    }
  }

  private begin(field: Field): void {
    const { width: w, height: h, chunksX, chunksZ } = this, { band } = field;
    this.job = field;
    field.queued = false;
    this.clearBuckets();
    if (field.outdated) {
      field.outdated = false;
      field.asked.fill(0);
      this.jobCost = this.spareCost;
      this.jobCost.fill(NEVER);
      for (let i = 0; i < band.length; i++) if (band[i]) band[i] = 2;
      for (const source of field.sources) this.offer(source, 0);
      return;
    }
    const cost = this.jobCost = field.cost;
    for (let cz = 0; cz < chunksZ; cz++) {
      for (let cx = 0; cx < chunksX; cx++) {
        if (band[cz * chunksX + cx] !== 1) continue;
        band[cz * chunksX + cx] = 2;
        const x0 = cx * CHUNK, z0 = cz * CHUNK, x1 = Math.min(w, x0 + CHUNK), z1 = Math.min(h, z0 + CHUNK);
        for (let z = Math.max(0, z0 - 1); z <= Math.min(h - 1, z1); z++) {
          for (let x = Math.max(0, x0 - 1); x <= Math.min(w - 1, x1); x++) {
            if (x >= x0 && x < x1 && z >= z0 && z < z1) continue;
            const i = z * w + x;
            if (cost[i] !== NEVER) this.offer(i, cost[i]);
          }
        }
      }
    }
  }

  private clearBuckets(): void {
    this.bucketHead.fill(-1);
    this.entryFree = -1;
    this.entryUsed = 0;
    this.entriesWaiting = 0;
    this.bucketAt = 0;
    this.offered.length = 0;
  }

  /** Starting tiles whose cost lies too far ahead for the buckets, cheapest last */
  private offered: { tile: number; cost: number }[] = [];

  private offer(tile: number, cost: number): void {
    this.jobCost[tile] = cost;
    this.offered.push({ tile, cost });
    this.entriesWaiting++;
  }

  private put(tile: number, cost: number): void {
    let entry = this.entryFree;
    if (entry >= 0) this.entryFree = this.entryNext[entry];
    else {
      entry = this.entryUsed++;
      if (entry >= this.entryTile.length) {
        const grow = (old: Int32Array) => { const bigger = new Int32Array(old.length * 2); bigger.set(old); return bigger; };
        this.entryTile = grow(this.entryTile);
        this.entryCost = grow(this.entryCost);
        this.entryNext = grow(this.entryNext);
      }
    }
    const bucket = cost % BUCKETS;
    this.entryTile[entry] = tile;
    this.entryCost[entry] = cost;
    this.entryNext[entry] = this.bucketHead[bucket];
    this.bucketHead[bucket] = entry;
    this.entriesWaiting++;
  }

  private spread(budget: number): number {
    const { width: w, height: h, chunksX, jobCost: cost, offered } = this, field = this.job!, band = field.band;
    const cells = this.cells[field.mover], prices = PRICES[field.mover];
    if (offered.length > 1) offered.sort((a, b) => b.cost - a.cost || b.tile - a.tile);
    while (this.entriesWaiting > 0 && budget > 0) {
      if (this.entriesWaiting === offered.length) this.bucketAt = offered[offered.length - 1].cost;
      while (offered.length > 0 && offered[offered.length - 1].cost <= this.bucketAt) {
        const start = offered.pop()!;
        this.entriesWaiting--;
        this.put(start.tile, start.cost);
      }
      const bucket = this.bucketAt % BUCKETS, entry = this.bucketHead[bucket];
      if (entry < 0) { this.bucketAt++; continue; }
      this.bucketHead[bucket] = this.entryNext[entry];
      this.entryNext[entry] = this.entryFree;
      this.entryFree = entry;
      this.entriesWaiting--;
      const i = this.entryTile[entry], c = this.entryCost[entry];
      if (cost[i] < c) continue;
      budget--;
      const x = i % w, z = (i - x) / w;
      const l = x > 0 && cells[i - 1] >= OPEN, r = x < w - 1 && cells[i + 1] >= OPEN;
      const u = z > 0 && cells[i - w] >= OPEN, d = z < h - 1 && cells[i + w] >= OPEN;
      for (let k = 0; k < 8; k++) {
        let j: number;
        switch (k) {
          case 0: if (!l) continue; j = i - 1; break;
          case 1: if (!r) continue; j = i + 1; break;
          case 2: if (!u) continue; j = i - w; break;
          case 3: if (!d) continue; j = i + w; break;
          case 4: if (!l || !u) continue; j = i - w - 1; break;
          case 5: if (!r || !u) continue; j = i - w + 1; break;
          case 6: if (!l || !d) continue; j = i + w - 1; break;
          default: if (!r || !d) continue; j = i + w + 1; break;
        }
        const cell = cells[j];
        if (cell < OPEN) continue;
        const far = c + (k < 4 ? prices[cell] : prices[cell + 8]);
        if (far >= cost[j] || far >= NEVER) continue;
        const jx = j % w, jz = (j - jx) / w;
        if (band[(jz >> 3) * chunksX + (jx >> 3)] !== 2) continue;
        cost[j] = far;
        this.put(j, far);
      }
    }
    return budget;
  }

  /** The next tile on the way, or the tile itself at the goal. */
  nextTile(field: Field, i: number): number {
    const { width: w, height: h } = this, cost = field.cost, cells = this.cells[field.mover];
    const here = cost[i], x = i % w, z = (i - x) / w;
    const l = x > 0 && cells[i - 1] >= OPEN, r = x < w - 1 && cells[i + 1] >= OPEN;
    const u = z > 0 && cells[i - w] >= OPEN, d = z < h - 1 && cells[i + w] >= OPEN;
    let best = i, bestCost = Infinity;
    const prices = PRICES[field.mover], straight = prices[cells[i]] || 10, across = prices[cells[i] + 8] || 14;
    if (l && cost[i - 1] < here && cost[i - 1] + straight < bestCost) { best = i - 1; bestCost = cost[best] + straight; }
    if (r && cost[i + 1] < here && cost[i + 1] + straight < bestCost) { best = i + 1; bestCost = cost[best] + straight; }
    if (u && cost[i - w] < here && cost[i - w] + straight < bestCost) { best = i - w; bestCost = cost[best] + straight; }
    if (d && cost[i + w] < here && cost[i + w] + straight < bestCost) { best = i + w; bestCost = cost[best] + straight; }
    if (l && u && cost[i - w - 1] < here && cost[i - w - 1] + across < bestCost) { best = i - w - 1; bestCost = cost[best] + across; }
    if (r && u && cost[i - w + 1] < here && cost[i - w + 1] + across < bestCost) { best = i - w + 1; bestCost = cost[best] + across; }
    if (l && d && cost[i + w - 1] < here && cost[i + w - 1] + across < bestCost) { best = i + w - 1; bestCost = cost[best] + across; }
    if (r && d && cost[i + w + 1] < here && cost[i + w + 1] + across < bestCost) { best = i + w + 1; bestCost = cost[best] + across; }
    return best;
  }
}

/** Cost of a tile per mover and width (straight on; +8 across): vehicles keep away from walls where they can. */
const PRICES: readonly Uint8Array[] = [[0, 12, 10, 10, 10], [0, 19, 12, 10, 10], [0, 19, 12, 10, 10]].map(straight => {
  const prices = new Uint8Array(16);
  straight.forEach((price, cell) => { prices[cell] = price; prices[cell + 8] = Math.round(price * 1.414); });
  return prices;
});
