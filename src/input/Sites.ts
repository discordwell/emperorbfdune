import type { BuildingDef } from '../config/BuildingDefs';
import { TerrainType, type TerrainRenderer } from '../rendering/TerrainRenderer';
import { APRON, DECK, FREE, SOLID, footprintOf, type BuildingGrid, type Footprint } from '../simulation/BuildingGrid';
import { GameConstants } from '../utils/Constants';
import { TILE_SIZE } from '../utils/MathUtils';
import type { Tile } from '../rendering/SiteMarks';

export interface Site extends Tile {
  /** Some door, or a vehicle, would have no way out any more. */
  shutsIn: boolean;
}

/** A place that leaves every way open may lie so many tiles farther than one that does not. */
const DETOUR = 5;
/** Tiles around the own buildings in which rocks are shown */
const ROCKS_SHOWN = 12;
/** Tiles beyond the base that count as outside: who gets there is not shut in */
const MARGIN = 8;

/** Where a kind of building can stand. Worked out once for the buildings that stand now, then asked with every move of the pointer. */
export class Sites {
  /** Everywhere: first tiles, as in BuildingGrid.fits */
  readonly all: Tile[] = [];
  readonly version: number;
  private readonly fp: Footprint;
  /** The part of the map that matters: the base and what lies around it */
  private x0 = 0;
  private z0 = 0;
  private w = 0;
  private h = 0;
  /** How many tiles of the owner's buildings lie to the left and above */
  private own = new Int32Array(0);
  /** Vehicles need two tiles: is the square with its first corner here free? */
  private open = new Uint8Array(0);
  /** Each line: squares of which one must stay within reach from outside */
  private ways: number[][] = [];
  /** Where a vehicle from outside gets to now */
  private outside = new Int32Array(0);
  private seen = new Int32Array(0);
  private stack = new Int32Array(0);
  private round = 0;
  private readonly shut = new Map<number, boolean>();

  constructor(
    private grid: BuildingGrid, private terrain: TerrainRenderer, private def: BuildingDef, private owner: number,
    nameOf: (building: number) => string | undefined, vehicles: { x: number; z: number }[],
  ) {
    this.version = grid.version;
    this.nameOf = nameOf;
    this.fp = footprintOf(def);
    if (def.dockable) this.all = grid.padPlacesOf(owner);
    else if (this.frame()) {
      this.findAll();
      if (!def.wall) this.findWays(vehicles);
    }
  }

  private readonly nameOf: (building: number) => string | undefined;

  /** The place nearest to where the pointer wants the first tile (in parts of tiles) among those that are good, rather one that shuts nobody in. */
  nearest(x: number, z: number, reach: number, isGood: (tile: Tile) => boolean = () => true): Site | null {
    const near: { tile: Tile; far: number }[] = [];
    for (const tile of this.all) {
      const far = Math.hypot(tile.tx - x, tile.tz - z);
      if (far <= reach) near.push({ tile, far });
    }
    near.sort((a, b) => a.far - b.far);
    let first: { tile: Tile; far: number } | null = null;
    for (const one of near) {
      if (first && one.far > first.far + DETOUR) break;
      if (!isGood(one.tile)) continue;
      if (!this.shutsIn(one.tile)) return { ...one.tile, shutsIn: false };
      first ??= one;
    }
    return first && { ...first.tile, shutsIn: true };
  }

  /** Would it still find a place with another building at `at`? That one also brings the ground around it within reach. */
  hasRoomBeside(other: Cells, at: Tile): boolean {
    const { fp, grid, def } = this, reach = GameConstants.MAX_BUILDING_PLACEMENT_TILE_DIST;
    const otherAt = (x: number, z: number) => x < 0 || z < 0 || x >= other.w || z >= other.h ? FREE : other.cells[z * other.w + x];
    const isClear = ({ tx, tz }: Tile) => fp.cells.every((cell, i) => {
      const there = otherAt(tx + i % fp.w - at.tx, tz + Math.floor(i / fp.w) - at.tz);
      return cell === FREE || there === FREE || cell === APRON && there !== SOLID;
    });
    if (def.dockable || this.all.some(isClear)) return true;
    const isNear = (tx: number, tz: number) => other.cells.some((cell, i) => {
      const x = at.tx + i % other.w - tx, z = at.tz + Math.floor(i / other.w) - tz;
      return cell >= DECK && x >= -reach && z >= -reach && x < fp.w + reach && z < fp.h + reach;
    });
    for (let tz = at.tz - reach - fp.h + 1; tz < at.tz + other.h + reach; tz++) {
      for (let tx = at.tx - reach - fp.w + 1; tx < at.tx + other.w + reach; tx++) if (isClear({ tx, tz }) && grid.fits(def, tx, tz) && isNear(tx, tz)) return true;
    }
    return false;
  }

  /** What is in the way when its first tile lies here */
  why(tx: number, tz: number): string {
    const { grid, fp, def } = this;
    if (def.dockable) return 'only at a refinery';
    if (!grid.isNearOwn(def, tx, tz, this.owner)) return 'too far from your base';
    const counts = new Map<string, number>();
    fp.cells.forEach((cell, i) => {
      const x = tx + i % fp.w, z = tz + Math.floor(i / fp.w);
      if (cell === FREE || grid.tileFits(def, cell, x, z)) return;
      const what = this.hindrance(x, z);
      counts.set(what, (counts.get(what) ?? 0) + 1);
    });
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'no room';
  }

  private hindrance(tx: number, tz: number): string {
    const { grid, terrain } = this, there = grid.cellAt(tx, tz);
    const name = (building: number) => (this.nameOf(building) ?? 'other building').toLowerCase();
    if (there > APRON) return `${name(grid.buildingAt(tx, tz))} in the way`;
    if (there === APRON) return `door of the ${name(grid.doorAt(tx, tz))}`;
    const ground = terrain.getTerrainType(tx, tz);
    if (ground === TerrainType.InfantryRock || ground === TerrainType.NBRock || ground === TerrainType.Cliff) return 'rocks';
    if (ground === TerrainType.Ramp) return 'on a ramp';
    return ground === TerrainType.Rock ? 'edge of the map' : 'sand: needs rock';
  }

  /** All tiles that its walls could cover somewhere */
  ground(): Tile[] {
    if (this.def.dockable) return this.all.flatMap(({ tx, tz }) => Array.from({ length: this.fp.w * this.fp.h }, (_, i) => ({ tx: tx + i % this.fp.w, tz: tz + Math.floor(i / this.fp.w) })));
    const { fp: { body }, x0, z0, w, h } = this, steps = new Int32Array((w + 1) * (h + 1));
    for (const { tx, tz } of this.all) {
      const x = tx + body.x - x0, z = tz + body.z - z0;
      steps[z * (w + 1) + x]++;
      steps[z * (w + 1) + x + body.w]--;
      steps[(z + body.h) * (w + 1) + x]--;
      steps[(z + body.h) * (w + 1) + x + body.w]++;
    }
    const sum = summed(steps, w + 1), tiles: Tile[] = [];
    for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) if (sum[z * (w + 1) + x] > 0) tiles.push({ tx: x + x0, tz: z + z0 });
    return tiles;
  }

  /** Rocks in and around the base that look like the ground beside them, but nothing is built on them. Not the foot of a cliff: there red squares lay strewn over the sand. */
  rocks(): Tile[] {
    const tiles: Tile[] = [];
    for (let tz = this.z0; tz < this.z0 + this.h; tz++) {
      for (let tx = this.x0; tx < this.x0 + this.w; tx++) {
        const ground = this.terrain.getTerrainType(tx, tz);
        if ((ground === TerrainType.InfantryRock || ground === TerrainType.NBRock) && this.ownWithin(tx, tz, 1, 1, ROCKS_SHOWN) && !this.isBySand(tx, tz)) tiles.push({ tx, tz });
      }
    }
    return tiles;
  }

  private isBySand(tx: number, tz: number): boolean {
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) if (this.terrain.isSand(tx + dx, tz + dz)) return true;
    return false;
  }

  private frame(): boolean {
    const w = this.terrain.getMapWidth(), h = this.terrain.getMapHeight(), { fp } = this;
    let x0 = w, z0 = h, x1 = -1, z1 = -1;
    for (let z = 0; z < h; z++) {
      for (let x = 0; x < w; x++) {
        if (this.grid.ownerAt(x, z) !== this.owner) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      }
    }
    if (x1 < 0) return false;
    const around = GameConstants.MAX_BUILDING_PLACEMENT_TILE_DIST + Math.max(fp.w, fp.h) + MARGIN;
    this.x0 = Math.max(0, x0 - around);
    this.z0 = Math.max(0, z0 - around);
    this.w = Math.min(w, x1 + around + 1) - this.x0;
    this.h = Math.min(h, z1 + around + 1) - this.z0;
    return true;
  }

  private findAll(): void {
    const { grid, def, fp, x0, z0, w, h } = this, row = w + 1;
    // How many tiles to the left and above are no good for walls or for an apron: then every row of a footprint is four look-ups
    const walls = new Int32Array(row * (h + 1)), aprons = new Int32Array(row * (h + 1));
    this.own = new Int32Array(row * (h + 1));
    for (let z = 0; z < h; z++) {
      for (let x = 0; x < w; x++) {
        const i = (z + 1) * row + x + 1;
        walls[i] = grid.tileFits(def, SOLID, x + x0, z + z0) ? 0 : 1;
        aprons[i] = grid.tileFits(def, APRON, x + x0, z + z0) ? 0 : 1;
        this.own[i] = grid.ownerAt(x + x0, z + z0) === this.owner ? 1 : 0;
      }
    }
    for (const counts of [walls, aprons, this.own]) summed(counts, row);
    const runs: { z: number; from: number; to: number; sum: Int32Array }[] = [];
    for (let z = 0; z < fp.h; z++) {
      for (let x = 0; x < fp.w; x++) {
        const cell = fp.cells[z * fp.w + x], sum = cell === APRON ? aprons : walls, last = runs.at(-1);
        if (cell === FREE) continue;
        if (last && last.z === z && last.to === x && last.sum === sum) last.to++;
        else runs.push({ z, from: x, to: x + 1, sum });
      }
    }
    for (let z = 0; z <= h - fp.h; z++) {
      for (let x = 0; x <= w - fp.w; x++) {
        if (!this.ownWithin(x + x0, z + z0, fp.w, fp.h, GameConstants.MAX_BUILDING_PLACEMENT_TILE_DIST)) continue;
        if (runs.every(run => this.within(run.sum, x + run.from, z + run.z, x + run.to, z + run.z + 1) === 0)) this.all.push({ tx: x + x0, tz: z + z0 });
      }
    }
  }

  /** Does a building of the owner stand within so many tiles of a rectangle? */
  private ownWithin(tx: number, tz: number, wide: number, deep: number, reach: number): boolean {
    const x = tx - this.x0, z = tz - this.z0;
    return this.within(this.own, x - reach, z - reach, x + wide + reach, z + deep + reach) > 0;
  }

  private within(sum: Int32Array, ax: number, az: number, bx: number, bz: number): number {
    const row = this.w + 1, l = Math.max(0, ax), t = Math.max(0, az), r = Math.min(this.w, bx), b = Math.min(this.h, bz);
    return sum[b * row + r] - sum[t * row + r] - sum[b * row + l] + sum[t * row + l];
  }

  private findWays(vehicles: { x: number; z: number }[]): void {
    const { w, h, x0, z0, grid } = this, n = w * h;
    const free = (x: number, z: number) => this.terrain.isPassableVehicle(x + x0, z + z0) && !grid.isSolid(x + x0, z + z0);
    this.open = new Uint8Array(n);
    for (let z = 0; z < h - 1; z++) for (let x = 0; x < w - 1; x++) this.open[z * w + x] = free(x, z) && free(x + 1, z) && free(x, z + 1) && free(x + 1, z + 1) ? 1 : 0;
    this.seen = new Int32Array(n);
    this.stack = new Int32Array(n);
    const doors: number[][] = [];
    for (const building of grid.buildingsOf(this.owner)) if (building.fp.apron.h > 0) doors.push(this.doorSquares(building.fp, building));
    // A vehicle where the building comes down is pushed aside
    const standing = vehicles.map(({ x, z }) => this.squares(Math.floor(x / TILE_SIZE) - 3, Math.floor(z / TILE_SIZE) - 3, 6, 6));
    this.flood();
    this.outside = this.seen.map(round => round === this.round ? 1 : 0);
    this.ways = [...doors, ...standing].filter(way => way.some(i => this.seen[i] === this.round));
  }

  /** Those on the apron, no wider than it, with the first tiles of the building behind: some aprons are one tile deep. */
  private doorSquares({ w, h, apron }: Footprint, { tx, tz }: Tile): number[] {
    const x = Math.max(0, apron.x - 1), z = Math.max(0, apron.z - 1);
    return this.squares(tx + x, tz + z, Math.min(w, apron.x + apron.w + 1) - x - 1, Math.min(h, apron.z + apron.h + 1) - z - 1);
  }

  private squares(tx: number, tz: number, wide: number, deep: number): number[] {
    const squares: number[] = [];
    for (let z = Math.max(0, tz - this.z0); z < Math.min(this.h, tz - this.z0 + deep); z++) {
      for (let x = Math.max(0, tx - this.x0); x < Math.min(this.w, tx - this.x0 + wide); x++) squares.push(z * this.w + x);
    }
    return squares;
  }

  shutsIn(tile: Tile): boolean {
    if (this.open.length === 0) return false;
    const key = tile.tz * 65536 + tile.tx;
    let shut = this.shut.get(key);
    if (shut === undefined) {
      shut = this.closesWay(tile);
      this.shut.set(key, shut);
    }
    return shut;
  }

  private closesWay({ tx, tz }: Tile): boolean {
    const { fp, open, outside } = this, door = this.doorSquares(fp, { tx, tz });
    // A square touches the walls from one tile before them on
    const { body, apron } = fp, hasDoor = apron.h > 0, wide = body.w + 1, deep = body.h + 1, x = tx + body.x, z = tz + body.z;
    const rim = this.rim(x - 2 - this.x0, z - 2 - this.z0, wide + 1, deep + 1);
    // Where one can walk round the walls in one piece, they part nothing
    const pieces = rim.filter((isOpen, i) => isOpen && !rim.at(i - 1)).length;
    if (pieces <= 1) return hasDoor && !door.some(i => open[i] === 1 && outside[i] === 1);
    const walls = this.squares(x - 1, z - 1, wide, deep).filter(i => open[i] === 1);
    for (const i of walls) open[i] = 0;
    this.flood();
    for (const i of walls) open[i] = 1;
    const isOpen = (way: number[]) => way.some(i => this.seen[i] === this.round);
    return !this.ways.every(isOpen) || hasDoor && !isOpen(door);
  }

  /** The rim of a rectangle, once round: which of its squares are open? */
  private rim(x: number, z: number, wide: number, deep: number): boolean[] {
    return Array.from({ length: 2 * (wide + deep) }, (_, i) => {
      const px = i < wide ? x + i : i < wide + deep ? x + wide : i < 2 * wide + deep ? x + 2 * wide + deep - i : x;
      const pz = i < wide ? z : i < wide + deep ? z + i - wide : i < 2 * wide + deep ? z + deep : z + 2 * (wide + deep) - i;
      return px >= 0 && pz >= 0 && px < this.w && pz < this.h && this.open[pz * this.w + px] === 1;
    });
  }

  /** From the rim of the frame inwards: marks every square that a vehicle from outside gets to. */
  private flood(): void {
    const { w, h, open, seen, stack } = this, round = ++this.round;
    let top = 0;
    const visit = (i: number) => {
      if (open[i] === 0 || seen[i] === round) return;
      seen[i] = round;
      stack[top++] = i;
    };
    for (let x = 0; x < w - 1; x++) { visit(x); visit((h - 2) * w + x); }
    for (let z = 0; z < h - 1; z++) { visit(z * w); visit(z * w + w - 2); }
    while (top > 0) {
      const i = stack[--top], x = i % w;
      if (x > 0) visit(i - 1);
      if (x < w - 2) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < (h - 2) * w) visit(i + w);
    }
  }
}

type Cells = Pick<Footprint, 'w' | 'h' | 'cells'>;

/** Pieces of wall as if they were one building */
export function inOnePiece(tiles: Tile[]): { fp: Cells; at: Tile } {
  const at = { tx: Math.min(...tiles.map(t => t.tx)), tz: Math.min(...tiles.map(t => t.tz)) };
  const w = Math.max(...tiles.map(t => t.tx)) - at.tx + 1, h = Math.max(...tiles.map(t => t.tz)) - at.tz + 1, cells = new Uint8Array(w * h);
  for (const { tx, tz } of tiles) cells[(tz - at.tz) * w + tx - at.tx] = SOLID;
  return { fp: { w, h, cells }, at };
}

/** Every number becomes the sum of all that lie left of it and above. */
function summed(counts: Int32Array, row: number): Int32Array {
  for (let i = 0; i < counts.length; i++) {
    counts[i] += (i % row > 0 ? counts[i - 1] : 0) + (i >= row ? counts[i - row] : 0) - (i % row > 0 && i >= row ? counts[i - row - 1] : 0);
  }
  return counts;
}
