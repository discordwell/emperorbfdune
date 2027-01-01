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
const PACKED_HEAD = 6;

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

export function unpackEntry(entry: ArchiveEntry, data: Uint8Array): Uint8Array {
  return entry.isPacked ? inflateSync(data.subarray(PACKED_HEAD), { out: new Uint8Array(entry.size) }) : data;
}
