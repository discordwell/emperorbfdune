/**
 * What sand, rock and cliffs look like from near, made by rule and not out of any picture: ripples, cracks, layers and grain.
 * The pictures of the ground have sixteen points to a world unit, and a screen shows four times as many.
 * Everything tiles, and everything is a half on average, so the smaller copies that the graphics card takes for what is far away
 * run out into nothing: no flicker, and the ground keeps its brightness.
 */
export const enum Grain { Sand, Rock, Cliff, Noise }
export const LAYERS = 4;
/** Points along each side; the shader lays them over GRAIN_SPAN world units. */
export const GRAIN_SIZE = 512;
export const GRAIN_SPAN = 8;
const TURN = Math.PI * 2;

type Field = Float32Array<ArrayBuffer>;

/** Numbers that look like chance and are the same on every machine */
function dice(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = state + 0x6d2b79f5 | 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const ease = (x: number): number => x * x * (3 - 2 * x);

/** Smooth noise with so many hills across and down, -1 to 1, added to what is there. */
function addNoise(out: Field, size: number, across: number, down: number, strength: number, seed: number): void {
  const roll = dice(seed), heights = Float32Array.from({ length: across * down }, () => roll() * 2 - 1);
  const left = new Int32Array(size), share = new Float32Array(size);
  for (let x = 0; x < size; x++) { const at = x * across / size; left[x] = Math.floor(at); share[x] = ease(at - left[x]); }
  for (let y = 0, i = 0; y < size; y++) {
    const at = y * down / size, row = Math.floor(at), fy = ease(at - row), upper = row * across, lower = (row + 1) % down * across;
    for (let x = 0; x < size; x++, i++) {
      const a = left[x], b = (a + 1) % across, fx = share[x];
      const top = heights[upper + a] + (heights[upper + b] - heights[upper + a]) * fx, bottom = heights[lower + a] + (heights[lower + b] - heights[lower + a]) * fx;
      out[i] += (top + (bottom - top) * fy) * strength;
    }
  }
}

/** Each step twice as fine and `falls` times as strong as the one before. */
function clouds(size: number, across: number, down: number, steps: number, falls: number, seed: number): Field {
  const out = new Float32Array(size * size);
  for (let step = 0, strength = 1; step < steps; step++, strength *= falls) addNoise(out, size, across << step, down << step, strength, seed + step * 101);
  return out;
}

/**
 * A few waves of nearly the same length and direction: together they run beside each other for a while, fork, end, and leave calm
 * places. Each goes a whole number of times over the picture, so that it tiles.
 */
function ripples(size: number, waves: readonly (readonly [across: number, down: number])[], bend: Field, bends: number, seed: number): Field {
  const roll = dice(seed), phases = waves.map(() => roll() * TURN), out = new Float32Array(size * size);
  // By steps along the row, for a sine for each of 262,144 points and each wave takes a tenth of a second
  const SINES = 4096, sines = Float32Array.from({ length: SINES }, (_, i) => Math.sin(i / SINES * TURN)), mask = SINES - 1;
  waves.forEach(([across, down], k) => {
    const phase = phases[k] / TURN * SINES, dx = across / size * SINES, dy = down / size * SINES, by = bends * SINES;
    for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) out[i] += sines[(phase + x * dx + y * dy + bend[i] * by + SINES * 64) & mask];
  });
  return out;
}

/** How far each point is from the nearest border between cells, in cells: 0 on a crack. */
function cracks(size: number, cells: number, bend: Field, bends: number, seed: number): Field {
  const roll = dice(seed), px = new Float32Array(cells * cells), py = new Float32Array(cells * cells), out = new Float32Array(size * size);
  for (let i = 0; i < px.length; i++) { px[i] = roll() * 0.86 + 0.07; py[i] = roll() * 0.86 + 0.07; }
  const half = (size >> 1) * size + (size >> 1), all = size * size;
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    // The same noise, read far away from here, bends the other way
    const u = x * cells / size + bend[i] * bends + cells, v = y * cells / size + bend[(i + half) % all] * bends + cells;
    const cx = Math.floor(u), cy = Math.floor(v);
    let first = 9, second = 9;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const gx = cx + dx, gy = cy + dy, at = gy % cells * cells + gx % cells, ax = gx + px[at] - u, ay = gy + py[at] - v, far = ax * ax + ay * ay;
      if (far < first) { second = first; first = far; } else if (far < second) second = far;
    }
    out[i] = Math.sqrt(second) - Math.sqrt(first);
  }
  return out;
}

/** How much more light a height gets than level ground, when the sun stands towards +x (or +y): what rises away from it. */
function facing(height: Field, size: number, across: number, down: number): Field {
  const out = new Float32Array(size * size), last = size - 1;
  for (let y = 0, i = 0; y < size; y++) {
    const up = (y + last & last) * size, low = (y + 1 & last) * size;
    for (let x = 0; x < size; x++, i++) out[i] = (height[y * size + (x + last & last)] - height[y * size + (x + 1 & last)]) * across + (height[up + x] - height[low + x]) * down;
  }
  return out;
}

/** Into one of the four numbers of each point of a layer: `spread` times the usual distance from the mean reaches the end of the scale. */
function put(data: Uint8Array, layer: number, channel: number, field: Field, spread = 2.6): void {
  let mean = 0, square = 0;
  for (const value of field) mean += value;
  mean /= field.length;
  for (const value of field) square += (value - mean) ** 2;
  const scale = 127.5 / (spread * Math.sqrt(square / field.length) || 1);
  let off = 0;
  for (let i = 0, at = layer * field.length * 4 + channel; i < field.length; i++, at += 4) {
    // What is cut off at one end would shift the mean, and what rounding loses is given to the next point
    const exact = Math.max(0, Math.min(255, 127.5 + (field[i] - mean) * scale)) + off, value = Math.max(0, Math.min(255, Math.round(exact)));
    off = Math.max(-1, Math.min(1, exact - value));
    data[at] = value;
  }
}

/**
 * Red: the sun on its form, where the sun stands towards +x; on a cliff it stands above. Green: its own brightness. Blue: fine grain in
 * the sun, without ripples or cracks. Alpha: how high it is. The last layer has four noises, two soft and two rough.
 */
export function paintGrain(size = GRAIN_SIZE): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(size * size * 4 * LAYERS), points = size * size;
  const bend = clouds(size, 3, 3, 3, 0.5, 1), fine = clouds(size, 64, 64, 3, 0.9, 2), speck = clouds(size, size >> 1, size >> 1, 1, 1, 3);
  const grain = new Float32Array(points);
  for (let i = 0; i < points; i++) grain[i] = fine[i] * 0.5 + speck[i] * 0.5;
  const grainLit = facing(grain, size, 1, 0.3);

  const wave = ripples(size, [[17, 1], [18, 0], [16, 1], [19, 1], [17, -1], [18, 2], [15, 0], [20, 0]], bend, 0.5, 4), sand = new Float32Array(points), sandTone = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    // Wide troughs and narrow crests
    const height = wave[i] * 0.3;
    sand[i] = height + 0.35 * height * height + grain[i] * 0.03;
    sandTone[i] = height * 0.35 + bend[i] * 0.25 + speck[i] * 0.45 + fine[i] * 0.3;
  }
  put(data, Grain.Sand, 0, facing(sand, size, 1, 0.15)); put(data, Grain.Sand, 1, sandTone); put(data, Grain.Sand, 2, grainLit); put(data, Grain.Sand, 3, sand);

  const rough = clouds(size, 10, 10, 5, 0.6, 5), plates = cracks(size, 22, rough, 0.34, 6), chips = cracks(size, 61, rough, 0.5, 7), rock = new Float32Array(points), rockTone = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    // Not every border is a crack: where the rough noise is high the rock is whole
    const isOpen = Math.max(0, Math.min(1, 0.55 - rough[i] * 0.9)), crack = (1 - Math.min(1, plates[i] / 0.11)) * isOpen, chip = (1 - Math.min(1, chips[i] / 0.2)) * 0.35;
    rock[i] = rough[i] * 0.2 + grain[i] * 0.07 - crack * 0.5 - chip * 0.3;
    rockTone[i] = rough[i] * 0.14 + speck[i] * 0.25 + fine[i] * 0.25 - crack * 1.4 - chip * 0.5;
  }
  put(data, Grain.Rock, 0, facing(rock, size, 1, 0.35), 3.2); put(data, Grain.Rock, 1, rockTone, 3.2); put(data, Grain.Rock, 2, grainLit); put(data, Grain.Rock, 3, rock);

  // Layers that lie nearly level, some hard and some soft, and clefts that run down through them
  const level = new Float32Array(points), sway = clouds(size, 4, 3, 3, 0.5, 8), cliff = new Float32Array(points), cliffTone = new Float32Array(points);
  const roll = dice(9), beds = Float32Array.from({ length: 48 }, () => roll()), clefts = clouds(size, 26, 3, 4, 0.55, 10);
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    const at = ((y / size + sway[i] * 0.018) * beds.length + beds.length) % beds.length, bed = Math.floor(at), into = at - bed;
    // Each bed stands out at its upper edge and is washed out below
    level[i] = beds[bed] + (beds[(bed + 1) % beds.length] - beds[bed]) * ease(Math.max(0, (into - 0.72) / 0.28));
    const cleft = Math.max(0, -clefts[i] - 0.25);
    // In places the beds have crumbled away
    level[i] *= Math.max(0, Math.min(1, 0.55 + rough[i] * 1.1));
    cliff[i] = level[i] + rough[i] * 0.22 + grain[i] * 0.05 - cleft * 0.9;
    cliffTone[i] = level[i] * 0.9 + rough[i] * 0.3 + speck[i] * 0.2 + fine[i] * 0.2 - cleft * 1.6;
  }
  put(data, Grain.Cliff, 0, facing(cliff, size, 0.35, 1), 3.2); put(data, Grain.Cliff, 1, cliffTone, 3); put(data, Grain.Cliff, 2, grainLit); put(data, Grain.Cliff, 3, cliff);

  [clouds(size, 6, 6, 2, 0.35, 11), clouds(size, 5, 5, 2, 0.35, 12), clouds(size, 9, 9, 6, 0.72, 13), clouds(size, 9, 9, 6, 0.72, 14)].forEach((field, channel) => put(data, Grain.Noise, channel, field, 2.4));
  return data;
}
