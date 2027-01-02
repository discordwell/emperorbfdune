/** New points for each old one, across and down, as the net makes them. */
export const BY = 4;

/** The net: plain layers of 3 by 3 points. Each takes one point away on every side, so a picture needs `layers` points around it. */
export interface Net {
  channels: number;
  layers: Layer[];
}

export interface Layer {
  /** How many numbers a point has before and after, filled up to a multiple of 4. */
  from: number;
  to: number;
  /** For each sixteen of `to`: down, across, from, and then the sixteen */
  field: Float32Array;
  shifts: Float32Array;
  /** What is left of a number below 0; the last layer has none. */
  slopes: Float32Array | null;
}

/** Numbers of a picture's point for the net: red, green, blue and a 0. */
export const IN = 4;
const TOGETHER = 16;

/** Reads what `tools/sharp/learn.py write` has written. */
export function readNet(file: Uint8Array): Net {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const channels = view.getUint32(0, true), count = view.getUint32(4, true);
  let at = 8;
  const next = (length: number): Float32Array => {
    const numbers = new Float32Array(length);
    for (let i = 0; i < length; i++, at += 2) numbers[i] = fromHalf(view.getUint16(at, true));
    return numbers;
  };
  const layers = Array.from({ length: count }, (_, nth): Layer => {
    const isFirst = nth === 0, isLast = nth === count - 1;
    const had = isFirst ? 3 : channels, from = isFirst ? IN : channels, to = isLast ? 3 * BY * BY : channels;
    const written = next(to * had * 9), field = new Float32Array(to * from * 9);
    for (let out = 0; out < to; out++) for (let part = 0; part < had; part++) for (let place = 0; place < 9; place++) {
      const group = Math.floor(out / TOGETHER);
      field[((group * 9 + place) * from + part) * TOGETHER + out % TOGETHER] = written[(out * had + part) * 9 + place];
    }
    return { from, to, field, shifts: next(to), slopes: isLast ? null : next(to) };
  });
  return { channels, layers };
}

function fromHalf(half: number): number {
  const power = half >> 10 & 31, rest = half & 1023;
  const size = power ? 2 ** (power - 15) * (1 + rest / 1024) : rest * 2 ** -24;
  return half & 0x8000 ? -size : size;
}
