// Many of the game's files in one answer. The page posts the addresses to /files as a list; the service worker answers from
// the player's own copy, and a web server that has the files itself (server/serve.js) in the same way.
//
// For each address: its place in the list and its length, both uint32 in little endian, and then the file. They come in
// any order. A length of MISSING says that there is no such file.
//
// Behind a question mark, which no name on a disc has, stand the parts of the file that are wanted: "?0-100,200-300" is its first
// hundred bytes and then another hundred.

export const PACK = '/files';
const MISSING = 0xffffffff;
const HEAD = 8;

export type PackedFile = Uint8Array<ArrayBuffer> | null;
/** From the first byte to the one after the last */
export type Part = readonly [number, number];

export const withParts = (address: string, parts: readonly Part[]): string => `${address}?${parts.map(part => part.join('-')).join()}`;

/** What is wanted of a file, by what stands behind the question mark */
export function cut(file: Uint8Array, parts: string): Uint8Array<ArrayBuffer> {
  const pieces = parts.split(',').map(part => file.subarray(...part.split('-').map(Number) as [number, number]));
  const out = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of pieces) { out.set(piece, at); at += piece.length; }
  return out;
}

export function packHead(place: number, length: number | null): Uint8Array<ArrayBuffer> {
  const head = new DataView(new ArrayBuffer(HEAD));
  head.setUint32(0, place, true);
  head.setUint32(4, length ?? MISSING, true);
  return new Uint8Array(head.buffer);
}

/** The same when all of it has come: what the service worker answers comes in one go, for piece by piece it would go back and forth between two scripts hundreds of times. */
export function openPack(pack: Uint8Array<ArrayBuffer>, take: (place: number, file: PackedFile) => void): void {
  const numbers = new DataView(pack.buffer, pack.byteOffset);
  for (let at = 0; at < pack.length;) {
    const place = numbers.getUint32(at, true), length = numbers.getUint32(at + 4, true);
    at += HEAD;
    take(place, length === MISSING ? null : pack.slice(at, at + length));
    if (length !== MISSING) at += length;
  }
}

/** Hands over each file as soon as all of it is there, in memory of its own. */
export async function readPack(stream: ReadableStream<Uint8Array>, take: (place: number, file: PackedFile) => void): Promise<void> {
  const reader = stream.getReader();
  let chunk: Uint8Array = new Uint8Array(), at = 0;
  /** False at the end of the answer. */
  const fill = async (out: Uint8Array): Promise<boolean> => {
    for (let done = 0; done < out.length;) {
      if (at === chunk.length) {
        const next = await reader.read();
        if (next.done) {
          if (done > 0) throw new Error('The connection broke off in the middle of a file');
          return false;
        }
        chunk = next.value;
        at = 0;
      }
      const piece = chunk.subarray(at, at + out.length - done);
      out.set(piece, done);
      done += piece.length;
      at += piece.length;
    }
    return true;
  };
  const head = new Uint8Array(HEAD), numbers = new DataView(head.buffer);
  while (await fill(head)) {
    const length = numbers.getUint32(4, true), place = numbers.getUint32(0, true);
    const file = length === MISSING ? null : new Uint8Array(length);
    if (file && length > 0 && !await fill(file)) throw new Error('The connection broke off before a file');
    take(place, file);
  }
}
