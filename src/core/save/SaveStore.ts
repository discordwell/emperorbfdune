/** Keeps the saves in the browser's database: the list apart from the battles, so that listing stays quick. */
import type { SaveInfo } from './SaveFile';

export interface StoredSave {
  slot: string;
  info: SaveInfo;
  bytes: number;
}

type File = Uint8Array<ArrayBuffer>;

function answer<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

let opened: Promise<IDBDatabase> | null = null;

function openStore(): Promise<IDBDatabase> {
  return opened ??= open().catch(error => { opened = null; throw error; });
}

async function open(): Promise<IDBDatabase> {
  const request = indexedDB.open('ebfd-saves', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('list', { keyPath: 'slot' });
    request.result.createObjectStore('battles');
  };
  const db = await answer(request);
  db.onclose = () => { opened = null; };
  db.onversionchange = () => { opened = null; db.close(); };
  await takeOver(db);
  return db;
}

interface Stores { list: IDBObjectStore; battles: IDBObjectStore }

/** One transaction over both stores. It counts only when all of it is on the disk. */
function transact<T>(db: IDBDatabase, mode: IDBTransactionMode, work: (stores: Stores) => IDBRequest<T>): Promise<T> {
  const transaction = db.transaction(['list', 'battles'], mode);
  const done = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  const request = work({ list: transaction.objectStore('list'), battles: transaction.objectStore('battles') });
  return done.then(() => request.result);
}

/** All saves, the newest first. */
export async function listSaves(): Promise<StoredSave[]> {
  const saves = await transact<StoredSave[]>(await openStore(), 'readonly', ({ list }) => list.getAll());
  const left = leftSaves().filter(({ slot }) => !saves.some(save => save.slot === slot));
  return [...saves, ...left].sort((a, b) => b.info.time - a.info.time);
}

export async function writeSave(save: StoredSave, file: File): Promise<void> {
  await put(await openStore(), save, file);
}

function put(db: IDBDatabase, save: StoredSave, file: File): Promise<unknown> {
  return transact(db, 'readwrite', ({ list, battles }) => {
    battles.put(file, save.slot);
    return list.put(save);
  });
}

export async function readSave(slot: string): Promise<File | undefined> {
  return await transact<File | undefined>(await openStore(), 'readonly', ({ battles }) => battles.get(slot)) ?? leftFile(slot);
}

export async function deleteSave(slot: string): Promise<void> {
  await transact(await openStore(), 'readwrite', ({ list, battles }) => {
    battles.delete(slot);
    return list.delete(slot);
  });
  localStorage.removeItem(LEFT + slot);
  localStorage.removeItem(LEFT_BATTLE + slot);
}

// --- A page that goes away -------------------------------------------------

/**
 * A database does not finish its writing for a page that is being closed, `localStorage` does: there the save waits for
 * the next page, which puts it where it belongs before it looks at any other.
 */
const LEFT = 'ebfd_left:', LEFT_BATTLE = 'ebfd_left_battle:';

/** Done when it returns. */
export function leaveSave(save: StoredSave, file: File): void {
  localStorage.setItem(LEFT_BATTLE + save.slot, textOf(file));
  localStorage.setItem(LEFT + save.slot, JSON.stringify(save));
}

const leftSaves = (): StoredSave[] => Object.keys(localStorage).filter(key => key.startsWith(LEFT)).map(key => JSON.parse(localStorage.getItem(key)!));

function leftFile(slot: string): File | undefined {
  const text = localStorage.getItem(LEFT_BATTLE + slot);
  return text === null ? undefined : Uint8Array.from(atob(text), letter => letter.charCodeAt(0));
}

async function takeOver(db: IDBDatabase): Promise<void> {
  for (const save of leftSaves()) {
    const file = leftFile(save.slot);
    const known = await transact<StoredSave | undefined>(db, 'readonly', ({ list }) => list.get(save.slot));
    try {
      if (file && !(known && known.info.time > save.info.time)) await put(db, save, file);
    } catch (error) {
      console.error('No room for the battle of the last page, it stays where it is:', error);
      continue;
    }
    localStorage.removeItem(LEFT + save.slot);
    localStorage.removeItem(LEFT_BATTLE + save.slot);
  }
}

function textOf(file: File): string {
  let letters = '';
  for (let at = 0; at < file.length; at += 32768) letters += String.fromCharCode(...file.subarray(at, at + 32768));
  return btoa(letters);
}
