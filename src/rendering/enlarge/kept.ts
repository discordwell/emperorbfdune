// What was enlarged once, in the browser's database, so that the next battle has it at once. It is made of the player's own files
// and stays in this browser.

import type { Picture } from '../../import/formats/tga';
import type { Times } from './layers';

const NAME = 'ebfd-enlarged', STORE = 'pictures';
/** Under this name stands by which net and layers they were made. No checksum is empty. */
const WAY = '';
/** More than this share of what the browser gives us is not filled: the player's own discs may lie there too. */
const MOST = 0.8;

interface Kept { width: number; height: number; packed: ArrayBuffer }

let opened: Promise<IDBDatabase | null> | null = null;

const answer = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** Null if the browser keeps nothing. `way`: pictures made in another way are thrown out. */
function open(way: string): Promise<IDBDatabase | null> {
  return opened ??= (async () => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    const db = await answer(request);
    // forgetPictures() on the page waits for this
    db.onversionchange = () => { db.close(); opened = null; };
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    if (await answer(store.get(WAY)) !== way) {
      store.clear();
      await answer(store.put(way, WAY));
    }
    return db;
  })().catch(error => { console.warn('Enlarged pictures are not kept:', error); return null; });
}

/** Whoever takes his files out of this browser takes out what was made of them too. */
export async function forgetPictures(): Promise<void> {
  await answer(indexedDB.deleteDatabase(NAME)).catch(error => console.warn('The enlarged pictures stay:', error));
}

/** Of the picture that the player has, and of all else that decides what becomes of it. */
export function checksum(name: string, { width, height, pixels }: Picture, by: Times): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < pixels.length; i += 4) {
    const point = pixels[i] | pixels[i + 1] << 8 | pixels[i + 2] << 16 | pixels[i + 3] << 24;
    a = Math.imul(a ^ point, 2654435761);
    a ^= a >>> 15;
    b = Math.imul(b ^ point, 1597334677);
    b ^= b >>> 13;
  }
  const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
  return `${hex(a)}${hex(b)}-${width}x${height}x${by}${name.includes('=') ? '=' : ''}`;
}

export async function keptPicture(way: string, sum: string): Promise<Picture | null> {
  const db = await open(way);
  const kept = db && await answer<Kept | undefined>(db.transaction(STORE).objectStore(STORE).get(sum)).catch(() => undefined);
  if (!kept) return null;
  const pixels = new Uint8Array(await through(kept.packed, new DecompressionStream('deflate-raw')));
  // Each point was written as the step from the one above it
  for (let i = kept.width * 4; i < pixels.length; i++) pixels[i] += pixels[i - kept.width * 4];
  return { width: kept.width, height: kept.height, pixels };
}

/** The caller may give the picture away as soon as this has returned its promise. */
export async function keepPicture(way: string, sum: string, { width, height, pixels }: Picture): Promise<void> {
  const steps = new Uint8Array(pixels);
  for (let i = steps.length - 1; i >= width * 4; i--) steps[i] -= steps[i - width * 4];
  const db = await open(way);
  if (!db) return;
  const { usage = 0, quota = Infinity } = await navigator.storage?.estimate?.() ?? {};
  if (usage > quota * MOST) return;
  const packed = await through(steps, new CompressionStream('deflate-raw'));
  await answer(db.transaction(STORE, 'readwrite').objectStore(STORE).put({ width, height, packed } satisfies Kept, sum));
}

const through = (bytes: BufferSource, way: CompressionStream | DecompressionStream): Promise<ArrayBuffer> => new Response(new Blob([bytes]).stream().pipeThrough(way)).arrayBuffer();
