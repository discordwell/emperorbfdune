import type { GameContext } from '../core/GameContext';
import { TILE_SIZE } from '../utils/MathUtils';

export interface Point { x: number; z: number; }

/** Side of a cell in world units. Two tiles, all four passable: room for a tank. */
const CELL = 2 * TILE_SIZE;

/** Where vehicles can drive, in cells of two by two tiles. The same for all computer players. */
export class Ground {
  readonly w: number;
  readonly h: number;
  open: Uint8Array;
  private version = -1;

  constructor(private ctx: GameContext) {
    this.w = Math.floor(ctx.terrain.getMapWidth() / 2);
    this.h = Math.floor(ctx.terrain.getMapHeight() / 2);
    this.open = new Uint8Array(this.w * this.h);
  }

  update(): void {
    const { terrain, buildingGrid } = this.ctx;
    if (this.version === buildingGrid.version) return;
    this.version = buildingGrid.version;
    const free = (tx: number, tz: number) => terrain.isPassableVehicle(tx, tz) && !buildingGrid.isSolid(tx, tz);
    for (let j = 0; j < this.h; j++) {
      for (let i = 0; i < this.w; i++) {
        const tx = 2 * i, tz = 2 * j;
        this.open[j * this.w + i] = free(tx, tz) && free(tx + 1, tz) && free(tx, tz + 1) && free(tx + 1, tz + 1) ? 1 : 0;
      }
    }
  }

  cell(x: number, z: number): number {
    const i = Math.max(0, Math.min(this.w - 1, Math.floor(x / CELL)));
    const j = Math.max(0, Math.min(this.h - 1, Math.floor(z / CELL)));
    return j * this.w + i;
  }

  middle(cell: number): Point {
    return { x: (cell % this.w + 0.5) * CELL, z: (Math.floor(cell / this.w) + 0.5) * CELL };
  }

  /** The open cell nearest to a place, within `reach` cells. */
  nearestOpen(x: number, z: number, reach: number, fits: (cell: number) => boolean = () => true): number {
    const at = this.cell(x, z), ci = at % this.w, cj = Math.floor(at / this.w);
    for (let r = 0; r <= reach; r++) {
      let best = -1, bestDist = Infinity;
      for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di += Math.abs(dj) === r ? 1 : 2 * r) {
          const i = ci + di, j = cj + dj, dist = di * di + dj * dj;
          if (i < 0 || j < 0 || i >= this.w || j >= this.h || dist >= bestDist) continue;
          const cell = j * this.w + i;
          if (this.open[cell] && fits(cell)) { best = cell; bestDist = dist; }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** Add to `sum` around a place, for maps of danger. */
  paint(sum: Float32Array, x: number, z: number, radius: number, amount: number): void {
    const cx = x / CELL, cz = z / CELL, r = radius / CELL;
    for (let j = Math.max(0, Math.floor(cz - r)); j <= Math.min(this.h - 1, cz + r); j++) {
      for (let i = Math.max(0, Math.floor(cx - r)); i <= Math.min(this.w - 1, cx + r); i++) {
        if ((i + 0.5 - cx) ** 2 + (j + 0.5 - cz) ** 2 <= r * r) sum[j * this.w + i] += amount;
      }
    }
  }
}

const grounds = new WeakMap<GameContext, Ground>();

export function groundOf(ctx: GameContext): Ground {
  let ground = grounds.get(ctx);
  if (!ground) grounds.set(ctx, ground = new Ground(ctx));
  return ground;
}

interface Chart { cost: Float32Array; from: Int32Array; danger: Float32Array; }

/** Ways from one place to everywhere, that go round danger. Worked out a slice at a time; until it is done the last one counts. */
export class Ways {
  private chart: Chart;
  private draft: Chart;
  private heap: number[] = [];
  private keys: number[] = [];

  constructor(private ground: Ground) {
    const cells = ground.w * ground.h;
    const blank = (): Chart => ({ cost: new Float32Array(cells).fill(Infinity), from: new Int32Array(cells).fill(-1), danger: new Float32Array(cells) });
    this.chart = blank();
    this.draft = blank();
  }

  /** Start anew from a place. `paint` marks danger: 1 makes a cell twice as long. */
  begin(start: Point, paint: (danger: Float32Array) => void): void {
    const { cost, from, danger } = this.draft;
    cost.fill(Infinity);
    from.fill(-1);
    danger.fill(0);
    paint(danger);
    this.heap.length = this.keys.length = 0;
    const cell = this.ground.nearestOpen(start.x, start.z, 12);
    if (cell < 0) return;
    cost[cell] = 0;
    this.push(cell, 0);
  }

  /** Go on for so many cells; true when all is done. */
  work(cells: number): boolean {
    const { w, h, open } = this.ground, { cost, from, danger } = this.draft;
    while (cells-- > 0 && this.heap.length > 0) {
      const key = this.keys[0], cell = this.pop();
      if (key > cost[cell]) continue;
      const i = cell % w, j = (cell - i) / w;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (di === 0 && dj === 0) continue;
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
          const next = nj * w + ni;
          if (!open[next]) continue;
          if (di !== 0 && dj !== 0 && (!open[j * w + ni] || !open[nj * w + i])) continue;
          const way = Math.fround(key + (di !== 0 && dj !== 0 ? 1.414 : 1) * (1 + danger[next])); // as `cost` keeps it
          if (way < cost[next]) {
            cost[next] = way;
            from[next] = cell;
            this.push(next, way);
          }
        }
      }
    }
    if (this.heap.length > 0) return false;
    [this.chart, this.draft] = [this.draft, this.chart];
    return true;
  }

  /** Length of the way in cells, danger counted; Infinity where no way leads. */
  costTo(place: Point): number {
    const cell = this.reach(place);
    return cell < 0 ? Infinity : this.chart.cost[cell];
  }

  dangerAt(place: Point): number {
    return this.chart.danger[this.ground.cell(place.x, place.z)];
  }

  /** The way from the start to a place as points some ten tiles apart; empty where no way leads. */
  to(place: Point): Point[] {
    const way: Point[] = [];
    let cell = this.reach(place);
    for (let n = 0; cell >= 0; cell = this.chart.from[cell], n++) {
      if (n % 5 === 0) way.push(this.ground.middle(cell));
    }
    return way.reverse();
  }

  private reach(place: Point): number {
    return this.ground.nearestOpen(place.x, place.z, 8, cell => this.chart.cost[cell] < Infinity);
  }

  private push(cell: number, key: number): void {
    const { heap, keys } = this;
    let i = heap.length;
    heap.push(cell); keys.push(key);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (keys[up] <= key) break;
      heap[i] = heap[up]; keys[i] = keys[up];
      i = up;
    }
    heap[i] = cell; keys[i] = key;
  }

  private pop(): number {
    const { heap, keys } = this;
    const top = heap[0], cell = heap.pop()!, key = keys.pop()!, n = heap.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let down = 2 * i + 1;
        if (down >= n) break;
        if (down + 1 < n && keys[down + 1] < keys[down]) down++;
        if (keys[down] >= key) break;
        heap[i] = heap[down]; keys[i] = keys[down];
        i = down;
      }
      heap[i] = cell; keys[i] = key;
    }
    return top;
  }
}
