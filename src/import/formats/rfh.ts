// The game's archives: a list (.RFH) beside the data (.RFD).

import { inflateSync } from 'fflate';
import { latin, viewOf } from './gamefile';

export interface ArchiveEntry {
  /** As the archive spells it, with '/' between the folders. */
  name: string;
  offset: number;
  /** How many bytes lie in the .RFD. */
  length: number;
  size: number;
  isPacked: boolean;
}

/** A packed entry has its size and two bytes of zlib in front of it, a stored one has nothing. */
const SIZE_HEAD = 4, PACKED_HEAD = 6;

export function readRfh(list: Uint8Array): ArchiveEntry[] {
  const view = viewOf(list);
  const entries: ArchiveEntry[] = [];
  for (let at = 0; at + 24 <= list.length;) {
    const nameLength = view.getUint32(at, true);
    const isPacked = (view.getUint32(at + 8, true) & 2) !== 0;
    entries.push({
      name: latin(list.subarray(at + 24, at + 24 + nameLength)).replaceAll('\\', '/'),
      offset: view.getUint32(at + 20, true),
      length: view.getUint32(at + 12, true) + (isPacked ? PACKED_HEAD : 0),
      size: view.getUint32(at + 16, true),
      isPacked,
    });
    at += 24 + nameLength;
  }
  return entries;
}

/** From this size on the browser's own unpacking, beside the script, is worth the way there and back. */
const LARGE = 16384;
let isNative = typeof DecompressionStream === 'function';

/** As unpackEntry, and several times faster for what is large */
export async function unpackBeside(entry: ArchiveEntry, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  if (isNative && entry.isPacked && entry.size >= LARGE) {
    try {
      // What stands in the list is the length with its head already, and behind the end of it the browser takes nothing
      const { readable, writable } = new DecompressionStream('deflate'), writer = writable.getWriter(), whole = new Response(readable).arrayBuffer();
      await Promise.all([writer.write(data.subarray(SIZE_HEAD, entry.length - PACKED_HEAD)), writer.close(), whole]);
      const out = new Uint8Array(await whole);
      if (out.length === entry.size) return out;
    } catch (error) {
      // Of no use here, for one file or for all: the script can do it too
      console.warn(`${entry.name} is unpacked by the script:`, error);
      isNative = false;
    }
  }
  return unpackEntry(entry, data);
}

export function unpackEntry(entry: ArchiveEntry, data: Uint8Array): Uint8Array {
  return entry.isPacked ? inflateSync(data.subarray(PACKED_HEAD), { out: new Uint8Array(entry.size) }) : data;
}
