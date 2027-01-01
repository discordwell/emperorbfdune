// The game's pictures. Pure magenta is see-through.

import { latin, viewOf } from './gamefile';

export interface Picture {
  width: number;
  height: number;
  /** Red, green, blue, alpha, from the upper left on. */
  pixels: Uint8Array;
}

export function readTga(tga: Uint8Array): Picture {
  const view = viewOf(tga);
  const kind = tga[2];
  const width = view.getUint16(12, true);
  const height = view.getUint16(14, true);
  const depth = tga[16];
  const isTopDown = (tga[17] & 0x20) !== 0;
  const step = depth >> 3;
  const count = width * height;
  let at = 18 + tga[0];

  const paletteStep = tga[7] >> 3;
  const palette = at;
  if (tga[1]) at += view.getUint16(5, true) * paletteStep;
  const firstColor = view.getUint16(3, true);

  let raw = tga.subarray(at);
  if (kind & 8) raw = unpackRuns(raw, count, step);

  const pixels = new Uint8Array(count * 4);
  for (let row = 0, from = 0; row < height; row++) {
    let to = (isTopDown ? row : height - 1 - row) * width * 4;
    for (let column = 0; column < width; column++, from += step, to += 4) {
      let source = raw;
      let p = from;
      let size = step;
      if (kind === 1 || kind === 9) {
        source = tga;
        p = palette + (raw[from] - firstColor) * paletteStep;
        size = paletteStep;
      }
      if (size === 1) {
        pixels[to] = pixels[to + 1] = pixels[to + 2] = source[p];
        pixels[to + 3] = 255;
      } else if (size === 2) {
        const color = source[p] | source[p + 1] << 8;
        pixels[to] = ((color >> 10 & 31) * 255 / 31) | 0;
        pixels[to + 1] = ((color >> 5 & 31) * 255 / 31) | 0;
        pixels[to + 2] = ((color & 31) * 255 / 31) | 0;
        pixels[to + 3] = color & 0x8000 ? 0 : 255;
      } else {
        pixels[to] = source[p + 2];
        pixels[to + 1] = source[p + 1];
        pixels[to + 2] = source[p];
        pixels[to + 3] = size === 4 ? source[p + 3] : 255;
      }
      if (pixels[to] === 255 && pixels[to + 1] === 0 && pixels[to + 2] === 255) pixels[to + 3] = 0;
    }
  }
  if (saysNoAlpha(tga, view)) for (let i = 3; i < pixels.length; i += 4) if (pixels[i - 3] !== 255 || pixels[i - 2] !== 0 || pixels[i - 1] !== 255) pixels[i] = 255;
  return { width, height, pixels };
}

/** Files of the second version may say at their end that the fourth byte means nothing. */
function saysNoAlpha(tga: Uint8Array, view: DataView): boolean {
  if (latin(tga.subarray(-18)) !== 'TRUEVISION-XFILE.') return false;
  const extension = view.getUint32(tga.length - 26, true);
  return extension !== 0 && tga[extension + 494] === 0;
}

function unpackRuns(packed: Uint8Array, count: number, step: number): Uint8Array {
  const out = new Uint8Array(count * step);
  for (let at = 0, filled = 0; filled < out.length;) {
    const head = packed[at++];
    const length = ((head & 127) + 1) * step;
    if (head & 128) {
      for (let i = 0; i < length; i++) out[filled + i] = packed[at + i % step];
      at += step;
    } else {
      out.set(packed.subarray(at, at + length), filled);
      at += length;
    }
    filled += length;
  }
  return out;
}
