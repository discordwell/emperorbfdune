import { after, determinant, Mesh, NONE, type Matrix } from './Mesh';
import { Rims } from './Rims';
import type { Shape } from './Round';

/**
 * Takes the razor off the hard edges of buildings and machines: each becomes a narrow slant that catches the light. The files
 * have no such slants, and at the corners of a box only the mean of its three sides' directions, so that every wall is lit as if
 * it were bent. Here a flat side gets its own direction, and the turn from one side to the next happens on the slant alone.
 *
 * Corners go inwards, never outwards: nothing gets larger. Around each corner its triangles form a fan, which the slants cut into
 * sides. Each side moves its corner along itself, away from its slants; a slant joins two sides, and where three or more meet, a small
 * facet closes the corner. All take the very same places, so that no gap can open. A picture stays where it lies on its side: it
 * is only cut off a little earlier, and the piece that was cut off is laid over the slant.
 *
 * What stays as it is: inner edges, rounded ones, rims where a shape is open, edges at which something else ends, seams where
 * triangles meet without sharing their corners, and plates too thin for a slant that one would see.
 */
export interface Stand {
  matrix: Matrix;
  /** How wide a slant is at most, in units of the whole model. 0: nothing is changed. */
  width: number;
}

/** Between two sides that turn by more than this is a hard edge: what Round.ts has made round turns by less. Cosine. */
const HARD = Math.cos(38 * Math.PI / 180);
/** Sides that turn by more than this lie back to back: the edge of a sheet. */
const SHEET = Math.cos(155 * Math.PI / 180);
/** What turns by less is one flat side. */
const FLAT = Math.cos(2.5 * Math.PI / 180);
/** A slant takes at most so much of the narrower side, and is not worth its triangles if it is narrower than this, in units of the model: it would be a dotted line. */
const SHARE = 0.25, LEAST = 0.3;
/** Of the way to the rim of something else it takes at most so much. */
const NEXT = 0.6;
/** At a pointed corner a side goes back at most so many widths. */
const POINTED = 1.5;
/** Two corners nearer than this, in units of the model, that are not one: a seam. */
const SEAM = 0.15;
/** No triangle may turn by more than this, as a cosine, or keep less of its area, when its corners move; slants are halved so often until they fit, and then left out. */
const KEPT_TURN = 0.97, KEPT_AREA = 0.12, HALVINGS = 6;

/** Which belong together. */
class Groups {
  private readonly above: Int32Array;
  constructor(count: number) { this.above = new Int32Array(count); for (let i = 0; i < count; i++) this.above[i] = i; }
  private of(i: number): number {
    const { above } = this;
    while (above[i] !== i) i = above[i] = above[above[i]];
    return i;
  }
  join(a: number, b: number): void { this.above[this.of(a)] = this.of(b); }
  /** The name of each one's group: the same for all in it. */
  named(): Int32Array { for (let i = 0; i < this.above.length; i++) this.above[i] = this.of(i); return this.above; }
}

/**
 * `solid`: three corners a triangle. `glass`, and `held`, lamps and what else is no wall, stay, and the corners of the solid ones at
 * the same place with them; where glass ends at an edge, that stays too. `mark` is added to the last number in `parts` at the last
 * corner of each triangle of a slant. The answer is a list in the place of `solid`, or null where there is nothing to slant.
 */
export function bevelShape(shape: Shape, solid: readonly number[], glass: readonly number[], held: readonly (readonly number[])[], standOf: (part: number) => Stand, mark: number): number[] | null {
  const out: number[] = [], stiff: number[] = [];
  for (let i = 0; i < solid.length; i += 3) (standOf(shape.parts[solid[i] * 4]).width > 0 ? stiff : out).push(solid[i], solid[i + 1], solid[i + 2]);
  if (!stiff.length) return null;
  const mesh = new Mesh(shape, stiff, part => standOf(part).matrix);
  const edges = findEdges(mesh);
  if (!edges) return null;
  const isHeld = mesh.isTangled;
  for (const list of [glass, ...held]) for (const corner of list) { const point = mesh.find(corner); if (point !== NONE) isHeld[point] = 1; }
  holdSeams(shape, mesh, isHeld);
  const rims = new Rims(shape, [mesh, new Mesh(shape, glass.filter((_, i) => standOf(shape.parts[glass[i - i % 3] * 4]).width > 0), part => standOf(part).matrix)]);
  const cut = cutEdges(shape, mesh, edges, rims, isHeld, standOf);
  settle(mesh, edges.fans, cut);
  if (!cut.slants.some(slant => cut.widths[edges.fans[slant]] || cut.widths[edges.fans[after(slant)]])) return null;
  build(shape, mesh, edges, cut, standOf, mark, out);
  return out;
}

interface Edges {
  /** The first side of each edge that may become a slant. */
  hard: number[];
  /** Of each triangle the flat side to which it belongs; of each corner its fan, and the part of it that is lit as one. */
  flats: Int32Array;
  /** Of each triangle all that hangs together with it. */
  shells: Int32Array;
  fans: Int32Array;
  lights: Int32Array;
}

/** Null if no edge is hard. */
function findEdges({ corners, mate, pointOf, spots, faces }: Mesh): Edges | null {
  const flats = new Groups(corners.length / 3), shells = new Groups(corners.length / 3), fans = new Groups(corners.length), lights = new Groups(corners.length), hard: number[] = [];
  let hasHard = false;
  for (let side = 0; side < corners.length; side++) {
    const back = mate[side];
    if (back < side) continue;
    const s = Math.floor(side / 3), t = Math.floor(back / 3), turn = faces[s * 3] * faces[t * 3] + faces[s * 3 + 1] * faces[t * 3 + 1] + faces[s * 3 + 2] * faces[t * 3 + 2];
    shells.join(s, t);
    fans.join(side, after(back)); fans.join(after(side), back);
    if (turn > FLAT) flats.join(s, t);
    if (turn > HARD) { lights.join(side, after(back)); lights.join(after(side), back); continue; }
    hasHard = true;
    const apex = pointOf[after(after(back))] * 3, from = pointOf[side] * 3;
    const above = faces[s * 3] * (spots[apex] - spots[from]) + faces[s * 3 + 1] * (spots[apex + 1] - spots[from + 1]) + faces[s * 3 + 2] * (spots[apex + 2] - spots[from + 2]);
    if (above < 0 && turn > SHEET) hard.push(side);
  }
  return hasHard ? { hard, flats: flats.named(), shells: shells.named(), fans: fans.named(), lights: lights.named() } : null;
}

interface Cut {
  /** The first side of each edge that becomes a slant. */
  slants: number[];
  /** Of each corner: the side of its fan, between two slants, with which it moves. */
  sides: Int32Array;
  /** By the name of a side: where its corner goes for each unit of width. */
  moves: Float64Array;
  /** By the name of a fan: how wide the slants are there. */
  widths: Float64Array;
}

/** Into the triangle of this side, at right angles to it, one long. */
function inwards({ spots, pointOf, faces }: Mesh, side: number, to: Float64Array): void {
  const t = Math.floor(side / 3) * 3, a = pointOf[side] * 3, b = pointOf[after(side)] * 3, c = pointOf[after(after(side))] * 3;
  const ex = spots[b] - spots[a], ey = spots[b + 1] - spots[a + 1], ez = spots[b + 2] - spots[a + 2];
  const x = faces[t + 1] * ez - faces[t + 2] * ey, y = faces[t + 2] * ex - faces[t] * ez, z = faces[t] * ey - faces[t + 1] * ex;
  const size = (x * (spots[c] - spots[a]) + y * (spots[c + 1] - spots[a + 1]) + z * (spots[c + 2] - spots[a + 2]) < 0 ? -1 : 1) * Math.sqrt(x * x + y * y + z * z);
  to[0] = x / size; to[1] = y / size; to[2] = z / size;
}

function cutEdges({ parts }: Shape, mesh: Mesh, { hard, flats, fans }: Edges, rims: Rims, isHeld: Uint8Array, standOf: (part: number) => Stand): Cut {
  const { corners, mate, pointOf, spots, faces, areas } = mesh, count = corners.length, way = new Float64Array(3);
  // The triangles of each flat side, as a chain
  const firstOf = new Int32Array(areas.length).fill(NONE), nextOf = new Int32Array(areas.length);
  for (let t = 0; t < areas.length; t++) { nextOf[t] = firstOf[flats[t]]; firstOf[flats[t]] = t; }
  /** How far the flat side goes on from this edge. */
  const depth = (side: number): number => {
    inwards(mesh, side, way);
    const from = pointOf[side] * 3, start = way[0] * spots[from] + way[1] * spots[from + 1] + way[2] * spots[from + 2];
    let most = 0;
    for (let t = firstOf[flats[Math.floor(side / 3)]]; t !== NONE; t = nextOf[t]) for (let k = 0; k < 3; k++) {
      const p = pointOf[t * 3 + k] * 3;
      most = Math.max(most, way[0] * spots[p] + way[1] * spots[p + 1] + way[2] * spots[p + 2] - start);
    }
    return most;
  };

  const slants: number[] = [], isSlant = new Uint8Array(count), widths = new Float64Array(count);
  for (const side of hard) {
    const a = pointOf[side] * 3, b = pointOf[after(side)] * 3, part = parts[corners[side] * 4];
    let width = Math.min(standOf(part).width, depth(side) * SHARE, depth(mate[side]) * SHARE);
    if (width >= LEAST) width = Math.min(width, NEXT * rims.beside(part, spots[a], spots[a + 1], spots[a + 2], spots[b], spots[b + 1], spots[b + 2], width / NEXT));
    if (width < LEAST) continue;
    isSlant[side] = isSlant[mate[side]] = 1;
    slants.push(side);
    for (const end of [side, after(side)]) { const fan = fans[end]; widths[fan] = widths[fan] ? Math.min(widths[fan], width) : width; }
  }

  const groups = new Groups(count);
  for (let side = 0; side < count; side++) {
    const back = mate[side];
    if (back < side || isSlant[side]) continue;
    groups.join(side, after(back)); groups.join(after(side), back);
  }
  const sides = groups.named();
  for (let corner = 0; corner < count; corner++) if (isHeld[pointOf[corner]]) widths[fans[corner]] = 0;
  // A single slant at a corner does not part anything: there it runs out
  for (const slant of slants) {
    if (sides[slant] === sides[after(mate[slant])]) widths[fans[slant]] = 0;
    if (sides[after(slant)] === sides[mate[slant]]) widths[fans[after(slant)]] = 0;
  }

  // What each side asks of its move: to stay in its triangles, and along the rim of an open shape, and to go away from its slants
  const sums = new Float64Array(count * 9), moves = new Float64Array(count * 3);
  const ask = (corner: number, x: number, y: number, z: number, strength: number, wanted: number): void => {
    if (!widths[fans[corner]]) return;
    const at = sides[corner] * 9;
    sums[at] += strength * x * x; sums[at + 1] += strength * x * y; sums[at + 2] += strength * x * z; sums[at + 3] += strength * y * y; sums[at + 4] += strength * y * z; sums[at + 5] += strength * z * z;
    sums[at + 6] += x * wanted; sums[at + 7] += y * wanted; sums[at + 8] += z * wanted;
  };
  for (let side = 0; side < count; side++) {
    const t = side - side % 3;
    if (areas[t / 3] === 0) continue;
    ask(side, faces[t], faces[t + 1], faces[t + 2], 100, 0);
    if (!isSlant[side] && mate[side] !== NONE || !widths[fans[side]] && !widths[fans[after(side)]]) continue;
    inwards(mesh, side, way);
    for (const corner of [side, after(side)]) ask(corner, way[0], way[1], way[2], isSlant[side] ? 1 : 100, isSlant[side]);
  }
  for (let side = 0; side < count; side++) if (sides[side] === side && widths[fans[side]]) solve(sums, side * 9, moves, side * 3);
  return { slants, sides, moves, widths };
}

/** The place that fits best what was asked of it, and among equals the nearest. */
function solve(sums: Float64Array, at: number, moves: Float64Array, to: number): void {
  const a = sums[at] + 1e-3, b = sums[at + 1], c = sums[at + 2], d = sums[at + 3] + 1e-3, e = sums[at + 4], f = sums[at + 5] + 1e-3, x = sums[at + 6], y = sums[at + 7], z = sums[at + 8];
  const p = d * f - e * e, q = c * e - b * f, r = b * e - c * d, under = a * p + b * q + c * r;
  const mx = (p * x + q * y + r * z) / under, my = (q * x + (a * f - c * c) * y + (b * c - a * e) * z) / under, mz = (r * x + (b * c - a * e) * y + (a * d - b * b) * z) / under;
  const share = Math.min(1, POINTED / Math.hypot(mx, my, mz));
  moves[to] = mx * share; moves[to + 1] = my * share; moves[to + 2] = mz * share;
}

/** Makes slants narrower where a triangle would turn over or nearly vanish. */
function settle({ corners, pointOf, spots, areas }: Mesh, fans: Int32Array, { sides, moves, widths }: Cut): void {
  const placed = new Float64Array(9);
  for (let round = 0, isSettled = false; !isSettled; round++) {
    isSettled = true;
    for (let t = 0; t < corners.length; t += 3) {
      if (areas[t / 3] === 0 || !widths[fans[t]] && !widths[fans[t + 1]] && !widths[fans[t + 2]]) continue;
      for (let k = 0; k < 9; k++) { const corner = t + Math.floor(k / 3); placed[k] = spots[pointOf[corner] * 3 + k % 3] + moves[sides[corner] * 3 + k % 3] * widths[fans[corner]]; }
      const ux = placed[3] - placed[0], uy = placed[4] - placed[1], uz = placed[5] - placed[2], vx = placed[6] - placed[0], vy = placed[7] - placed[1], vz = placed[8] - placed[2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, size = Math.sqrt(x * x + y * y + z * z);
      const a = pointOf[t] * 3, b = pointOf[t + 1] * 3, c = pointOf[t + 2] * 3, bx = spots[b] - spots[a], by = spots[b + 1] - spots[a + 1], bz = spots[b + 2] - spots[a + 2], cx = spots[c] - spots[a], cy = spots[c + 1] - spots[a + 1], cz = spots[c + 2] - spots[a + 2];
      const turn = ((by * cz - bz * cy) * x + (bz * cx - bx * cz) * y + (bx * cy - by * cx) * z) / areas[t / 3];
      if (turn > size * KEPT_TURN && size > areas[t / 3] * KEPT_AREA) continue;
      isSettled = false;
      for (let k = 0; k < 3; k++) widths[fans[t + k]] = round < HALVINGS ? widths[fans[t + k]] / 2 : 0;
    }
  }
}

/** A new corner, and by what it is known again. */
interface Made { side: number; light: number; isSlant: boolean; u: number; v: number; corner: number }

function build({ positions, normals, uvs, parts }: Shape, mesh: Mesh, { flats, shells, fans, lights }: Edges, { slants, sides, moves, widths }: Cut, standOf: (part: number) => Stand, mark: number, out: number[]): void {
  const { corners, mate, pointOf, spots, firsts, faces, areas } = mesh, count = corners.length;
  const flatAreas = new Float64Array(areas.length);
  for (let t = 0; t < areas.length; t++) flatAreas[flats[t]] += areas[t];
  // What has no slant at all, a thin plate or a sheet, keeps the light of the file
  const hasSlant = new Uint8Array(areas.length);
  for (const slant of slants) if (widths[fans[slant]] || widths[fans[after(slant)]]) hasSlant[shells[Math.floor(slant / 3)]] = 1;
  // The direction of each side in the light: its flat pieces count by their size. A fan without a hard edge keeps that of the file
  const sums = new Float64Array(count * 3), lightOf = new Int32Array(count).fill(NONE), isMixed = new Uint8Array(count);
  for (let corner = 0; corner < count; corner++) {
    const t = corner - corner % 3;
    if (areas[t / 3] === 0) continue;
    const light = lights[corner], fan = fans[corner], weight = flatAreas[flats[t / 3]] * angleAt(spots, pointOf[corner] * 3, pointOf[after(corner)] * 3, pointOf[after(after(corner))] * 3);
    if (lightOf[fan] === NONE) lightOf[fan] = light; else if (lightOf[fan] !== light) isMixed[fan] = hasSlant[shells[t / 3]];
    for (let k = 0; k < 3; k++) sums[light * 3 + k] += faces[t + k] * weight;
  }

  const backs = new Map<number, number[]>(), backOf = (part: number): number[] => { let back = backs.get(part); if (!back) backs.set(part, back = inverse(standOf(part).matrix)); return back; };
  const made = new Map<number, Made[]>(), isMoved = (corner: number): boolean => widths[fans[corner]] > 0;
  /** A corner where that of `at` goes, lit as its side, with the picture of `source`: on its own side that stays where it lies, on a slant it ends where it ended. */
  const cornerAt = (at: number, source: number, isSlant: boolean): number => {
    const old = corners[source], width = widths[fans[at]], isLit = isMixed[fans[at]] === 1;
    if (!isSlant && !width && !isLit) return old;
    const side = sides[at], light = lights[at], x = moves[side * 3] * width, y = moves[side * 3 + 1] * width, z = moves[side * 3 + 2] * width;
    let u = uvs[old * 2], v = uvs[old * 2 + 1];
    if (width && !isSlant) {
      // How far along the two edges of its triangle the new place is
      const b = after(source), c = after(b), a = pointOf[source] * 3, pb = pointOf[b] * 3, pc = pointOf[c] * 3;
      const ux = spots[pb] - spots[a], uy = spots[pb + 1] - spots[a + 1], uz = spots[pb + 2] - spots[a + 2], vx = spots[pc] - spots[a], vy = spots[pc + 1] - spots[a + 1], vz = spots[pc + 2] - spots[a + 2];
      const uu = ux * ux + uy * uy + uz * uz, vv = vx * vx + vy * vy + vz * vz, uv = ux * vx + uy * vy + uz * vz, pu = x * ux + y * uy + z * uz, pv = x * vx + y * vy + z * vz, under = uu * vv - uv * uv;
      const s = (pu * vv - pv * uv) / under, r = (pv * uu - pu * uv) / under, ob = corners[b] * 2, oc = corners[c] * 2, u0 = u, v0 = v;
      u += s * (uvs[ob] - u0) + r * (uvs[oc] - u0);
      v += s * (uvs[ob + 1] - v0) + r * (uvs[oc + 1] - v0);
    }
    let list = made.get(old);
    if (!list) made.set(old, list = []);
    for (const each of list) if (each.side === side && each.light === light && each.isSlant === isSlant && Math.abs(each.u - u) < 5e-4 && Math.abs(each.v - v) < 5e-4) return each.corner;
    const corner = positions.length / 3, back = backOf(parts[old * 4]), from = (width ? firsts[pointOf[at]] : corners[at]) * 3;
    positions.push(positions[from] + back[0] * x + back[3] * y + back[6] * z, positions[from + 1] + back[1] * x + back[4] * y + back[7] * z, positions[from + 2] + back[2] * x + back[5] * y + back[8] * z);
    if (isLit) {
      const nx = sums[light * 3], ny = sums[light * 3 + 1], nz = sums[light * 3 + 2], size = back[9] / (Math.hypot(nx, ny, nz) || 1);
      normals.push((back[0] * nx + back[3] * ny + back[6] * nz) * size, (back[1] * nx + back[4] * ny + back[7] * nz) * size, (back[2] * nx + back[5] * ny + back[8] * nz) * size);
    } else normals.push(normals[old * 3], normals[old * 3 + 1], normals[old * 3 + 2]);
    uvs.push(u, v);
    parts.push(parts[old * 4], parts[old * 4 + 1], parts[old * 4 + 2], parts[old * 4 + 3] + (isSlant ? mark : 0));
    list.push({ side, light, isSlant, u, v, corner });
    return corner;
  };

  for (let t = 0; t < count; t += 3) {
    if (areas[t / 3] > 0) out.push(cornerAt(t, t, false), cornerAt(t + 1, t + 1, false), cornerAt(t + 2, t + 2, false));
    // A needle between three points closes a seam, and those stay
    else if (pointOf[t] !== pointOf[t + 1] && pointOf[t + 1] !== pointOf[t + 2] && pointOf[t + 2] !== pointOf[t]) out.push(corners[t], corners[t + 1], corners[t + 2]);
  }
  /** From a side of a fan over the end of a slant to the next side. */
  const next = new Map<number, { from: number; to: number }>();
  for (const slant of slants) {
    // The larger side lends the picture
    const a = flatAreas[flats[Math.floor(slant / 3)]] >= flatAreas[flats[Math.floor(mate[slant] / 3)]] ? slant : mate[slant], b = after(a), b2 = mate[a], a2 = after(b2);
    if (!isMoved(a) && !isMoved(b)) continue;
    const A = cornerAt(a, a, false), B = cornerAt(b, b, false), A2 = cornerAt(a2, a, true), B2 = cornerAt(b2, b, true);
    if (isMoved(a)) { out.push(B, A, A2); next.set(sides[a2], { from: a2, to: a }); }
    if (isMoved(b)) { out.push(B, A2, B2); next.set(sides[b], { from: b, to: b2 }); }
  }
  for (const round of roundsOf(next, sides)) {
    const first = cornerAt(round[0], round[0], false), rest = round.slice(1).map(corner => cornerAt(corner, round[0], true));
    for (let i = 1; i < rest.length; i++) out.push(first, rest[i - 1], rest[i]);
  }
}

/** Where three or more slants meet, or two at the rim of an open shape, their ends leave a hole: its corners, one after the other. */
function roundsOf(next: ReadonlyMap<number, { from: number; to: number }>, sides: Int32Array): number[][] {
  const reached = new Set<number>(), done = new Set<number>(), rounds: number[][] = [];
  for (const { to } of next.values()) reached.add(sides[to]);
  const follow = (start: number): void => {
    const round: number[] = [];
    for (let side = start, link = next.get(side); link && !done.has(side); link = next.get(side)) {
      done.add(side);
      if (!round.length) round.push(link.from);
      side = sides[link.to];
      if (side !== start) round.push(link.to);
    }
    if (round.length > 2) rounds.push(round);
  };
  // First those that begin at a rim, then the closed ones
  for (const side of next.keys()) if (!reached.has(side)) follow(side);
  for (const side of next.keys()) follow(side);
  return rounds;
}

/** Corners on a seam stay: where an open edge lies along another one that has other corners, or has a corner next to its own. */
function holdSeams({ parts }: Shape, mesh: Mesh, isHeld: Uint8Array): void {
  const { pointOf, spots, corners } = mesh, byPart = new Map<number, number[]>();
  for (const side of mesh.rims()) {
    const part = parts[corners[side] * 4], list = byPart.get(part);
    if (list) list.push(side); else byPart.set(part, [side]);
  }
  for (const open of byPart.values()) {
    const ends = Int32Array.from(new Set(open.flatMap(side => [pointOf[side], pointOf[after(side)]]))), places = Float64Array.from(ends, point => spots[point * 3]);
    for (const side of open) {
      const from = pointOf[side], to = pointOf[after(side)], a = from * 3, b = to * 3, ax = spots[a], ay = spots[a + 1], az = spots[a + 2], wx = spots[b] - ax, wy = spots[b + 1] - ay, wz = spots[b + 2] - az, length = Math.sqrt(wx * wx + wy * wy + wz * wz);
      const left = Math.min(0, wx) + ax - SEAM, right = Math.max(0, wx) + ax + SEAM;
      for (let i = 0; i < ends.length; i++) {
        if (places[i] < left || places[i] > right) continue;
        const point = ends[i], x = places[i] - ax, y = spots[point * 3 + 1] - ay, z = spots[point * 3 + 2] - az, along = (x * wx + y * wy + z * wz) / length;
        if (along < -SEAM || along > length + SEAM || x * x + y * y + z * z - along * along > SEAM * SEAM || point === from || point === to) continue;
        isHeld[point] = isHeld[from] = isHeld[to] = 1;
      }
    }
  }
}

function angleAt(spots: readonly number[], a: number, b: number, c: number): number {
  const ux = spots[b] - spots[a], uy = spots[b + 1] - spots[a + 1], uz = spots[b + 2] - spots[a + 2], vx = spots[c] - spots[a], vy = spots[c + 1] - spots[a + 1], vz = spots[c + 2] - spots[a + 2];
  const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
  return Math.atan2(Math.sqrt(x * x + y * y + z * z), ux * vx + uy * vy + uz * vz);
}

/** Back from the whole model to the units of a part, by columns, turning and stretching alone; and last how large its units are. */
function inverse(m: Matrix): number[] {
  const under = determinant(m);
  return [
    (m[5] * m[10] - m[6] * m[9]) / under, (m[2] * m[9] - m[1] * m[10]) / under, (m[1] * m[6] - m[2] * m[5]) / under,
    (m[6] * m[8] - m[4] * m[10]) / under, (m[0] * m[10] - m[2] * m[8]) / under, (m[2] * m[4] - m[0] * m[6]) / under,
    (m[4] * m[9] - m[5] * m[8]) / under, (m[1] * m[8] - m[0] * m[9]) / under, (m[0] * m[5] - m[1] * m[4]) / under,
    Math.cbrt(Math.abs(under)),
  ];
}
