/**
 * Each browser keeps the battle it fights with others, for the case that nobody is left who has it: two people who load
 * their pages anew at the same time. One minute old at most; a page that is being left writes down its last moment.
 */
import { captureBattle, packAtOnce, packBattle, unpackBattle, type SavedBattle } from '../core/save/SaveFile';
import type { GameContext } from '../core/GameContext';

const NAME = 'ebfd_together', EVERY = 60_000;

const textOf = (bytes: Uint8Array): string => {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
};

/** From now on. Returns how to end it, when the battle is over. */
export function keepOwnCopy(ctx: GameContext, id: string): () => void {
  let keptAt = ctx.game.getTickCount();
  const timer = setInterval(() => {
    const now = ctx.game.getTickCount();
    if (now === keptAt) return;
    keptAt = now;
    void packBattle(captureBattle(ctx)).then(file => write(id, file)).catch(error => console.warn('The battle with the others is not kept here:', error));
  }, EVERY);
  const leave = (): void => {
    if (ctx.game.getTickCount() === 0) return;
    try { sessionStorage.setItem(NAME, JSON.stringify({ id, file: textOf(packAtOnce(captureBattle(ctx))) })); } catch { /* no room: then the one in the database */ }
  };
  // A phone throws a page out without another word once it is hidden
  const hide = (): void => { if (document.hidden) leave(); };
  window.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', hide);
  return () => {
    clearInterval(timer);
    window.removeEventListener('pagehide', leave);
    document.removeEventListener('visibilitychange', hide);
    sessionStorage.removeItem(NAME);
    void write('', new Uint8Array(0)).catch(() => {});
  };
}

/** What this browser has of that battle: the newest. */
export async function ownCopyOf(id: string): Promise<SavedBattle | null> {
  const found: SavedBattle[] = [];
  const left = JSON.parse(sessionStorage.getItem(NAME) ?? 'null') as { id: string; file: string } | null;
  const kept = await read().catch(() => undefined);
  for (const file of [left?.id === id ? Uint8Array.from(atob(left.file), letter => letter.charCodeAt(0)) : null, kept?.id === id ? kept.file : null]) {
    if (file) await unpackBattle(file).then(saved => found.push(saved), () => {});
  }
  return found.sort((a, b) => b.info.tick - a.info.tick)[0] ?? null;
}

interface Kept { id: string; file: Uint8Array<ArrayBuffer> }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('battle');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(db.transaction('battle', mode).objectStore('battle'));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

const write = (id: string, file: Uint8Array<ArrayBuffer>): Promise<unknown> => transact('readwrite', store => store.put({ id, file } satisfies Kept, 'last'));
const read = (): Promise<Kept | undefined> => transact('readonly', store => store.get('last') as IDBRequest<Kept | undefined>);
