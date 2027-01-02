/**
 * What each picture of the ground shows: sand, stone, something soft like grass and snow, or what people built and water, which get no
 * grain. Most pictures of Arrakis show sand and rock at once, so it is told for each point, by how bright it is between the two.
 */
export interface Nature {
  sand: number; stone: number; soft: number;
  /** A floor that goes on and on: its picture may lie elsewhere too. */
  isPlain: boolean;
  /** Sand and rock in one picture, and whether there is one line between them and not a hundred stones on sand */
  isMixed: boolean; hasEdge: boolean;
}

const NOTHING: Nature = { sand: 0, stone: 0, soft: 0, isPlain: false, isMixed: false, hasEdge: false };
/** The first that fits counts. */
const NATURES: readonly (readonly [name: RegExp, nature: Partial<Nature>])[] = [
  // The sixth is a paved square in the grass of Caladan; the others are stones
  [/^Detail_rockpatch[1-5]/i, { stone: 0.7 }],
  [/blackmapedge|^(ice)?sea$|highliner|wall|tower|bridge|platramp|metalramp|_/i, {}],
  [/^systembigsand$/i, { sand: 1, isPlain: true }],
  // Finer than sand, and told from it at a glance: only vehicles that hover cross it
  [/^dustbowl$/i, { sand: 0.5, isPlain: true }],
  [/^geidisystembigsand$/i, { stone: 0.5 }],
  [/^dustbowledge$/i, { sand: 1 }],
  [/^systembigrock$/i, { stone: 1, isPlain: true }],
  [/^(newgrass|grassmoorland|icesheet|snowtop|orsnowtop)$/i, { soft: 1, isPlain: true }],
  // Paved: flat as people have laid it
  [/manmade|atmancliff|^(attoprock|atpark|hktoprock)$/i, {}],
  [/^(geidicliff2?|trench|grasstrench)$/i, { soft: 0.5 }],
  [/arrakis|oroinfrock|oraricerampcracked/i, { stone: 0.6, soft: 0.4 }],
  [/grass|ice|snow/i, { soft: 1 }],
  [/geidi.*(rock|causeway)|^causeway$/i, { stone: 0.7 }],
  [/^infrock/i, { stone: 1, isMixed: true }],
  [/cliff|ramp|rock|smooth|join|crevass|crater|(brown|stone|sand|black|band|marble)[lr]/i, { stone: 1, isMixed: true, hasEdge: true }],
];

export function natureOf(name: string): Nature {
  return { ...NOTHING, ...NATURES.find(([fits]) => fits.test(name))?.[1] };
}

export const brightnessOf = (pixels: ArrayLike<number>, at: number): number => pixels[at] * 0.3 + pixels[at + 1] * 0.59 + pixels[at + 2] * 0.11;

export function meanColor(pixels: Uint8Array): [number, number, number] {
  const sum: [number, number, number] = [0, 0, 0];
  for (let at = 0; at < pixels.length; at += 4) for (let k = 0; k < 3; k++) sum[k] += pixels[at + k] / (pixels.length / 4);
  return sum;
}

const between = (from: number, to: number, at: number): number => { const x = Math.max(0, Math.min(1, (at - from) / (to - from))); return x * x * (3 - 2 * x); };

/**
 * For the points of a picture, half as many along each side: red how much of it is sand, green how much is stone, blue and alpha how it
 * would rise across and down if what is bright lay higher. `sand` and `rock`: how bright the map's own are, or null on a world without.
 */
export function readNature(pixels: Uint8Array, size: number, { sand, stone, isMixed }: Nature, tones: { sand: number; rock: number } | null): Uint8Array<ArrayBuffer> {
  const half = size >> 1, light = new Float32Array(half * half), out = new Uint8Array(half * half * 4);
  for (let y = 0, i = 0; y < half; y++) for (let x = 0; x < half; x++, i++) {
    const at = (y * 2 * size + x * 2) * 4, below = at + size * 4;
    light[i] = (brightnessOf(pixels, at) + brightnessOf(pixels, at + 4) + brightnessOf(pixels, below) + brightnessOf(pixels, below + 4)) / 4;
  }
  const last = half - 1;
  for (let y = 0, i = 0; y < half; y++) for (let x = 0; x < half; x++, i++) {
    const left = light[y * half + Math.max(0, x - 1)], right = light[y * half + Math.min(last, x + 1)], up = light[Math.max(0, y - 1) * half + x], down = light[Math.min(last, y + 1) * half + x];
    const isSand = isMixed && tones ? between(0.45, 0.8, ((left + right + up + down + light[i] * 2) / 6 - tones.rock) / (tones.sand - tones.rock)) : 0;
    const slope = (from: number, to: number): number => Math.max(0, Math.min(255, Math.round(127.5 + (to - from) * 1.5)));
    out[i * 4] = Math.round((sand + isSand) * 255);
    out[i * 4 + 1] = Math.round(stone * (1 - isSand) * 255);
    out[i * 4 + 2] = slope(left, right);
    out[i * 4 + 3] = slope(up, down);
  }
  return out;
}
