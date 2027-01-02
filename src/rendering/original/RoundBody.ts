import type { ShapeMovement } from '../../import/formats/xbf';
import { cutTriangle, type Shape } from './Round';
import { cross, dot, type V } from './Vectors';

/**
 * Rounds a body that bends: soldiers, worms. Such a part has a shape of its own for each key, and each place in it one direction of
 * light, so that nothing in the file says which edges are meant to be sharp. What tells them apart is measured in several
 * shapes at once: an edge bends as its two ends lean, but never more than the faces beside it are wide.
 * So a hood, a sleeve and a leg become round across, and a rifle stays straight along its barrel.
 *
 * Each bent edge gets one new place in its middle, the same one for the triangles on both sides, worked out anew for every key:
 * it moves with the body, and nothing opens. As the middles come out the corners go in, so nobody gets any fatter.
 */
export interface RoundBody {
  /** Places in each key: first the old ones as they were, behind them the round ones. */
  stride: number;
  /** Key after key, four numbers a place as in ShapeMovement; the directions of the round ones are finer, see packDirection. */
  shapes: Int16Array;
  /** Here the round ones begin: first the old ones once more, where they have moved to. From here the two below count. */
  first: number;
  /** The place in the middle between two, or -1 if their edge stays as it is. */
  between(a: number, b: number): number;
  /** In the middle one of all shapes. */
  distance(a: number, b: number): number;
}

/** In so many shapes one looks how far an edge may bend, and takes the middle answer. */
const LOOKS = 5;
/** Of a circle in three parts the middle of an edge would stand out by 0.29 of its length. */
const MOST = 0.3;
/** At each corner the edges stand out so far on average, and by this share of it the corner goes in: then a soldier covers as much of the picture as before. */
const INWARDS = 0.6;
/** Two faces that turn less against each other than this are one flat face with a seam: cosine of 30 degrees. */
const FLAT_SEAM = Math.cos(30 * Math.PI / 180);
/** What stands out less, in units of the model, is not worth a corner: a pixel of 1080 lines from as near as one gets. A soldier is some 35 high. */
const LEAST = 0.35;
const CUTS = 2;

/** A body in all its shapes: `at` has three numbers a place, key after key, and `lights` their directions of light. Three places a face, the outside is where they run clockwise, as in the file. */
interface Mesh { count: number; keys: number; at: Float32Array; lights: Float32Array; faces: readonly number[] }
interface Edge { a: number; b: number; opposite: number[] }
/** An edge with the share of its bend that it keeps, 0 if it stays straight. */
interface Bend { a: number; b: number; share: number }

const keyOf = (a: number, b: number): number => a < b ? a * 65536 + b : b * 65536 + a;

/** `unit`: so many of the file's numbers are one unit of the model. */
export function roundBody(shape: Pick<ShapeMovement, 'vertexCount' | 'shapes'>, faces: readonly number[], unit: number): RoundBody | null {
  const count = shape.vertexCount, keys = shape.shapes.length / 4 / count, at = new Float32Array(keys * count * 3);
  for (let from = 0, to = 0; to < at.length; from += 4, to += 3) { at[to] = shape.shapes[from]; at[to + 1] = shape.shapes[from + 1]; at[to + 2] = shape.shapes[from + 2]; }
  let mesh: Mesh = { count, keys, at, faces, lights: directions(at, count, keys, faces) };
  const middles = new Map<number, number>();
  const shown = keys >> 1, distance = (a: number, b: number): number => {
    const p = (shown * mesh.count + a) * 3, q = (shown * mesh.count + b) * 3;
    return Math.hypot(mesh.at[p] - mesh.at[q], mesh.at[p + 1] - mesh.at[q + 1], mesh.at[p + 2] - mesh.at[q + 2]);
  };
  const between = (a: number, b: number): number => middles.get(keyOf(a, b)) ?? -1;
  for (let cut = 0; cut < CUTS; cut++) {
    const edges = bendsOf(mesh, LEAST * unit);
    edges.filter(({ share }) => share > 0).forEach(({ a, b }, i) => middles.set(keyOf(a, b), mesh.count + i));
    mesh = cutEdges(mesh, edges);
    const pieces: number[] = [];
    for (let i = 0; i < mesh.faces.length; i += 3) cutTriangle([mesh.faces[i], mesh.faces[i + 1], mesh.faces[i + 2]], 1, between, distance, pieces);
    mesh.faces = pieces;
  }
  if (!middles.size) return null;

  const stride = count + mesh.count, shapes = new Int16Array(keys * stride * 4), { at: round, lights } = mesh;
  for (let key = 0, from = 0; key < keys; key++) {
    shapes.set(shape.shapes.subarray(key * count * 4, (key + 1) * count * 4), key * stride * 4);
    for (let to = (key * stride + count) * 4, end = (key + 1) * stride * 4; to < end; to += 4, from += 3) {
      shapes[to] = Math.round(round[from]); shapes[to + 1] = Math.round(round[from + 1]); shapes[to + 2] = Math.round(round[from + 2]);
      shapes[to + 3] = packDirection(lights[from], lights[from + 1], lights[from + 2]);
    }
  }
  return { stride, shapes, first: count, between, distance };
}

/** All edges, and how much of their bend they keep: the middle of what several shapes say, for all keys the same. */
function bendsOf(mesh: Mesh, least: number): Bend[] {
  const edges = new Map<number, Edge>(), { faces, keys } = mesh;
  for (let i = 0; i < faces.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = faces[i + k], b = faces[i + (k + 1) % 3], key = keyOf(a, b);
    let edge = edges.get(key);
    if (!edge) edges.set(key, edge = { a, b, opposite: [] });
    edge.opposite.push(faces[i + (k + 2) % 3]);
  }
  const all = [...edges.values()], looks = Array.from({ length: LOOKS }, (_, i) => bending(mesh, Math.floor((i + 0.5) / LOOKS * keys), all));
  const middle = (numbers: number[]): number => numbers.sort((x, y) => x - y)[LOOKS >> 1];
  return all.map(({ a, b }, i) => ({ a, b, share: middle(looks.map(({ out }) => out[i])) < least ? 0 : middle(looks.map(({ share }) => share[i])) }));
}

/** The places of the next finer mesh: the old ones a little further in, behind them the middles of the bent edges. */
function cutEdges({ count, keys, at, lights, faces }: Mesh, edges: readonly Bend[]): Mesh {
  const bent = edges.filter(({ share }) => share > 0), size = count + bent.length, to = new Float32Array(keys * size * 3), toLights = new Float32Array(keys * size * 3);
  const inwards = new Float32Array(count), times = new Float32Array(count), out: V = [0, 0, 0];
  for (const { a, b } of edges) { times[a]++; times[b]++; }
  for (let key = 0; key < keys; key++) {
    const old = key * count, row = key * size;
    inwards.fill(0);
    for (let i = 0, m = (row + count) * 3; i < bent.length; i++, m += 3) {
      const { a, b, share } = bent[i], length = bulgeOf(at, lights, old + a, old + b, out) * share;
      to[m] = out[0] * share; to[m + 1] = out[1] * share; to[m + 2] = out[2] * share;
      inwards[a] -= leans(out, lights, old + a) * length;
      inwards[b] -= leans(out, lights, old + b) * length;
    }
    for (let place = 0; place < count; place++) {
      const by = times[place] ? inwards[place] / times[place] * INWARDS : 0;
      for (let p = (old + place) * 3, q = (row + place) * 3, k = 0; k < 3; k++) { to[q + k] = at[p + k] + lights[p + k] * by; toLights[q + k] = lights[p + k]; }
    }
    for (let i = 0, m = (row + count) * 3; i < bent.length; i++, m += 3) {
      const p = (row + bent[i].a) * 3, q = (row + bent[i].b) * 3, x = toLights[p] + toLights[q], y = toLights[p + 1] + toLights[q + 1], z = toLights[p + 2] + toLights[q + 2];
      const length = Math.sqrt(x * x + y * y + z * z) || 1;
      toLights[m] = x / length; toLights[m + 1] = y / length; toLights[m + 2] = z / length;
      for (let k = 0; k < 3; k++) to[m + k] += (to[p + k] + to[q + k]) / 2;
    }
  }
  return { count: size, keys, faces, at: to, lights: toLights };
}

/** The same lists of triangles with the round places. `bodyOf` has them by the part of a corner, and nothing for a part that stays. */
export function roundBodies({ positions, normals, uvs, parts }: Shape, triangles: readonly (readonly number[])[], bodyOf: ReadonlyMap<number, RoundBody>): number[][] {
  const made = new Map<string, number>(), placeOf = (corner: number): number => parts[corner * 4 + 2];
  const corner = (a: number, b: number, place: number): number => {
    const u = (uvs[a * 2] + uvs[b * 2]) / 2, v = (uvs[a * 2 + 1] + uvs[b * 2 + 1]) / 2, key = `${parts[a * 4]} ${parts[a * 4 + 1]} ${place} ${u} ${v}`;
    let index = made.get(key);
    if (index === undefined) {
      made.set(key, index = positions.length / 3);
      for (let k = 0; k < 3; k++) { positions.push(positions[a * 3 + k]); normals.push(normals[a * 3 + k]); }
      uvs.push(u, v);
      parts.push(parts[a * 4], parts[a * 4 + 1], place, parts[a * 4 + 3]);
    }
    return index;
  };
  return triangles.map(list => {
    const out: number[] = [];
    for (let i = 0; i < list.length; i += 3) {
      const old = [list[i], list[i + 1], list[i + 2]], body = bodyOf.get(parts[old[0] * 4]);
      if (!body) { out.push(...old); continue; }
      const { first } = body, place = (corner: number): number => placeOf(corner) - first;
      const between = (a: number, b: number): number => { const middle = body.between(place(a), place(b)); return middle < 0 ? -1 : corner(a, b, first + middle); };
      cutTriangle(old.map(each => corner(each, each, first + placeOf(each))), CUTS, between, (a, b) => body.distance(place(a), place(b)), out);
    }
    return out;
  });
}

/**
 * The direction of light of each place in each key. The makers' program added up those of the faces round it, large and small alike,
 * and kept five bits of each part. Added up once more they are as fine as one likes.
 */
function directions(at: Float32Array, count: number, keys: number, faces: readonly number[]): Float32Array {
  const out = new Float32Array(at.length);
  for (let key = 0; key < keys; key++) {
    const row = key * count;
    for (let i = 0; i < faces.length; i += 3) {
      const p = (row + faces[i]) * 3, q = (row + faces[i + 1]) * 3, r = (row + faces[i + 2]) * 3;
      const ax = at[q] - at[p], ay = at[q + 1] - at[p + 1], az = at[q + 2] - at[p + 2], bx = at[r] - at[p], by = at[r + 1] - at[p + 1], bz = at[r + 2] - at[p + 2];
      let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
      const length = Math.sqrt(x * x + y * y + z * z) || 1;
      x /= length; y /= length; z /= length;
      out[p] += x; out[p + 1] += y; out[p + 2] += z;
      out[q] += x; out[q + 1] += y; out[q + 2] += z;
      out[r] += x; out[r + 1] += y; out[r + 2] += z;
    }
    for (let i = row * 3; i < (row + count) * 3; i += 3) {
      const length = Math.sqrt(out[i] ** 2 + out[i + 1] ** 2 + out[i + 2] ** 2) || 1;
      out[i] /= length; out[i + 1] /= length; out[i + 2] /= length;
    }
  }
  return out;
}

/** How far the middle of an edge stands out if it bends as its ends lean: across the edge, never along it. Gives its length. */
function bulgeOf(at: Float32Array, lights: Float32Array, a: number, b: number, out: V): number {
  const p = a * 3, q = b * 3, x = at[q] - at[p], y = at[q + 1] - at[p + 1], z = at[q + 2] - at[p + 2], square = x * x + y * y + z * z || 1;
  const first = -(x * lights[p] + y * lights[p + 1] + z * lights[p + 2]) / 8, second = (x * lights[q] + y * lights[q + 1] + z * lights[q + 2]) / 8;
  // The part along the edge is taken away
  const along = (-first * first + second * second) * 8 / square;
  out[0] = first * lights[p] + second * lights[q] - along * x;
  out[1] = first * lights[p + 1] + second * lights[q + 1] - along * y;
  out[2] = first * lights[p + 2] + second * lights[q + 2] - along * z;
  return Math.sqrt(out[0] ** 2 + out[1] ** 2 + out[2] ** 2);
}

/** 1 if this way leads out of the body at a place, -1 if it leads in. */
const leans = (way: V, lights: Float32Array, place: number): number => Math.sign(way[0] * lights[place * 3] + way[1] * lights[place * 3 + 1] + way[2] * lights[place * 3 + 2]);

/** In one shape: which share of its bend each edge keeps, and how far its middle then stands out. */
function bending({ count, at, lights }: Mesh, key: number, all: readonly Edge[]): { share: number[]; out: number[] } {
  const row = key * count, tmp: V = [0, 0, 0], indexOf = new Map(all.map(({ a, b }, i) => [keyOf(a, b), i]));
  const way = (a: number, b: number): V => { const p = (row + a) * 3, q = (row + b) * 3; return [at[q] - at[p], at[q + 1] - at[p + 1], at[q + 2] - at[p + 2]]; };
  const free: number[] = [], most: number[] = [], isSeam: boolean[] = [];
  for (const { a, b, opposite } of all) {
    const along = way(a, b), length = Math.hypot(...along) || 1, sides = opposite.map(c => cross(along, way(a, c))), areas = sides.map(side => Math.hypot(...side));
    const wide = Math.min(...areas) / length;
    free.push(bulgeOf(at, lights, row + a, row + b, tmp));
    most.push(MOST * Math.min(length, wide * Math.sqrt(wide / length)));
    // Seen from one end to the other the second face runs the other way round
    isSeam.push(sides.length === 2 && -dot(sides[0], sides[1]) > FLAT_SEAM * areas[0] * areas[1]);
  }
  // A seam across a flat face may bend as far as the edges round it: little on a thin plate, freely round a sleeve
  const out = all.map(({ a, b, opposite }, i) => {
    const round = isSeam[i] ? opposite.flatMap(c => [keyOf(a, c), keyOf(b, c)]).map(key => indexOf.get(key) ?? -1).filter(each => each >= 0 && !isSeam[each]) : [];
    return Math.min(free[i], most[i], ...round.length ? [Math.max(...round.map(each => most[each]))] : []);
  });
  return { share: out.map((each, i) => free[i] > 0 ? each / free[i] : 0), out };
}

/**
 * A direction in the sixteenth bit and the fifteen that the file has: on an eight-sided body folded flat, seven bits across and eight down.
 * The sixteenth is never set in a file, so the shader (Stage.ts, unpack) sees which of the two it has.
 */
export function packDirection(x: number, y: number, z: number): number {
  const sum = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  const u = z < 0 ? (1 - Math.abs(y / sum)) * (x < 0 ? -1 : 1) : x / sum, v = z < 0 ? (1 - Math.abs(x / sum)) * (y < 0 ? -1 : 1) : y / sum;
  return (Math.round((u + 1) * 63.5) | Math.round((v + 1) * 127.5) << 7) - 32768;
}
