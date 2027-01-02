/**
 * Each browser keeps the battle it fights with others, for the case that nobody is left who has it: two people who load
 * their pages anew at the same time, or who both go to bed. One minute old at most; a page that is being left writes down
 * its last moment. And it keeps where that battle was: the main menu leads back to it (leftBattle).
 */
import { battleTitle } from '../campaign/battleTitle';
import { openBattleFile, packAtOnce, packBattle, type KeptBattle } from '../core/save/SaveFile';
import type { GameContext } from '../core/GameContext';
import { takeAtOnce, takeBattle } from '../twin/twin';
import { roomOfAddress } from './enterRoom';
import type { PersonId } from './RoomState';

const NAME = 'ebfd_together', EVERY = 60_000;
const LEFT = 'ebfd_left_battle';
/** ms for which the introducing program remembers a room without people (ROOM_STAYS in server/introduce.js) */
const ROOM_STAYS = 12 * 3600_000;

/** `gone`: for whom a computer played already. Nobody waits for them again. */
export interface OwnCopy { saved: KeptBattle; gone: PersonId[] }
/** What of a battle only its line knows: who fights it, and who has gone */
export interface Kept { id: string; others(): string[]; gone(): PersonId[] }

/** The battle with others that this browser has not seen the end of, or null. */
export function leftBattle(): { room: string; note: string; time: number } | null {
  const left = JSON.parse(localStorage.getItem(LEFT) ?? 'null') as ReturnType<typeof leftBattle>;
  return left && Date.now() - left.time < ROOM_STAYS ? left : null;
}
export const forgetLeftBattle = (): void => localStorage.removeItem(LEFT);

const textOf = (bytes: Uint8Array): string => {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
};

/** From now on. `now`: this very moment. `end`: the battle is over. */
export function keepOwnCopy(ctx: GameContext, { id, others, gone }: Kept): { now(): Promise<void>; end(): void } {
  let keptAt = ctx.game.getTickCount();
  const noteLeft = (): void => {
    const room = roomOfAddress(), names = others();
    if (room) localStorage.setItem(LEFT, JSON.stringify({ room, note: `${names.length ? `With ${names.join(', ')}, ` : ''}${battleTitle(ctx.setup)}`, time: Date.now() }));
  };
  const now = async (): Promise<void> => {
    keptAt = ctx.game.getTickCount();
    noteLeft();
    await takeBattle(ctx, '').then(packBattle).then(file => write({ id, file, gone: gone() })).catch(error => console.warn('The battle with the others is not kept here:', error));
  };
  noteLeft();
  const timer = setInterval(() => { if (ctx.game.getTickCount() !== keptAt) void now(); }, EVERY);
  const leave = (): void => {
    if (ctx.game.getTickCount() === 0) return;
    const battle = takeAtOnce(ctx);
    if (battle) try { sessionStorage.setItem(NAME, JSON.stringify({ id, file: textOf(packAtOnce(battle)), gone: gone() })); } catch { /* no room: then the one in the database */ }
  };
  // A phone throws a page out without another word once it is hidden
  const hide = (): void => { if (document.hidden) leave(); };
  window.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', hide);
  const end = (): void => {
    clearInterval(timer);
    window.removeEventListener('pagehide', leave);
    document.removeEventListener('visibilitychange', hide);
    sessionStorage.removeItem(NAME);
    forgetLeftBattle();
    void write({ id: '', file: new Uint8Array(0), gone: [] }).catch(() => {});
  };
  return { now, end };
}

/** What this browser has of that battle: the newest. */
export async function ownCopyOf(id: string): Promise<OwnCopy | null> {
  const found: OwnCopy[] = [];
  const left = JSON.parse(sessionStorage.getItem(NAME) ?? 'null') as { id: string; file: string; gone?: PersonId[] } | null;
  const inTab: Stored | null = left && { ...left, file: Uint8Array.from(atob(left.file), letter => letter.charCodeAt(0)) };
  for (const one of [inTab, await read().catch(() => undefined)]) {
    if (one?.id === id) await openBattleFile(one.file).then(saved => found.push({ saved, gone: one.gone ?? [] }), () => {});
  }
  return found.sort((a, b) => b.saved.info.tick - a.saved.info.tick)[0] ?? null;
}

interface Stored { id: string; file: Uint8Array<ArrayBuffer>; gone?: PersonId[] }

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

const write = (battle: Stored): Promise<unknown> => transact('readwrite', store => store.put(battle, 'last'));
const read = (): Promise<Stored | undefined> => transact('readonly', store => store.get('last') as IDBRequest<Stored | undefined>);
