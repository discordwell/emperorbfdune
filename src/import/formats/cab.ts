// Microsoft cabinets: INSTALL/Game1.cab on the first disc holds the rules, the texts and the lists of the archives.

import { inflateSync } from 'fflate';
import { latin, viewOf, type GameFile } from './gamefile';

const NAME_IS_UTF8 = 0x80;
const HAS_RESERVE = 4;

export function readCab(cab: Uint8Array): GameFile[] {
  const view = viewOf(cab);
  if (latin(cab.subarray(0, 4)) !== 'MSCF') throw new Error('Not a cabinet');
  const filesAt = view.getUint32(16, true);
  const folderCount = view.getUint16(26, true);
  const fileCount = view.getUint16(28, true);
  let at = 36;
  let folderReserve = 0;
  let dataReserve = 0;
  if (view.getUint16(30, true) & HAS_RESERVE) {
    folderReserve = cab[at + 2];
    dataReserve = cab[at + 3];
    at += 4 + view.getUint16(at, true);
  }

  const folders: Uint8Array<ArrayBuffer>[] = [];
  for (let i = 0; i < folderCount; i++, at += 8 + folderReserve) {
    folders.push(unpackFolder(cab, view.getUint32(at, true), view.getUint16(at + 4, true), view.getUint16(at + 6, true) & 15, dataReserve));
  }

  const files: GameFile[] = [];
  at = filesAt;
  for (let i = 0; i < fileCount; i++) {
    const size = view.getUint32(at, true);
    const start = view.getUint32(at + 4, true);
    const folder = folders[view.getUint16(at + 8, true)];
    const isUtf8 = view.getUint16(at + 14, true) & NAME_IS_UTF8;
    const end = cab.indexOf(0, at + 16);
    const name = cab.subarray(at + 16, end);
    at = end + 1;
    if (!folder) continue; // begins in another cabinet
    files.push({
      path: (isUtf8 ? new TextDecoder().decode(name) : latin(name)).replaceAll('\\', '/'),
      blob: new Blob([folder.subarray(start, start + size)]),
    });
  }
  return files;
}

function unpackFolder(cab: Uint8Array, at: number, blocks: number, compression: number, reserve: number): Uint8Array<ArrayBuffer> {
  if (compression > 1) throw new Error('This cabinet is packed in another way than MSZIP');
  const view = viewOf(cab);
  let size = 0;
  for (let i = 0, p = at; i < blocks; i++) {
    size += view.getUint16(p + 6, true);
    p += 8 + reserve + view.getUint16(p + 4, true);
  }
  const out = new Uint8Array(size);
  let filled = 0;
  for (let i = 0; i < blocks; i++) {
    const packed = view.getUint16(at + 4, true);
    const unpacked = view.getUint16(at + 6, true);
    const data = cab.subarray(at + 8 + reserve, at + 8 + reserve + packed);
    if (compression === 0) out.set(data, filled);
    // Behind the letters CK. Each block may repeat what the 32 KB before it held.
    else inflateSync(data.subarray(2), { out: out.subarray(filled, filled + unpacked), dictionary: out.subarray(Math.max(0, filled - 32768), filled) });
    filled += unpacked;
    at += 8 + reserve + packed;
  }
  return out;
}
