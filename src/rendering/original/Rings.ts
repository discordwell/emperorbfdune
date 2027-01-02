import { dot, sub, unit, type V } from './Vectors';

/**
 * Finds pipes, chimneys and barrels by their form alone: sides in a row, each turned against the one before by about as much and
 * about as wide, all the way round or round a corner. Round.ts goes by the directions of light in the file, and at a lid those say
 * nothing: there they lean half to the lid.
 *
 * Five sides and more are never a box. Four are one, unless they are long and narrow and their picture runs on from side to side:
 * who paints a box begins anew on each of its sides, who paints a pipe wraps it.
 */
export interface Side {
  /** Places of its corners, and where its picture has them: two numbers each. */
  points: readonly number[];
  picture: readonly number[];
  /** Outwards, one long. */
  face: V;
}

/** An edge from place to place that is bent, with the direction outwards at both ends. */
export interface Bend { from: number; to: number; a: V; b: V }

const cosine = (degrees: number): number => Math.cos(degrees * Math.PI / 180);
/** What turns by less is one flat side; the edges along a pipe turn by this much at least and at most. */
const FLAT = cosine(3), LEAST_TURN = cosine(20), MOST_TURN = cosine(76), BOX_TURN = cosine(96);
/** From edge to edge the turn differs by less than this, in radians; edges along a pipe are so nearly parallel, as a cosine, and lie so far beside each other. */
const EVEN = 0.25, PARALLEL = 0.88, BESIDE = 0.6;
/** The widest side is at most so many times the narrowest. */
const LIKE = 2.2;
/** Four sides: so many times as long as wide at least, in units of the model at most so wide, and the picture runs on over so many of the four edges. */
const LONG = 2.4, WIDEST = 16, WRAPPED = 3;
/** A corner is round if it is made of two sides or more. */
const CORNER_EDGES = 3;

interface Edge { a: number; b: number; s: number; t: number; turn: number; isPipe: boolean }

const size = (a: V): number => Math.hypot(a[0], a[1], a[2]);

/** `isHeld`: whether something else ends along the edge between two places, so that it must stay. */
export function findBends(places: readonly V[], sides: readonly Side[], scale: number, isHeld: (from: V, to: V) => boolean): Bend[] {
  const edges = new Map<number, number[]>(), count = places.length;
  sides.forEach(({ points }, t) => {
    for (let k = 0; k < 3; k++) {
      const a = points[k], b = points[(k + 1) % 3], key = Math.min(a, b) * count + Math.max(a, b), list = edges.get(key);
      if (list) list.push(t); else edges.set(key, [t]);
    }
  });

  // Triangles in one plane are one side of the pipe
  const above = sides.map((_, i) => i);
  const plane = (i: number): number => { while (above[i] !== i) i = above[i] = above[above[i]]; return i; };
  const along: Edge[] = [];
  for (const [key, list] of edges) {
    if (list.length !== 2) continue;
    const [s, t] = list, turn = dot(sides[s].face, sides[t].face), a = Math.floor(key / count), b = key % count;
    if (turn > FLAT) { above[plane(s)] = plane(t); continue; }
    if (turn > LEAST_TURN || turn < BOX_TURN) continue;
    const apex = sides[t].points.find(point => point !== a && point !== b)!;
    if (dot(sides[s].face, sub(places[apex], places[a])) < 0) along.push({ a, b, s, t, turn: Math.acos(turn), isPipe: turn > MOST_TURN });
  }
  if (along.length < CORNER_EDGES) return [];
  const byPlane = new Map<number, Edge[]>();
  for (const edge of along) for (const at of [plane(edge.s), plane(edge.t)]) { const list = byPlane.get(at); if (list) list.push(edge); else byPlane.set(at, [edge]); }

  /** The edge on the other side of this side of the pipe. */
  const across = (at: number, edge: Edge): Edge | null => {
    const from = places[edge.a], way = sub(places[edge.b], from), length = size(way);
    let best: Edge | null = null, most = PARALLEL;
    for (const other of byPlane.get(at)!) {
      if (other === edge || Math.abs(other.turn - edge.turn) > EVEN || other.a === edge.a || other.a === edge.b || other.b === edge.a || other.b === edge.b) continue;
      const a = places[other.a], b = places[other.b], parallel = Math.abs(dot(way, sub(b, a))) / length / size(sub(b, a));
      if (parallel <= most) continue;
      const begins = dot(sub(a, from), way) / length ** 2, ends = dot(sub(b, from), way) / length ** 2;
      if (Math.min(1, Math.max(begins, ends)) - Math.max(0, Math.min(begins, ends)) < BESIDE || Math.abs(ends - begins) > 1 / BESIDE) continue;
      most = parallel;
      best = other;
    }
    return best;
  };
  const beyond = (at: number, { s, t }: Edge): number => plane(s) === at ? plane(t) : plane(s);

  const bends = new Map<number, Bend>(), done = new Set<Edge>();
  for (const first of along) {
    if (done.has(first)) continue;
    // One way round, and if that does not lead back to the first edge, also the other way
    const ring = [first];
    let isClosed = false;
    for (const isForth of [true, false]) {
      for (let at = plane(isForth ? first.t : first.s), edge = first; !isClosed;) {
        const next = across(at, edge);
        if (next === first && ring.length > 2) isClosed = true;
        if (!next || ring.includes(next)) break;
        if (isForth) ring.push(next); else ring.unshift(next);
        at = beyond(at, next);
        edge = next;
      }
    }
    for (const edge of ring) done.add(edge);
    if (ring.length < (isClosed ? 4 : CORNER_EDGES)) continue;

    // All in one direction: the two rows of ends
    const rows: [number[], number[]] = [[], []];
    let way: V = [0, 0, 0];
    for (const { a, b } of ring) {
      const own = sub(places[b], places[a]), isSame = dot(own, way) >= 0;
      rows[0].push(isSame ? a : b); rows[1].push(isSame ? b : a);
      way = isSame ? own : [-own[0], -own[1], -own[2]];
    }
    const steps = isClosed ? ring.length : ring.length - 1, widths = ring.slice(0, steps).map((_, i) => {
      const j = (i + 1) % ring.length, middle = (k: number): V => [0, 1, 2].map(axis => (places[rows[0][k]][axis] + places[rows[1][k]][axis]) / 2) as V;
      return size(sub(middle(i), middle(j)));
    });
    const widest = Math.max(...widths);
    if (widest > LIKE * Math.min(...widths)) continue;
    if (ring.length === 4 && isClosed ? !isWrapped(ring, sides, size(way), widest, scale) : ring.some(edge => !edge.isPipe)) continue;
    const found = rows.flatMap(row => bendsOf(row, isClosed, places));
    if (found.some(({ from, to }) => isHeld(places[from], places[to]))) continue;
    for (const { from, to, a, b } of found) {
      const key = Math.min(from, to) * count + Math.max(from, to);
      if (edges.has(key) && !bends.has(key)) bends.set(key, from < to ? { from, to, a, b } : { from: to, to: from, a: b, b: a });
    }
  }
  return [...bends.values()];
}

function isWrapped(ring: readonly Edge[], sides: readonly Side[], length: number, width: number, scale: number): boolean {
  if (length < LONG * width || width * scale > WIDEST) return false;
  const pictureAt = (side: number, point: number): readonly number[] => { const k = sides[side].points.indexOf(point); return sides[side].picture.slice(k * 2, k * 2 + 2); };
  const isSame = ([u, v]: readonly number[], [u2, v2]: readonly number[]): boolean => Math.abs(u - u2) < 0.02 && Math.abs(v - v2) < 0.02;
  // A beam has one and the same strip of a picture on two of its sides, without any width
  const hasWidth = (side: number): boolean => { const [u, v, u2, v2, u3, v3] = sides[side].picture; return Math.abs((u2 - u) * (v3 - v) - (u3 - u) * (v2 - v)) > 5e-4; };
  return ring.every(({ s, t }) => hasWidth(s) && hasWidth(t)) && ring.filter(({ a, b, s, t }) => isSame(pictureAt(s, a), pictureAt(t, a)) && isSame(pictureAt(s, b), pictureAt(t, b))).length >= WRAPPED;
}

/** Outwards at each corner of a row: between its two neighbours, and at the ends of a row that does not close as the next one leans. */
function bendsOf(row: readonly number[], isClosed: boolean, places: readonly V[]): Bend[] {
  const count = row.length, steps = isClosed ? count : count - 1;
  // A cone runs out in one point
  for (let i = 0; i < steps; i++) if (row[i] === row[(i + 1) % count]) return [];
  const ahead = (i: number): V => unit(sub(places[row[(i + 1) % count]], places[row[i]]));
  const outwards: V[] = row.map((_, i) => {
    if (!isClosed && (i === 0 || i === count - 1)) return [0, 0, 0];
    const a = ahead((i + count - 1) % count), b = ahead(i);
    return unit(sub(a, b));
  });
  if (!isClosed) for (const [end, beside, way] of [[0, 1, ahead(0)], [count - 1, count - 2, ahead(count - 2)]] as const) {
    const lean = dot(outwards[beside], way), [x, y, z] = outwards[beside];
    outwards[end] = [x - 2 * lean * way[0], y - 2 * lean * way[1], z - 2 * lean * way[2]];
  }
  return Array.from({ length: steps }, (_, i) => ({ from: row[i], to: row[(i + 1) % count], a: outwards[i], b: outwards[(i + 1) % count] }));
}
