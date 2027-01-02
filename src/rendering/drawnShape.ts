/**
 * The shape of a drawn map follows from what lies on its tiles, as on the makers' own maps: rock is a level plateau, sand
 * rises to it as a slope that one can drive up, and a cliff between them drops at once. Nobody has to draw heights; what the
 * player raises or lowers comes on top of it.
 */
export interface DrawnGround { width: number; height: number; /** OPEN, PLATEAU or WALL for each tile */ kinds: Uint8Array; /** What the player has added, 0 to 255 */ relief: Uint8Array }
export const OPEN = 0, PLATEAU = 1, WALL = 2;

/** Points on a side of a tile: the picture needs more than the corners, or a cliff one tile wide would be flat. */
export const FINE = 2;
/** World units: rock over sand, how far a wall stands over what is round it, and how much the player can add */
const HIGH = 6, CREST = 3.2, RELIEF = 12;
/** Tiles from the foot of a slope to its top */
const SLOPE = 6;

/** Always the same number from -1 to 1 for a point. */
export function roughness(x: number, z: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
}

/** Heights in world units at (width * FINE + 1) * (height * FINE + 1) points. */
export function shapeOf({ width, height, kinds, relief }: DrawnGround): Float32Array {
  const across = width * FINE + 1, down = height * FINE + 1, count = across * down;
  const kindAt = (tx: number, tz: number): number => tx < 0 || tz < 0 || tx >= width || tz >= height ? WALL : kinds[tz * width + tx];
  const isWall = (x: number, z: number): boolean => kindAt(Math.floor(x), Math.floor(z)) === WALL;

  // What meets in each point
  const touchesRock = new Uint8Array(count), touchesOpen = new Uint8Array(count);
  for (let tz = 0; tz < height; tz++) for (let tx = 0; tx < width; tx++) {
    const kind = kinds[tz * width + tx];
    if (kind === WALL) continue;
    for (let dz = 0; dz <= FINE; dz++) for (let dx = 0; dx <= FINE; dx++) {
      const i = (tz * FINE + dz) * across + tx * FINE + dx;
      touchesOpen[i] = 1;
      if (kind === PLATEAU) touchesRock[i] = 1;
    }
  }

  // The nearest rock for each open point, handed on from neighbour to neighbour and never through a wall
  const nearest = new Int32Array(count).fill(-1);
  const open: number[] = [];
  for (let i = 0; i < count; i++) if (touchesRock[i]) { nearest[i] = i; open.push(i); }
  const far = (i: number, from: number): number => Math.hypot(i % across - from % across, Math.floor(i / across) - Math.floor(from / across)) / FINE;
  for (let at = 0; at < open.length; at++) {
    const i = open[at], x = i % across, z = Math.floor(i / across);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if ((!dx && !dz) || x + dx < 0 || z + dz < 0 || x + dx >= across || z + dz >= down) continue;
      const next = i + dz * across + dx;
      if (!touchesOpen[next] || touchesRock[next]) continue;
      const way = far(next, nearest[i]);
      if (way >= SLOPE || (nearest[next] >= 0 && far(next, nearest[next]) <= way)) continue;
      // The middle of the step lies in one tile, or on the edge between two
      const mx = (x + dx / 2) / FINE, mz = (z + dz / 2) / FINE, aside = 0.1 / FINE;
      if (isWall(mx - aside, mz - aside) && isWall(mx + aside, mz + aside)) continue;
      nearest[next] = nearest[i];
      open.push(next);
    }
  }

  const shape = new Float32Array(count);
  for (let i = 0; i < count; i++) if (nearest[i] >= 0) {
    const share = 1 - far(i, nearest[i]) / SLOPE;
    shape[i] = HIGH * share * share * (3 - 2 * share);
  }

  const raised = reliefOf(width, height, relief, across, down);
  for (let i = 0; i < count; i++) if (touchesOpen[i] && !touchesRock[i]) shape[i] += raised[i];
  raiseWalls(shape, touchesOpen, across, down);
  return shape;
}

/** Each point has what its tiles have on average, and rock nothing. */
function reliefOf(width: number, height: number, relief: Uint8Array, across: number, down: number): Float32Array {
  const raised = new Float32Array(across * down);
  if (!relief.some(Boolean)) return raised;
  const at = (x: number, z: number): number => relief[Math.min(height - 1, Math.max(0, z)) * width + Math.min(width - 1, Math.max(0, x))];
  for (let z = 0, i = 0; z < down; z++) for (let x = 0; x < across; x++, i++) {
    const fx = x / FINE - 0.5, fz = z / FINE - 0.5, tx = Math.floor(fx), tz = Math.floor(fz), sx = fx - tx, sz = fz - tz;
    const sum = (at(tx, tz) * (1 - sx) + at(tx + 1, tz) * sx) * (1 - sz) + (at(tx, tz + 1) * (1 - sx) + at(tx + 1, tz + 1) * sx) * sz;
    raised[i] = sum / 255 * RELIEF;
  }
  return raised;
}

/** A wall stands on the ground round it, which it joins smoothly, and over that it has a rough crest. */
function raiseWalls(shape: Float32Array, touchesOpen: Uint8Array, across: number, down: number): void {
  let ring: number[] = [];
  const depth = new Int32Array(shape.length).fill(-1);
  for (let i = 0; i < shape.length; i++) if (touchesOpen[i]) { depth[i] = 0; ring.push(i); }
  for (let deep = 1; ring.length > 0; deep++) {
    const next: number[] = [], sums = new Map<number, { sum: number; count: number }>();
    for (const i of ring) {
      const x = i % across, z = Math.floor(i / across);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const to = i + dz * across + dx;
        if (x + dx < 0 || z + dz < 0 || x + dx >= across || z + dz >= down || (depth[to] >= 0 && depth[to] < deep)) continue;
        const known = sums.get(to) ?? { sum: 0, count: 0 };
        known.sum += shape[i];
        known.count++;
        sums.set(to, known);
        if (depth[to] < 0) { depth[to] = deep; next.push(to); }
      }
    }
    for (const [i, { sum, count }] of sums) shape[i] = sum / count;
    ring = next;
  }
  for (let i = 0; i < shape.length; i++) if (depth[i] > 0) {
    const x = i % across, z = Math.floor(i / across), share = Math.min(1, depth[i] / (FINE * 1.5));
    shape[i] += CREST * share + roughness(x, z) * 0.7 * share;
  }
}

/** The same at the corners of the tiles only, as the rules ask for it */
export function cornersOf(shape: Float32Array, width: number, height: number): Float32Array {
  const corners = new Float32Array((width + 1) * (height + 1)), across = width * FINE + 1;
  for (let z = 0; z <= height; z++) for (let x = 0; x <= width; x++) corners[z * (width + 1) + x] = shape[z * FINE * across + x * FINE];
  return corners;
}
