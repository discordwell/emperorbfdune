import { after, type Mesh } from './Mesh';
import type { Shape } from './Round';

/** What runs beside an edge is as nearly parallel to it, as a cosine, and lies beside so much of the shorter of the two. */
const ALONG = 0.92, BESIDE = 0.2;
/** Two rims nearer than this at both ends are one. */
const SAME = 0.02;

/**
 * Where shapes are open: edges with a triangle on one side only. The makers left out what nobody sees, so many a wall simply ends
 * at the edge of something else, often of another part, without sharing its corners. Whoever moves that edge opens a slit there.
 */
export class Rims {
  /** Ten numbers a rim: its part, where it begins, its direction, its length, and where its middle is from left to right and half of how wide it lies there. */
  private readonly rims: Float64Array;

  constructor({ parts }: Shape, meshes: readonly Mesh[]) {
    const all: number[] = [];
    for (const mesh of meshes) for (const side of mesh.rims()) {
      const { spots, pointOf, corners } = mesh, a = pointOf[side] * 3, b = pointOf[after(side)] * 3, x = spots[b] - spots[a], y = spots[b + 1] - spots[a + 1], z = spots[b + 2] - spots[a + 2], length = Math.sqrt(x * x + y * y + z * z);
      all.push(parts[corners[side] * 4], spots[a], spots[a + 1], spots[a + 2], x / length, y / length, z / length, length, spots[a] + x / 2, Math.abs(x) / 2);
    }
    this.rims = Float64Array.from(all);
  }

  /** How near to the edge of this part from a to b another rim runs beside it, or `most` if none is nearer. */
  beside(part: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, most: number): number {
    const { rims } = this, x = bx - ax, y = by - ay, z = bz - az, length = Math.sqrt(x * x + y * y + z * z), middle = ax + x / 2, half = Math.abs(x) / 2;
    let nearest = most;
    for (let i = 0; i < rims.length; i += 10) {
      if (Math.abs(rims[i + 8] - middle) > rims[i + 9] + half + nearest) continue;
      const rx = rims[i + 4], ry = rims[i + 5], rz = rims[i + 6], turn = rx * x + ry * y + rz * z;
      if (Math.abs(turn) < ALONG * length) continue;
      const px = ax - rims[i + 1], py = ay - rims[i + 2], pz = az - rims[i + 3], own = rims[i + 7], begins = px * rx + py * ry + pz * rz, ends = begins + turn, from = Math.max(0, Math.min(begins, ends)), to = Math.min(own, Math.max(begins, ends));
      if (to - from < BESIDE * Math.min(length, own)) continue;
      const at = (from + to) / 2, share = (at - begins) / turn, apart = Math.hypot(px + x * share - rx * at, py + y * share - ry * at, pz + z * share - rz * at);
      // A rim is not beside itself
      if (apart < nearest && !(rims[i] === part && apart < SAME && Math.abs(Math.min(begins, ends)) < SAME && Math.abs(Math.max(begins, ends) - own) < SAME)) nearest = apart;
    }
    return nearest;
  }
}
