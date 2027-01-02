import { findBends, type Side as RingSide } from './Rings';
import { add, cross, dot, sub, unit, type V } from './Vectors';

/**
 * Makes round what the makers meant to be round: barrels, wheels, domes, helmets. Each corner in their files has a direction by
 * which light falls on it. Where that turns along an edge they wanted a curve there and had no triangles to spare. Such an edge
 * is bent to the curve and cut in half, once or twice, and the triangles at it with it. Everything comes from the player's file.
 *
 * What stays as it is: edges whose two sides have directions of their own, corners of boxes, and a flat wall that ends at a bevel:
 * behind the end of an edge that is part of a curve comes another one, about as long and hardly turned.
 * Nothing gets larger: corners go inwards by half of what the middles of the edges come out.
 */
export interface Shape {
  /** Three numbers a corner; `uvs` two, `parts` four. New corners are added behind. */
  positions: number[];
  normals: number[];
  uvs: number[];
  parts: number[];
}

/** An edge turns at most so far from end to end, and its two sides against each other: six sides make a wheel, four a box. */
const MOST_TURN = Math.cos(66 * Math.PI / 180);
/** Below this nothing is bent: cosine of 4 degrees. */
const LEAST_TURN = Math.cos(4 * Math.PI / 180);
/** One end bends at most so much more than the other. */
const UNEVEN = 2.2;
/** The next edge of a curve is at most so many times as long or as short, and turns by less than 72 degrees. */
const LIKE = 3, GOES_ON = Math.cos(72 * Math.PI / 180);
/** A curve that stands out less than this, in units of the model, is not cut further. At the usual distance a unit is 1.3 pixels of 1080 lines. */
const FLAT = 0.06;
const CUTS = 2;
/** Two triangles that turn by less, as a cosine, are one side of a pipe. */
const ONE_PLANE = Math.cos(8 * Math.PI / 180);
/** What only its form says is round stands out at most so far from the straight edge, in units of the model; less if it has fewer than eight sides: a house with six walls keeps them. */
const LARGEST = 3, LARGEST_OF_FEW = 2.2, EIGHT_SIDES = Math.cos(47 * Math.PI / 180);

/** One number for two places or corners, whichever comes first. */
const PAIR = 2 ** 26;
const edgeKey = (a: number, b: number): number => a < b ? a * PAIR + b : b * PAIR + a;

/** A bent edge from one place to another, with the direction of the surface at both. */
interface Curve { from: number; to: number; a: V; b: V }

/** How far the middle of the curve stands out from the middle of the edge. */
function bulge({ a, b }: Curve, p: V, q: V): V {
  const way = sub(q, p), first = dot(way, a), second = -dot(way, b);
  return [0, 1, 2].map(k => -(first * a[k] + second * b[k]) / 8) as V;
}

/** The lists of triangles as they came in, or null where nothing is round. */
export interface Rounded {
  /** What the directions of light in the file say. */
  round: number[][] | null;
  /** And what is a pipe by its form alone (Rings.ts). */
  rounder: number[][] | null;
}

/** How a part stands in the whole model. */
export interface Frame {
  /** How large one of its units is there. */
  scaleOf(part: number): number;
  /** Whether something else ends along the edge between these two places of it. */
  isHeld(part: number, from: V, to: V): boolean;
  /** A bent edge is cut at most so many times, each time into two. */
  cuts?: number;
}

/** `triangles`: lists of corners, each list stays one. */
export function roundShape(shape: Shape, triangles: readonly (readonly number[])[], isStiff: (part: number) => boolean, frame: Frame): Rounded {
  const { positions, normals, uvs, parts } = shape;
  const at = (list: number[], i: number): V => [list[i * 3], list[i * 3 + 1], list[i * 3 + 2]];

  // Corners at one place of one part are one point, whatever their picture and their light
  const places: V[] = [], placeOf = new Map<number, number>(), known = new Map<string, number>();
  const pointOf = (corner: number): number => {
    let place = placeOf.get(corner);
    if (place !== undefined) return place;
    const p = at(positions, corner), key = `${parts[corner * 4]} ${p.map(x => Math.round(x * 256)).join(' ')}`;
    place = known.get(key);
    if (place === undefined) { known.set(key, place = places.length); places.push(p); }
    placeOf.set(corner, place);
    return place;
  };

  interface Side { a: V; b: V; face: V }
  const sides = new Map<number, Side[]>(), byPart = new Map<number, RingSide[]>();
  const all = triangles.flat();
  for (let i = 0; i < all.length; i += 3) {
    if (!isStiff(parts[all[i] * 4])) continue;
    const corners = [all[i], all[i + 1], all[i + 2]], points = corners.map(pointOf), [p, q, r] = points.map(point => places[point]);
    const face = unit(cross(sub(q, p), sub(r, p)));
    if (dot(face, face) > 0.5) {
      const part = parts[all[i] * 4], list = byPart.get(part) ?? [];
      list.push({ points, picture: corners.flatMap(c => [uvs[c * 2], uvs[c * 2 + 1]]), face: [-face[0], -face[1], -face[2]] });
      byPart.set(part, list);
    }
    for (let k = 0; k < 3; k++) {
      const m = k === 2 ? 0 : k + 1, isForth = points[k] < points[m], key = edgeKey(points[k], points[m]);
      const a = unit(at(normals, corners[k])), b = unit(at(normals, corners[m]));
      const list = sides.get(key) ?? [];
      list.push(isForth ? { a, b, face } : { a: b, b: a, face });
      sides.set(key, list);
    }
  }

  const curves = new Map<number, Curve>();
  for (const [key, list] of sides) {
    const from = Math.floor(key / PAIR), to = key % PAIR, p = places[from], q = places[to];
    const length = Math.hypot(...sub(q, p));
    if (from === to || length < 1e-4) continue;
    // A lid at the end of a barrel is flat and follows the barrel. Two curves that differ leave the edge straight.
    const turning = list.filter(({ a, b }) => dot(a, b) < LEAST_TURN);
    if (!turning.length) continue;
    const { a, b } = turning[0];
    if (turning.some(other => dot(other.a, a) < 0.995 || dot(other.b, b) < 0.995) || dot(a, b) < MOST_TURN) continue;
    if (turning.length > 1 && dot(turning[0].face, turning[1].face) < MOST_TURN) continue;
    const way = sub(q, p), first = -dot(way, a) / length, second = dot(way, b) / length;
    // Both ends lean outwards, or both inwards, and about as much
    if (first * second <= 0 || Math.max(first / second, second / first) > UNEVEN) continue;
    const curve = { from, to, a, b };
    if (Math.hypot(...bulge(curve, p, q)) < FLAT) continue;
    curves.set(key, curve);
  }
  keepWhatGoesOn(curves, places);
  const more = new Map(curves);
  for (const [part, list] of byPart) for (const bend of findBends(places, list, frame.scaleOf(part), (from, to) => frame.isHeld(part, from, to))) {
    const key = edgeKey(bend.from, bend.to);
    const out = Math.hypot(...bulge(bend, places[bend.from], places[bend.to]));
    if (!more.has(key) && out >= FLAT && out * frame.scaleOf(part) <= (dot(bend.a, bend.b) > EIGHT_SIDES ? LARGEST : LARGEST_OF_FEW)) more.set(key, bend);
  }
  return { round: curves.size ? bend(curves, false) : null, rounder: more.size ? bend(more, true) : null };

  /** `inStrips`: a side of a pipe that is bent at both ends becomes a row of narrow sides. Cut triangle by triangle it would be two fans, and one sees their seam in the light. */
  function bend(curves: Map<number, Curve>, inStrips: boolean): number[][] {
    const inwards = new Map<number, { sum: V; count: number }>();
    for (const curve of curves.values()) {
      const out = bulge(curve, places[curve.from], places[curve.to]), most = Math.hypot(...out);
      for (const [place, normal] of [[curve.from, curve.a], [curve.to, curve.b]] as const) {
        const each = inwards.get(place) ?? { sum: [0, 0, 0], count: 0 };
        each.sum = add(each.sum, normal, -Math.sign(dot(out, normal)) * most / 2);
        each.count++;
        inwards.set(place, each);
      }
    }
    const moved = places.map((place, i) => { const each = inwards.get(i); return each ? add(place, each.sum, 1 / each.count) : place; });

    const copies = new Map<number, number>();
    const corner = (p: V, n: V, u: number, v: number, like: number): number => {
      positions.push(...p); normals.push(...n); uvs.push(u, v);
      parts.push(parts[like * 4], parts[like * 4 + 1], parts[like * 4 + 2], parts[like * 4 + 3]);
      return positions.length / 3 - 1;
    };
    const copied = (old: number): number => {
      const place = placeOf.get(old);
      if (place === undefined || !inwards.has(place)) return old;
      let made = copies.get(old);
      if (made === undefined) { copies.set(old, made = corner(moved[place], at(normals, old), uvs[old * 2], uvs[old * 2 + 1], old)); placeOf.set(made, place); }
      return made;
    };

    const middles = new Map<number, number>(), halves = new Map<number, number>();
    /** The point in the middle of a bent edge; the same for all triangles at it. */
    const middleOf = (key: number, curve: Curve): number => {
      let place = middles.get(key);
      if (place === undefined) {
        const p = moved[curve.from], q = moved[curve.to], n = unit(add(curve.a, curve.b));
        place = moved.push(add(add(p, q).map(x => x / 2) as V, bulge(curve, p, q))) - 1;
        middles.set(key, place);
        for (const half of [{ from: curve.from, to: place, a: curve.a, b: n }, { from: place, to: curve.to, a: n, b: curve.b }]) {
          if (Math.hypot(...bulge(half, moved[half.from], moved[half.to])) >= FLAT) curves.set(edgeKey(half.from, half.to), half.from < half.to ? half : { from: half.to, to: half.from, a: half.b, b: half.a });
        }
      }
      return place;
    };
    const cornerBetween = (a: number, b: number, place: number): number => {
      const key = edgeKey(a, b);
      let made = halves.get(key);
      if (made === undefined) {
        const n = unit(add(unit(at(normals, a)), unit(at(normals, b))));
        made = corner(moved[place], n, (uvs[a * 2] + uvs[b * 2]) / 2, (uvs[a * 2 + 1] + uvs[b * 2 + 1]) / 2, a);
        placeOf.set(made, place);
        halves.set(key, made);
      }
      return made;
    };
    const between = (a: number, b: number): number => {
      const key = edgeKey(placeOf.get(a) ?? -1, placeOf.get(b) ?? -1), curve = curves.get(key);
      return curve ? cornerBetween(a, b, middleOf(key, curve)) : -1;
    };
    const far = (i: number, j: number): number => Math.hypot(...sub(at(positions, i), at(positions, j)));
    const isBent = (a: number, b: number): boolean => curves.has(edgeKey(placeOf.get(a) ?? -1, placeOf.get(b) ?? -1));
    const cutEdge = (a: number, b: number, deep: number): number[] => { const middle = deep > 0 ? between(a, b) : -1; return middle < 0 ? [a, b] : [...cutEdge(a, middle, deep - 1), ...cutEdge(middle, b, deep - 1).slice(1)]; };
    const { cuts = CUTS } = frame;
    return triangles.map(list => {
      const out: number[] = [], own = list.map(copied), pairs = inStrips ? pairUp(own, isBent, corner => at(positions, corner)) : new Map<number, Pair>();
      for (let i = 0; i < own.length; i += 3) {
        const pair = pairs.get(i);
        if (!pair) cutTriangle(own.slice(i, i + 3), cuts, between, far, out);
        else if (pair.isFirst) strip(cutEdge(...pair.edge, cuts), cutEdge(...pair.other, cuts).reverse(), out);
      }
      return out;
    });
  }
}

/** Two triangles that make one side of a pipe, by where the first one begins in the list: the bent edge of each. */
interface Pair { edge: [number, number]; other: [number, number]; isFirst: boolean }

function pairUp(own: readonly number[], isBent: (a: number, b: number) => boolean, at: (corner: number) => V): Map<number, Pair> {
  const pairs = new Map<number, Pair>(), waiting = new Map<number, { i: number; edge: [number, number]; face: V }[]>();
  for (let i = 0; i < own.length; i += 3) {
    const bent = [0, 1, 2].filter(k => isBent(own[i + k], own[i + (k + 1) % 3]));
    if (bent.length !== 1) continue;
    const [a, b, c] = [0, 1, 2].map(k => own[i + (bent[0] + k) % 3]), edge: [number, number] = [a, b], face = unit(cross(sub(at(b), at(a)), sub(at(c), at(a))));
    // The seam between the two runs from the one's bent edge to the other's, and both lie in one plane
    for (const [from, to] of [[b, c], [c, a]]) {
      const key = edgeKey(from, to), list = waiting.get(key) ?? [], mate = list.find(each => !pairs.has(each.i) && dot(each.face, face) > ONE_PLANE && each.edge.includes(c) && !each.edge.includes(a) && !each.edge.includes(b));
      if (mate && !pairs.has(i)) { pairs.set(mate.i, { edge: mate.edge, other: edge, isFirst: true }); pairs.set(i, { edge, other: mate.edge, isFirst: false }); }
      list.push({ i, edge, face });
      waiting.set(key, list);
    }
  }
  return pairs;
}

/** Triangles between two rows of corners that run side by side. */
function strip(one: readonly number[], other: readonly number[], out: number[]): void {
  for (let i = 0, k = 0; i < one.length - 1 || k < other.length - 1;) {
    if ((i + 1) * (other.length - 1) <= (k + 1) * (one.length - 1)) out.push(one[i], one[++i], other[k]);
    else out.push(one[i], other[k + 1], other[k++]);
  }
}

/** Cuts a triangle where `between` has a corner on an edge, or -1 for none, and what comes out of it again, `deep` times in all. */
export function cutTriangle(corners: readonly number[], deep: number, between: (a: number, b: number) => number, far: (a: number, b: number) => number, out: number[]): void {
  const middles = corners.map((a, k) => deep > 0 ? between(a, corners[(k + 1) % 3]) : -1), count = middles.filter(each => each >= 0).length;
  if (!count) { out.push(...corners); return; }
  // Turned so that the first edge is cut, and with two of them the last one is not
  let start = middles.findIndex(each => each >= 0);
  if (count === 2) start = (middles.findIndex(each => each < 0) + 1) % 3;
  const [a, b, c] = [0, 1, 2].map(k => corners[(start + k) % 3]), [ab, bc, ca] = [0, 1, 2].map(k => middles[(start + k) % 3]);
  const pieces = count === 3 ? [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]
    : count === 1 ? [[a, ab, c], [ab, b, c]]
    : far(a, bc) < far(ab, c) ? [[ab, b, bc], [a, ab, bc], [a, bc, c]] : [[ab, b, bc], [a, ab, c], [ab, bc, c]];
  for (const piece of pieces) cutTriangle(piece, deep - 1, between, far, out);
}

/** Lets go of edges that are not part of a longer curve, until all that are left have one that goes on behind an end of theirs. */
function keepWhatGoesOn(curves: Map<number, Curve>, places: readonly V[]): void {
  for (let isSettled = false; !isSettled;) {
    isSettled = true;
    const at = new Map<number, { key: number; way: V; length: number }[]>();
    for (const [key, { from, to }] of curves) {
      const way = sub(places[to], places[from]), length = Math.hypot(...way), ahead = unit(way);
      for (const [place, out] of [[from, ahead], [to, ahead.map(x => -x) as V]] as const) at.set(place, [...at.get(place) ?? [], { key, way: out, length }]);
    }
    for (const [key, { from, to }] of curves) {
      const goesOn = [from, to].some(place => {
        const list = at.get(place)!, own = list.find(each => each.key === key)!;
        return list.some(each => each !== own && -dot(each.way, own.way) > GOES_ON && Math.max(each.length / own.length, own.length / each.length) < LIKE);
      });
      if (!goesOn) { curves.delete(key); isSettled = false; }
    }
  }
}
