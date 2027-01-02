import type { Picture } from '../../import/formats/tga';
import { BY, IN, type Net } from './net';
import type { Maker, Processor } from './processor';

/** How many times as wide and high. */
export type Times = 2 | 4;

/** One number for each point, 0 to 1. */
type Plane = Float32Array;
/** Whether the picture goes on at its other side: across, down. */
type Tiles = readonly [boolean, boolean];

/** What enlarges: `maker` runs the net, `processor` does the rest. */
export interface Hands { net: Net; maker: Maker; processor: Processor }

/**
 * A picture of the game twice or four times as large, as tools/sharp/enlarge.py makes it: it goes through the net in layers, each
 * without holes, namely colour, cover, where the house's colour is, and how strong it is there. Alpha comes out as the picture's
 * own, and in pictures with the house's colour ("=" in the name) as Shelf.ts has it after splitHouse: 0 for a hole, a half for
 * paint, and up to 1 for the strength of that colour.
 */
export async function enlarge(hands: Hands, name: string, { width, height, pixels }: Picture, by: Times): Promise<Picture> {
  const count = width * height;
  const size = { width, height };
  const planes = [0, 1, 2, 3].map(k => planeOf(count, i => pixels[i * 4 + k] / 255));
  const colour = planes.slice(0, 3), [, , blue, alpha] = planes;
  const tiles: Tiles = [repeats(colour, width, height, true), repeats(colour, width, height, false)];
  const colours = (from: readonly Plane[], known: Uint8Array): Promise<Plane[]> => large(hands, grown(from, known, width, height), size, tiles, by, true);
  const mask = async (from: Plane): Promise<Plane> => (await large(hands, [from], size, tiles, by, false))[0];
  const where = (test: (i: number) => boolean): Uint8Array => Uint8Array.from(planeOf(count, i => test(i) ? 1 : 0));

  if (!name.includes('=')) {
    return joined(await colours(colour, where(i => alpha[i] > 0)), await mask(alpha), size, by);
  }
  const solid = where(i => pixels[i * 4 + 3] >= 128);
  const house = where(i => solid[i] === 1 && pixels[i * 4] < 9 && pixels[i * 4 + 1] < 9 && pixels[i * 4 + 2] > 16);
  const cover = await mask(Float32Array.from(solid));
  if (!house.includes(1)) {
    return joined(await colours(colour, solid), planeOf(cover.length, i => cover[i] * 128 / 255), size, by);
  }
  const [strength] = await colours([blue], house);
  const share = await mask(Float32Array.from(house));
  const isPaint = where(i => solid[i] === 1 && house[i] === 0);
  const paint = isPaint.includes(1) ? await colours(colour, isPaint) : colour.map(() => new Float32Array(count * by * by));
  for (const part of paint) for (let i = 0; i < part.length; i++) part[i] *= 1 - share[i];
  return joined(paint, planeOf(cover.length, i => cover[i] < 0.5 ? 0 : (128 + 127 * share[i] * strength[i]) / 255), size, by);
}

function planeOf(count: number, at: (i: number) => number): Plane {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = at(i);
  return out;
}

/** One colour or three through the net. isHeld: made small again they are what they were. */
async function large({ net, maker, processor }: Hands, planes: readonly Plane[], { width, height }: { width: number; height: number }, tiles: Tiles, by: Times, isHeld: boolean): Promise<Plane[]> {
  const count = width * height * by * by;
  // A mask that is all one is mostly no mask
  if (planes.every(plane => plane.every(v => v === plane[0]))) return planes.map(plane => new Float32Array(count).fill(plane[0]));
  const made = await maker.make(rimmed(planes, width, height, tiles, net.layers.length), width, height);
  const whole = width * height * BY * BY;
  const out = planes.length === 3 ? [0, 1, 2].map(k => made.slice(k * whole, (k + 1) * whole)) : [planeOf(whole, i => (made[i] + made[i + whole] + made[i + 2 * whole]) / 3)];
  return out.map((plane, k) => {
    const held = isHeld ? processor.hold(plane, planes[k], width, height, tiles) : plane;
    return by === BY ? held.slice() : halved(held, width * BY, height * BY);
  });
}

function halved(from: Plane, width: number, height: number): Plane {
  const out = new Float32Array(width * height / 4);
  for (let y = 0, at = 0; y < height; y += 2) for (let x = 0; x < width; x += 2, at++) {
    const i = y * width + x;
    out[at] = (from[i] + from[i + 1] + from[i + width] + from[i + width + 1]) / 4;
  }
  return out;
}

function joined(colour: readonly Plane[], alpha: Plane, { width, height }: { width: number; height: number }, by: Times): Picture {
  const pixels = new Uint8Array(alpha.length * 4), planes = [...colour, alpha];
  for (let k = 0; k < 4; k++) for (let i = 0, plane = planes[k]; i < plane.length; i++) pixels[i * 4 + k] = plane[i] * 255 + 0.5;
  return { width: width * by, height: height * by, pixels };
}

/** With what lies around it, itself again or itself in the mirror, so that no edge shows. */
function rimmed(planes: readonly Plane[], width: number, height: number, tiles: Tiles, rim: number): Float32Array {
  const places = (size: number, isTiled: boolean): number[] => Array.from({ length: size + 2 * rim }, (_, i) => {
    const turn = isTiled ? size : 2 * size, at = ((i - rim) % turn + turn) % turn;
    return at < size ? at : 2 * size - 1 - at;
  });
  const across = places(width, tiles[0]), down = places(height, tiles[1]);
  const out = new Float32Array(across.length * down.length * IN);
  for (let k = 0; k < 3; k++) {
    const plane = planes[k % planes.length];
    let to = k;
    for (const y of down) for (const x of across) { out[to] = plane[y * width + x]; to += IN; }
  }
  return out;
}

/** Whether the picture goes on at its other side: the step across the edge is no larger than those beside it. */
function repeats(planes: readonly Plane[], width: number, height: number, isAcross: boolean): boolean {
  const size = isAcross ? width : height, lines = isAcross ? height : width;
  if (size < 8) return true;
  const step = (from: number, to: number): number => {
    let sum = 0;
    for (const plane of planes) for (let i = 0; i < lines; i++) {
      sum += Math.abs(isAcross ? plane[i * width + to] - plane[i * width + from] : plane[to * width + i] - plane[from * width + i]);
    }
    return sum / (lines * planes.length);
  };
  return step(size - 1, 0) < (step(0, 1) + step(size - 2, size - 1) + step(1, 2)) / 3 * 1.6 + 0.008;
}

/** Where nothing is known the nearest known values grow in, ring after ring. */
function grown(planes: readonly Plane[], known: Uint8Array, width: number, height: number): readonly Plane[] {
  if (!known.includes(0) || !known.includes(1)) return planes;
  const out = planes.map(from => from.slice()), have = Uint8Array.from(known);
  const near = new Int32Array(8);
  const lookAround = (i: number): void => {
    const x = i % width, row = i - x, left = (x || width) - 1, right = x + 1 === width ? 0 : x + 1;
    const above = (row || width * height) - width, below = row + width === width * height ? 0 : row + width;
    near[0] = above + left; near[1] = above + x; near[2] = above + right; near[3] = row + left;
    near[4] = row + right; near[5] = below + left; near[6] = below + x; near[7] = below + right;
  };
  const isBesideKnown = (i: number): boolean => { lookAround(i); return near.some(j => have[j] === 1); };
  let ring: number[] = [];
  for (let i = 0; i < have.length; i++) if (!have[i] && isBesideKnown(i)) ring.push(i);
  while (ring.length) {
    for (const i of ring) {
      lookAround(i);
      const from = near.filter(j => have[j] === 1);
      for (const part of out) {
        let sum = 0;
        for (const j of from) sum += part[j];
        part[i] = sum / from.length;
      }
    }
    for (const i of ring) have[i] = 1;
    const next = new Set<number>();
    for (const i of ring) { lookAround(i); for (const j of near) if (!have[j]) next.add(j); }
    ring = [...next];
  }
  return out;
}
