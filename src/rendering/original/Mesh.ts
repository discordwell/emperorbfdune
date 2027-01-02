import type { Shape } from './Round';

/** From the file's numbers of a part to units of the whole model, by columns as in three.js. */
export type Matrix = ArrayLike<number>;

/** No side, no point. */
export const NONE = -1;
/** A triangle narrower than this, in units of the model, has no direction and no sides: it only closes a seam. */
const NEEDLE = 0.01;
/** Corners of one part nearer than this, in the file's units, are one point. */
const GRAIN = 1 / 256;

/** The next side of the same triangle. A side is numbered as the corner at which it begins: three of them a triangle, one behind the other. */
export const after = (side: number): number => side % 3 === 2 ? side - 2 : side + 1;

/** How triangles hang together: which corners lie at one place, and which two triangles meet at an edge. In the units of the whole model. */
export class Mesh {
  /** Of each side: the point at which it begins. */
  readonly pointOf: Int32Array;
  /** Of each side: the one of the triangle beyond the edge, which runs the other way; NONE at the rim of an open shape. */
  readonly mate: Int32Array;
  /** Of each point: one corner that lies there, and where that is. */
  readonly firsts: number[] = [];
  readonly spots: number[] = [];
  /** Of each point: whether more than two triangles meet at an edge there, or two that face each other. */
  readonly isTangled: Uint8Array;
  /** Of each triangle: its direction outwards, and twice its area, 0 for a needle. */
  readonly faces: Float64Array;
  readonly areas: Float64Array;
  private readonly slots: Int32Array;

  /** `corners`: three a triangle. */
  constructor(private readonly shape: Shape, readonly corners: readonly number[], matrixOf: (part: number) => Matrix) {
    const { parts } = shape, count = corners.length;
    this.slots = new Int32Array(2 ** Math.ceil(Math.log2(count * 2 + 2))).fill(NONE);
    this.pointOf = new Int32Array(count);
    this.mate = new Int32Array(count).fill(NONE);
    this.faces = new Float64Array(count);
    this.areas = new Float64Array(count / 3);
    for (let side = 0; side < count; side++) this.pointOf[side] = this.pointAt(corners[side], matrixOf);
    for (let t = 0, part = NONE, way = 1; t < count / 3; t++) {
      if (parts[corners[t * 3] * 4] !== part) { part = parts[corners[t * 3] * 4]; way = determinant(matrixOf(part)) < 0 ? 1 : -1; }
      this.measure(t, way);
    }
    this.isTangled = new Uint8Array(this.firsts.length);
    this.join();
  }

  /** The point at the place of this corner, or NONE. */
  find(corner: number): number { return this.slots[this.slotOf(corner)]; }

  private pointAt(corner: number, matrixOf: (part: number) => Matrix): number {
    const { slots, shape: { positions, parts }, firsts, spots } = this, slot = this.slotOf(corner);
    if (slots[slot] !== NONE) return slots[slot];
    const m = matrixOf(parts[corner * 4]), x = positions[corner * 3], y = positions[corner * 3 + 1], z = positions[corner * 3 + 2];
    spots.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
    return slots[slot] = firsts.push(corner) - 1;
  }

  private slotOf(corner: number): number {
    const { slots, firsts, shape: { positions, parts } } = this, last = slots.length - 1, part = parts[corner * 4];
    const x = Math.round(positions[corner * 3] / GRAIN), y = Math.round(positions[corner * 3 + 1] / GRAIN), z = Math.round(positions[corner * 3 + 2] / GRAIN);
    let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ Math.imul(part, 49979687)) & last;
    for (; slots[slot] !== NONE; slot = (slot + 1) & last) {
      const like = firsts[slots[slot]];
      if (parts[like * 4] === part && Math.round(positions[like * 3] / GRAIN) === x && Math.round(positions[like * 3 + 1] / GRAIN) === y && Math.round(positions[like * 3 + 2] / GRAIN) === z) break;
    }
    return slot;
  }

  /** The files wind their triangles the other way round, and ours are turned once more. */
  private measure(t: number, way: number): void {
    const { spots, pointOf, faces } = this, a = pointOf[t * 3] * 3, b = pointOf[t * 3 + 1] * 3, c = pointOf[t * 3 + 2] * 3;
    const ux = spots[b] - spots[a], uy = spots[b + 1] - spots[a + 1], uz = spots[b + 2] - spots[a + 2], vx = spots[c] - spots[a], vy = spots[c + 1] - spots[a + 1], vz = spots[c + 2] - spots[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, size = Math.sqrt(x * x + y * y + z * z);
    if (size < NEEDLE * Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz)) || size === 0) return;
    this.areas[t] = size;
    faces[t * 3] = way * x / size; faces[t * 3 + 1] = way * y / size; faces[t * 3 + 2] = way * z / size;
  }

  private join(): void {
    const { pointOf, mate, isTangled, areas } = this, firstAt = new Map<number, number>(), points = this.firsts.length;
    for (let side = 0; side < pointOf.length; side++) {
      if (areas[Math.floor(side / 3)] === 0) continue;
      const a = pointOf[side], b = pointOf[after(side)], key = a < b ? a * points + b : b * points + a, first = firstAt.get(key);
      if (first === undefined) firstAt.set(key, side);
      else if (mate[first] === NONE && pointOf[first] === b) { mate[first] = side; mate[side] = first; }
      else isTangled[a] = isTangled[b] = 1;
    }
  }

  /** The sides with nothing beyond. */
  rims(): number[] {
    const out: number[] = [];
    for (let side = 0; side < this.mate.length; side++) if (this.mate[side] === NONE && this.areas[Math.floor(side / 3)] > 0) out.push(side);
    return out;
  }
}

export const determinant = (m: Matrix): number => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
