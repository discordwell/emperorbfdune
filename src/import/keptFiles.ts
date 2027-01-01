// What came over the line, in the browser's database, so that the next battle does not ask for it again. Only for files of a
// web server: a player's own copy lies in the browser anyway.

import { pause } from '../utils/Later';
import { filesVersion } from './ownCopy';

const STORE = 'files';
/** Under this name stands which files they are. No address is empty. */
const VERSION = '';
/** So many bytes are written between two pictures. */
const STEP = 1 << 20;

let opened: Promise<IDBDatabase | null> | null = null;

/** Nothing is where the files are the player's own, or the server does not say which version it has. */
export const areFilesKept = (): boolean => typeof indexedDB !== 'undefined' && filesVersion() !== null;

const answer = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** Null if the browser keeps nothing. */
function open(): Promise<IDBDatabase | null> {
  return opened ??= (async () => {
    const version = filesVersion();
    const request = indexedDB.open('ebfd-files', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    const db = await answer(request);
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    if (await answer(store.get(VERSION)) !== version) {
      store.clear();
      await answer(store.put(version, VERSION));
    }
    return db;
  })().catch(error => { console.warn('The files of the game are not kept:', error); return null; });
}

export async function keptFiles(addresses: readonly string[]): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const db = areFilesKept() ? await open() : null;
  if (!db) return new Map();
  const store = db.transaction(STORE).objectStore(STORE);
  const files = await Promise.all(addresses.map(address => answer<Uint8Array<ArrayBuffer> | undefined>(store.get(address)))).catch(() => []);
  return new Map(addresses.flatMap((address, i) => files[i] ? [[address, files[i]] as const] : []));
}

export async function keepFiles(files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>): Promise<void> {
  const db = await open();
  if (!db) return;
  let store: IDBObjectStore | null = null, written = 0;
  for (const [address, file] of files) {
    if (!store || written > STEP) {
      await pause();
      store = db.transaction(STORE, 'readwrite').objectStore(STORE);
      written = 0;
    }
    store.put(file, address);
    written += file.length;
  }
}
