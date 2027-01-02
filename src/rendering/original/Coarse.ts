import { pause } from '../../utils/Later';

/**
 * A coarser shape of a model for where it is small: about half of its triangles or a quarter, from the same corners, so that it moves and is painted
 * as the whole one and needs nothing more on the graphics card than a list of numbers. The makers left coarser files for most machines
 * (_M0, _L0), but none for men, and those have parts and movements of their own.
 *
 * Edge after edge is drawn together into one of its ends, each time the one that changes the shape least (Garland and Heckbert 1997).
 */
export interface Corners { position: ArrayLike<number>; uv: ArrayLike<number>; /** Four numbers of each corner: its part, its picture, and two more */ part: ArrayLike<number> }

/** How many of the triangles may stay, and by how much of how large the whole is a corner may leave its old faces: on the screen that is as much for either, since the second is for those half as large there. */
export interface Coarseness { share: number; off: number }
export const COARSE: Coarseness = { share: 0.45, off: 0.035 }, COARSER: Coarseness = { share: 0.2, off: 0.07 };
/** An open edge holds as strongly as so much face. */
const EDGE = 4;
/** A face may lean so much at most: the cosine between before and after */
const LEANS = 0.3;

/** The square of the distance from many planes at once: ten numbers of a symmetric matrix, and how much face they stand for. */
type Quadric = Float64Array;

function addPlane(q: Quadric, a: number, b: number, c: number, d: number, weight: number): void {
  const plane = [a, b, c, d];
  for (let i = 0, at = 0; i < 4; i++) for (let j = i; j < 4; j++) q[at++] += plane[i] * plane[j] * weight;
  q[10] += weight;
}

const errorAt = (q: Quadric, r: Quadric, x: number, y: number, z: number): number => {
  const n = (i: number): number => q[i] + r[i];
  return (n(0) * x * x + 2 * n(1) * x * y + 2 * n(2) * x * z + 2 * n(3) * x + n(4) * y * y + 2 * n(5) * y * z + 2 * n(6) * y + n(7) * z * z + 2 * n(8) * z + n(9)) / Math.max(1e-9, n(10));
};

/** The same triangles, three corners of each, but fewer of them. */
export async function coarsen(triangles: ArrayLike<number>, { position, uv, part }: Corners, size: number, how: Coarseness): Promise<number[]> {
  const byPart = new Map<number, number[]>();
  for (let i = 0; i < triangles.length; i += 3) {
    const key = part[triangles[i] * 4], list = byPart.get(key);
    if (list) list.push(triangles[i], triangles[i + 1], triangles[i + 2]); else byPart.set(key, [triangles[i], triangles[i + 1], triangles[i + 2]]);
  }
  const coarse: number[] = [];
  for (const list of byPart.values()) coarse.push(...await coarsenPart(list, position, uv, part, size, how));
  return coarse;
}

/** Milliseconds at a time, so that no picture waits for it */
const AT_ONCE = 3;

async function coarsenPart(corners: number[], position: ArrayLike<number>, uv: ArrayLike<number>, part: ArrayLike<number>, size: number, { share, off }: Coarseness): Promise<number[]> {
  // Corners in one place are one point, whatever they have of the picture
  let since = performance.now();
  const points = new Map<string, number>(), places: number[] = [], cornersAt: number[][] = [];
  const pointOf = (corner: number): number => {
    const at = corner * 3, key = `${position[at]} ${position[at + 1]} ${position[at + 2]}`;
    let point = points.get(key);
    if (point === undefined) { points.set(key, point = cornersAt.length); places.push(position[at], position[at + 1], position[at + 2]); cornersAt.push([]); }
    if (!cornersAt[point].includes(corner)) cornersAt[point].push(corner);
    return point;
  };
  let faces = Array.from({ length: corners.length / 3 }, (_, i) => { const at = corners.slice(i * 3, i * 3 + 3); return { corners: at, points: at.map(pointOf) }; });
  const normalOf = (a: number, b: number, c: number): [number, number, number, area: number] => {
    const p = places, ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2], vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, length = Math.hypot(x, y, z);
    return length > 1e-9 ? [x / length, y / length, z / length, length / 2] : [0, 0, 0, 0];
  };
  // What bends has its corners in a measure of its own, which may be a larger one
  const reach = [0, 1, 2].map(axis => { const along = places.filter((_, i) => i % 3 === axis); return Math.max(...along) - Math.min(...along); }), most = Math.max(size, Math.hypot(...reach)) * off;
  const quadrics: Quadric[] = cornersAt.map(() => new Float64Array(11)), sides = new Map<number, number>(), count = cornersAt.length, nameOf = (a: number, b: number): number => a < b ? a * count + b : b * count + a;
  for (const { points: [a, b, c] } of faces) {
    for (const side of [nameOf(a, b), nameOf(b, c), nameOf(c, a)]) sides.set(side, (sides.get(side) ?? 0) + 1);
    const [x, y, z, area] = normalOf(a, b, c), d = -(x * places[a * 3] + y * places[a * 3 + 1] + z * places[a * 3 + 2]);
    for (const point of [a, b, c]) addPlane(quadrics[point], x, y, z, d, area);
  }
  // Where a face ends in the open its rim may not move inwards: a plane upright on the face holds it
  for (const { points: face } of faces) for (let i = 0; i < 3; i++) {
    const a = face[i], b = face[(i + 1) % 3];
    if (sides.get(nameOf(a, b)) !== 1) continue;
    const [nx, ny, nz] = normalOf(face[0], face[1], face[2]), ex = places[b * 3] - places[a * 3], ey = places[b * 3 + 1] - places[a * 3 + 1], ez = places[b * 3 + 2] - places[a * 3 + 2];
    const x = ny * ez - nz * ey, y = nz * ex - nx * ez, z = nx * ey - ny * ex, length = Math.hypot(x, y, z);
    if (length < 1e-9) continue;
    const d = -(x * places[a * 3] + y * places[a * 3 + 1] + z * places[a * 3 + 2]) / length;
    for (const point of [a, b]) addPlane(quadrics[point], x / length, y / length, z / length, d, EDGE * length * length);
  }

  /** The corner at this point that goes on with the same picture as another one, nearest in it; or -1. */
  const matching = (corner: number, point: number): number => {
    let best = -1, least = Infinity;
    for (const other of cornersAt[point]) {
      if (part[other * 4 + 1] !== part[corner * 4 + 1] || part[other * 4 + 3] !== part[corner * 4 + 3]) continue;
      const far = (uv[other * 2] - uv[corner * 2]) ** 2 + (uv[other * 2 + 1] - uv[corner * 2 + 1]) ** 2;
      if (far < least) { least = far; best = other; }
    }
    return best;
  };
  const allowed = (from: number, to: number): boolean => faces.every(({ points: face, corners: own }) => {
    const at = face.indexOf(from);
    if (at < 0 || face.includes(to)) return true;
    if (matching(own[at], to) < 0) return false;
    const before = normalOf(face[0], face[1], face[2]), moved = face.slice();
    moved[at] = to;
    const after = normalOf(moved[0], moved[1], moved[2]);
    return after[3] > 0 && before[0] * after[0] + before[1] * after[1] + before[2] * after[2] > LEANS;
  });

  const wanted = Math.ceil(faces.length * share);
  while (faces.length > wanted) {
    if (performance.now() - since > AT_ONCE) { await pause(); since = performance.now(); }
    const tries: { from: number; to: number; error: number }[] = [], seen = new Set<number>();
    for (const { points: face } of faces) for (let i = 0; i < 3; i++) {
      const a = face[i], b = face[(i + 1) % 3], name = nameOf(a, b);
      if (seen.has(name)) continue;
      seen.add(name);
      for (const [from, to] of [[a, b], [b, a]]) {
        const error = errorAt(quadrics[from], quadrics[to], places[to * 3], places[to * 3 + 1], places[to * 3 + 2]);
        if (error < most * most) tries.push({ from, to, error });
      }
    }
    const next = tries.sort((a, b) => a.error - b.error).find(({ from, to }) => allowed(from, to));
    if (!next) break;
    const { from, to } = next;
    for (const face of faces) {
      const at = face.points.indexOf(from);
      if (at < 0) continue;
      if (!face.points.includes(to)) face.corners[at] = matching(face.corners[at], to);
      face.points[at] = to;
    }
    faces = faces.filter(({ points: [a, b, c] }) => a !== b && b !== c && c !== a);
    for (let i = 0; i < 11; i++) quadrics[to][i] += quadrics[from][i];
  }
  return faces.flatMap(({ corners: own }) => own);
}
