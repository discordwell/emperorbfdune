// The files on an image of a CD: ISO 9660, with the long names of Joliet.

import type { GameFile } from './gamefile';

const SECTOR = 2048;

/** Where the 2048 bytes of a sector lie in the image. Images of whole sectors (.bin, .img, .mdf) hold more than those. */
interface Layout { stride: number; offset: number }

const LAYOUTS: Layout[] = [
  { stride: 2048, offset: 0 },
  { stride: 2352, offset: 16 },
  { stride: 2352, offset: 24 },
  { stride: 2336, offset: 8 },
  { stride: 2448, offset: 16 },
];

async function bytes(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

const isVolume = (sector: Uint8Array): boolean => String.fromCharCode(...sector.subarray(1, 6)) === 'CD001';

async function findLayout(image: Blob): Promise<Layout | null> {
  for (const layout of LAYOUTS) {
    const at = 16 * layout.stride + layout.offset;
    if (isVolume(await bytes(image, at, at + 6))) return layout;
  }
  return null;
}

/** A piece of the image without what stands between the sectors. */
function sectors(image: Blob, { stride, offset }: Layout, first: number, size: number): Blob {
  if (stride === SECTOR) return image.slice(first * SECTOR, first * SECTOR + size);
  const parts: Blob[] = [];
  for (let at = 0; at < size; at += SECTOR) {
    const start = (first + at / SECTOR) * stride + offset;
    parts.push(image.slice(start, start + Math.min(SECTOR, size - at)));
  }
  return new Blob(parts);
}

/** All files of the image, or null if it is none. */
export async function readIso(image: Blob): Promise<GameFile[] | null> {
  const layout = await findLayout(image);
  if (!layout) return null;
  const read = async (first: number, size: number) => new Uint8Array(await sectors(image, layout, first, size).arrayBuffer());

  // The discs hold two copies of the first descriptor, which do not agree in all fields. The first one counts, and Joliet over both.
  let root: Uint8Array | null = null;
  let hasLongNames = false;
  for (let sector = 16; sector < 40; sector++) {
    const volume = await read(sector, SECTOR);
    if (!isVolume(volume) || volume[0] === 255) break;
    if (volume[0] === 1 && !root) root = volume.slice(156, 190);
    if (volume[0] === 2 && volume[88] === 0x25 && volume[89] === 0x2f) {
      root = volume.slice(156, 190);
      hasLongNames = true;
    }
  }
  if (!root) return null;

  const names = new TextDecoder(hasLongNames ? 'utf-16be' : 'latin1');
  const files: GameFile[] = [];
  const walk = async (record: Uint8Array, folder: string): Promise<void> => {
    const { first, size } = extent(record);
    const directory = await read(first, size);
    for (let at = 0; at < size;) {
      const length = directory[at];
      if (length === 0) {
        at = (Math.floor(at / SECTOR) + 1) * SECTOR;
        continue;
      }
      const entry = directory.subarray(at, at + length);
      at += length;
      if (entry[32] === 1 && entry[33] < 2) continue; // the folder itself and the one above
      const path = folder + names.decode(entry.subarray(33, 33 + entry[32])).split(';')[0];
      if (entry[25] & 2) await walk(entry, `${path}/`);
      else files.push({ path, blob: sectors(image, layout, extent(entry).first, extent(entry).size) });
    }
  };
  await walk(root, '');
  return files;
}

function extent(record: Uint8Array): { first: number; size: number } {
  const view = new DataView(record.buffer, record.byteOffset);
  return { first: view.getUint32(2, true), size: view.getUint32(10, true) };
}
