// test.CPT of a map: the picture that the makers painted over the whole ground, 8 points a tile. Alpha says how much of it
// covers the small pictures of the tiles. 64 pieces of 256 x 256 in DXT3, row after row, 8 across.

const ACROSS = 8, PIECE = 256, PIECE_BYTES = PIECE * PIECE;
const HEAD = 8, BLOCK_BYTES = 16;
/** Four rows of points of a piece */
const ROW_BYTES = PIECE * 4;

/** Where in the file the pieces lie that the upper left part of this size touches */
export const washParts = (width: number, height: number): [number, number][] => Array.from({ length: Math.ceil(height / PIECE) }, (_, row) => {
  const start = HEAD + row * ACROSS * PIECE_BYTES;
  return [start, start + Math.ceil(width / PIECE) * PIECE_BYTES];
});

/** These parts as one picture of this size, still in DXT3 */
export function layWash(parts: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(width * height), across = Math.ceil(width / PIECE);
  for (let y = 0; y < height; y += 4) for (let x = 0; x < width; x += PIECE) {
    const from = ((y / PIECE | 0) * across + x / PIECE) * PIECE_BYTES + (y % PIECE >> 2) * ROW_BYTES;
    out.set(parts.subarray(from, from + Math.min(PIECE, width - x) * 4), y * width + x * 4);
  }
  return out;
}

/** A picture in DXT3 as red, green, blue, alpha */
export function readWash(blocks: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(width * height * 4);
  const colors = new Uint8Array(12);
  for (let y = 0; y < height; y += 4) for (let x = 0; x < width; x += 4) {
    const at = ((y >> 2) * (width >> 2) + (x >> 2)) * BLOCK_BYTES;
    for (let end = 0; end < 2; end++) {
      const packed = blocks[at + 8 + end * 2] | blocks[at + 9 + end * 2] << 8;
      const red = packed >> 11, green = packed >> 5 & 63, blue = packed & 31;
      colors[end * 3] = red << 3 | red >> 2;
      colors[end * 3 + 1] = green << 2 | green >> 4;
      colors[end * 3 + 2] = blue << 3 | blue >> 2;
    }
    for (let k = 0; k < 3; k++) {
      colors[6 + k] = (colors[k] * 2 + colors[3 + k]) / 3;
      colors[9 + k] = (colors[k] + colors[3 + k] * 2) / 3;
    }
    for (let row = 0; row < 4; row++) {
      const picks = blocks[at + 12 + row], covers = blocks[at + row * 2] | blocks[at + row * 2 + 1] << 8;
      for (let column = 0, to = ((y + row) * width + x) * 4; column < 4; column++, to += 4) {
        const color = (picks >> column * 2 & 3) * 3;
        out[to] = colors[color];
        out[to + 1] = colors[color + 1];
        out[to + 2] = colors[color + 2];
        out[to + 3] = (covers >> column * 4 & 15) * 17;
      }
    }
  }
  return out;
}

/** One point of it, as readWash has it */
export function readWashAt(blocks: Uint8Array, width: number, x: number, y: number, out: Uint8Array): void {
  const at = ((y >> 2) * (width >> 2) + (x >> 2)) * BLOCK_BYTES, pick = blocks[at + 12 + (y & 3)] >> (x & 3) * 2 & 3, cover = at + (y & 3) * 2;
  const first = blocks[at + 8] | blocks[at + 9] << 8, second = blocks[at + 10] | blocks[at + 11] << 8;
  for (let k = 0; k < 3; k++) {
    const a = channel(first, k), b = channel(second, k);
    out[k] = pick === 0 ? a : pick === 1 ? b : pick === 2 ? (a * 2 + b) / 3 : (a + b * 2) / 3;
  }
  out[3] = ((blocks[cover] | blocks[cover + 1] << 8) >> (x & 3) * 4 & 15) * 17;
}

/** Red, green or blue of a colour in 16 bits */
function channel(packed: number, k: number): number {
  if (k === 1) { const green = packed >> 5 & 63; return green << 2 | green >> 4; }
  const value = k === 0 ? packed >> 11 : packed & 31;
  return value << 3 | value >> 2;
}
