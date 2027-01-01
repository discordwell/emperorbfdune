// What the page needs of a film: its pictures as pixels, and one picture for a list of films.

import { BinkFilm, readBinkHead, type BinkHead, type BinkVideo } from './bink';

/** Gives a film from `start` on, up to `end` or further, or up to where it ends. */
export type LoadPiece = (start: number, end: number) => Promise<{ start: number; data: Uint8Array }>;

export const fromAddress = (address: string): LoadPiece => async (start, end) => {
  const response = await fetch(address, { headers: { Range: `bytes=${start}-${end - 1}` } });
  if (!response.ok) throw new Error(`${address}: ${response.status}`);
  // A simple server gives the whole film.
  return { start: response.status === 206 ? start : 0, data: new Uint8Array(await response.arrayBuffer()) };
};

const PIECE = 1 << 20;

/** Decodes one picture after the other and loads the film piece by piece. */
export class FilmReader {
  readonly seconds: number;
  readonly frames: number;
  readonly secondsAFrame: number;
  private readonly film: BinkFilm;

  private constructor(readonly head: BinkHead, private readonly load: LoadPiece, private piece: { start: number; data: Uint8Array }) {
    this.frames = head.offsets.length - 1;
    this.secondsAFrame = head.rateDiv / head.rate;
    this.seconds = this.frames * this.secondsAFrame;
    this.film = new BinkFilm(head, (offset, into) => copy(this.piece.data, offset - this.piece.start, into));
  }

  static async open(load: LoadPiece): Promise<FilmReader> {
    const piece = await load(0, PIECE);
    const head = readBinkHead((offset, into) => copy(piece.data, offset, into));
    if (!head) throw new Error('Not a film that can be read');
    return new FilmReader(head, load, piece);
  }

  get video(): BinkVideo { return this.film.video; }

  /** Each picture builds on the one before. `sound` gets where the sound of the first track lies. */
  async decode(frame: number, sound?: (words: Uint32Array, start: number, end: number) => void): Promise<void> {
    const start = this.head.offsets[frame];
    const end = this.head.offsets[frame + 1];
    if (start < this.piece.start || end > this.piece.start + this.piece.data.length) this.piece = await this.load(start, Math.max(end, start + PIECE));
    this.film.decode(frame, true, (track, ...where) => { if (track === 0) sound?.(...where); });
  }
}

function copy(from: Uint8Array, offset: number, into: Uint8Array): number {
  const piece = from.subarray(offset, offset + into.length);
  into.set(piece);
  return piece.length;
}

/** The picture at this second. All those before it have to be decoded too: about a second of work for 40 seconds of film. */
export async function pictureAt(film: FilmReader, second: number): Promise<Uint8ClampedArray<ArrayBuffer>> {
  const last = Math.min(film.frames - 1, Math.round(second / film.secondsAFrame));
  for (let frame = 0; frame <= last; frame++) await film.decode(frame);
  const pixels = new Uint8ClampedArray(film.head.width * film.head.height * 4);
  paint(film.video, pixels);
  return pixels;
}

/** Before this many pictures a film may still be fading in. */
const EARLIEST = 30;
const LATEST = 240;
const BRIGHT = 40;
const VARIED = 26;

/** The first picture that is bright and has something to see. */
export async function findStill(film: FilmReader): Promise<Uint8ClampedArray<ArrayBuffer>> {
  const pixels = new Uint8ClampedArray(film.head.width * film.head.height * 4);
  let best = -1;
  for (let frame = 0; frame < Math.min(film.frames, LATEST); frame++) {
    await film.decode(frame);
    if (frame % 5 > 0 || (frame < EARLIEST && frame < film.frames - 5)) continue;
    const { brightness, contrast } = look(film.video);
    const worth = Math.min(brightness / BRIGHT, 1) * contrast;
    if (worth > best) {
      best = worth;
      paint(film.video, pixels);
    }
    if (brightness > BRIGHT && contrast > VARIED) break;
  }
  return pixels;
}

function look({ width, height, planes: [light] }: BinkVideo): { brightness: number; contrast: number } {
  let count = 0;
  let sum = 0;
  let squares = 0;
  for (let y = 0; y < height; y += 12) {
    for (let x = 0; x < width; x += 12, count++) {
      const value = light.bytes[y * light.stride + x];
      sum += value;
      squares += value * value;
    }
  }
  return { brightness: sum / count, contrast: Math.sqrt(squares / count - (sum / count) ** 2) };
}

const clamp = Uint8Array.from({ length: 1152 }, (_, i) => Math.max(0, Math.min(255, i - 384)));
const times = (factor: number, middle: number, more = 0): Int32Array => Int32Array.from({ length: 256 }, (_, i) => Math.round(factor * (i - middle) + more));
const brightness = times(255 / 219, 16, 384);
const redOfV = times(1.596, 128);
const greenOfU = times(-0.391, 128);
const greenOfV = times(-0.813, 128);
const blueOfU = times(2.018, 128);

/** Red, green, blue and full opacity, from brightness and two colours for each square of four, as BT.601 has it. */
export function paint({ width, height, planes: [light, blue, red] }: BinkVideo, pixels: Uint8Array | Uint8ClampedArray): void {
  for (let y = 0, to = 0; y < height; y++) {
    const row = y * light.stride;
    const colors = (y >> 1) * blue.stride;
    for (let x = 0; x < width; x++, to += 4) {
      const l = brightness[light.bytes[row + x]];
      const u = blue.bytes[colors + (x >> 1)];
      const v = red.bytes[colors + (x >> 1)];
      pixels[to] = clamp[l + redOfV[v]];
      pixels[to + 1] = clamp[l + greenOfU[u] + greenOfV[v]];
      pixels[to + 2] = clamp[l + blueOfU[u]];
      pixels[to + 3] = 255;
    }
  }
}
