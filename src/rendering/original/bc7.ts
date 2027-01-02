/**
 * Packs a picture for the graphics card as BC7, 16 bytes for 4 by 4 points: a quarter of the room, and what the card reads fastest.
 * Only the sixth of its eight kinds of block: two colours with alpha and sixteen steps between them.
 */
const WEIGHTS = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64];

/** Of one of its ends: seven bits for each part and a last one that all four share. */
interface End { parts: Int32Array; last: number }

const block = new Float64Array(64), steps = new Int32Array(16);
const mean = new Float64Array(4), way = new Float64Array(4), spread = new Float64Array(16);
const first = new Float64Array(4), second = new Float64Array(4);
const from: End = { parts: new Int32Array(4), last: 1 }, to: End = { parts: new Int32Array(4), last: 1 };
const shown = [new Float64Array(4), new Float64Array(4)];

/** `pixels`: red, green, blue, alpha; width and height are multiples of 4. */
export function packBc7(pixels: Uint8Array, width: number, height: number, out = new Uint8Array(width * height)): Uint8Array {
  const words = new Uint32Array(out.buffer, out.byteOffset, out.byteLength >> 2);
  let at = 0;
  for (let y = 0; y < height; y += 4) for (let x = 0; x < width; x += 4, at += 4) {
    for (let row = 0, to = 0; row < 4; row++) {
      const start = ((y + row) * width + x) * 4;
      for (let i = 0; i < 16; i++, to++) block[to] = pixels[start + i];
    }
    packBlock(words, at);
  }
  return out;
}

function packBlock(words: Uint32Array, at: number): void {
  findLine();
  round(first, from);
  round(second, to);
  choose();
  if (refine()) { round(first, from); round(second, to); choose(); }
  write(words, at);
}

/** The line through the sixteen colours along which they differ most, and where on it they end. */
function findLine(): void {
  mean.fill(0);
  spread.fill(0);
  for (let i = 0; i < 64; i++) mean[i & 3] += block[i];
  for (let k = 0; k < 4; k++) mean[k] /= 16;
  for (let i = 0; i < 64; i += 4) for (let a = 0; a < 4; a++) for (let b = a; b < 4; b++) spread[a * 4 + b] += (block[i + a] - mean[a]) * (block[i + b] - mean[b]);
  for (let a = 1; a < 4; a++) for (let b = 0; b < a; b++) spread[a * 4 + b] = spread[b * 4 + a];
  let largest = 0;
  for (let k = 1; k < 4; k++) if (spread[k * 5] > spread[largest * 5]) largest = k;
  for (let k = 0; k < 4; k++) way[k] = spread[largest * 4 + k];
  for (let turn = 0; turn < 4; turn++) {
    const [a, b, c, d] = way;
    for (let k = 0; k < 4; k++) way[k] = spread[k * 4] * a + spread[k * 4 + 1] * b + spread[k * 4 + 2] * c + spread[k * 4 + 3] * d;
    const length = Math.hypot(way[0], way[1], way[2], way[3]);
    if (length < 1e-9) { way.fill(0); break; }
    for (let k = 0; k < 4; k++) way[k] /= length;
  }
  let least = 0, most = 0;
  for (let i = 0; i < 64; i += 4) {
    let far = 0;
    for (let k = 0; k < 4; k++) far += (block[i + k] - mean[k]) * way[k];
    if (far < least) least = far; else if (far > most) most = far;
  }
  for (let k = 0; k < 4; k++) { first[k] = mean[k] + way[k] * least; second[k] = mean[k] + way[k] * most; }
}

function round(wanted: Float64Array, end: End): void {
  let best = Infinity;
  // What is solid stays so: only an odd last bit reaches 255
  for (let last = wanted[3] > 254.5 ? 1 : 0; last < 2; last++) {
    let off = 0;
    for (let k = 0; k < 4; k++) { const near = Math.max(0, Math.min(127, Math.round((wanted[k] - last) / 2))), far = near * 2 + last - wanted[k]; off += far * far; }
    if (off >= best) continue;
    best = off;
    end.last = last;
    for (let k = 0; k < 4; k++) end.parts[k] = Math.max(0, Math.min(127, Math.round((wanted[k] - last) / 2)));
  }
}

/** For each point the nearest of the sixteen steps. */
function choose(): void {
  const [a, b] = shown;
  let length = 0;
  for (let k = 0; k < 4; k++) { a[k] = from.parts[k] * 2 + from.last; b[k] = to.parts[k] * 2 + to.last; length += (b[k] - a[k]) ** 2; }
  for (let i = 0; i < 16; i++) {
    let along = 0;
    for (let k = 0; k < 4; k++) along += (block[i * 4 + k] - a[k]) * (b[k] - a[k]);
    const weight = length ? along / length * 64 : 0;
    let step = Math.max(0, Math.min(15, Math.round(weight * 15 / 64)));
    if (step > 0 && Math.abs(WEIGHTS[step - 1] - weight) < Math.abs(WEIGHTS[step] - weight)) step--;
    else if (step < 15 && Math.abs(WEIGHTS[step + 1] - weight) < Math.abs(WEIGHTS[step] - weight)) step++;
    steps[i] = step;
  }
}

/** The two ends with which these steps come nearest to the colours. */
function refine(): boolean {
  let aa = 0, ab = 0, bb = 0;
  for (let i = 0; i < 16; i++) { const b = WEIGHTS[steps[i]] / 64, a = 1 - b; aa += a * a; ab += a * b; bb += b * b; }
  const size = aa * bb - ab * ab;
  if (Math.abs(size) < 1e-6) return false;
  for (let k = 0; k < 4; k++) {
    let ax = 0, bx = 0;
    for (let i = 0; i < 16; i++) { const b = WEIGHTS[steps[i]] / 64; ax += (1 - b) * block[i * 4 + k]; bx += b * block[i * 4 + k]; }
    first[k] = Math.max(0, Math.min(255, (ax * bb - bx * ab) / size));
    second[k] = Math.max(0, Math.min(255, (bx * aa - ax * ab) / size));
  }
  return true;
}

function write(words: Uint32Array, at: number): void {
  // The first point has one bit less, so its step has to be in the nearer half
  const isTurned = steps[0] > 7, [a, b] = isTurned ? [to, from] : [from, to], p = a.parts, q = b.parts;
  words[at] = 1 << 6 | p[0] << 7 | q[0] << 14 | p[1] << 21 | q[1] << 28;
  words[at + 1] = q[1] >> 4 | p[2] << 3 | q[2] << 10 | p[3] << 17 | q[3] << 24 | a.last << 31;
  let low = b.last, high = 0;
  const flip = isTurned ? 15 : 0;
  low |= (steps[0] ^ flip) << 1;
  for (let i = 1; i < 8; i++) low |= (steps[i] ^ flip) << (i * 4);
  for (let i = 8; i < 16; i++) high |= (steps[i] ^ flip) << ((i - 8) * 4);
  words[at + 2] = low;
  words[at + 3] = high;
}

/** What the card makes of one block, for the tests. */
export function readBc7Block(words: Uint32Array, at: number): Uint8Array {
  const bits = (start: number, count: number): number => { let sum = 0; for (let i = 0; i < count; i++) sum |= (words[at + ((start + i) >> 5)] >>> ((start + i) & 31) & 1) << i; return sum; };
  const ends = [0, 1].map(end => [0, 1, 2, 3].map(k => bits(7 + k * 14 + end * 7, 7) << 1 | bits(63 + end, 1)));
  const out = new Uint8Array(64);
  for (let i = 0, place = 65; i < 16; i++) {
    const count = i ? 4 : 3, weight = WEIGHTS[bits(place, count)];
    place += count;
    for (let k = 0; k < 4; k++) out[i * 4 + k] = ((64 - weight) * ends[0][k] + weight * ends[1][k] + 32) >> 6;
  }
  return out;
}
