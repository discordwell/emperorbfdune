// The game's files for the page. A battle needs hundreds of small ones, and each request of its own costs the way to the
// server and back. So what is asked for in one moment comes in one piece, and what came over a line is kept for the next battle.

import { later } from '../utils/Later';
import { areFilesKept, keepFiles, keptFiles } from './keptFiles';
import { cut, PACK, readPack, type PackedFile } from './pack';

interface Wish { address: string; give: (file: PackedFile) => void; fail: (error: unknown) => void }

/** Milliseconds in which wishes gather. */
const MOMENT = 4;
/** A browser opens six connections to one server, and music and pictures need some of them. */
const AT_ONCE = 4;

let waiting: Wish[] = [];
let underWay = 0;
let isGathering = false;
/** A web server that only hands out single files says so once. */
let hasPacks = true;
const ahead = new Map<string, Promise<PackedFile>>();

/** One of the game's files by its address, e.g. /extracted/MODEL0001/rules.txt, as it is written; null if there is none. For some of its bytes: withParts() */
export function openFile(address: string): Promise<PackedFile> {
  const coming = ahead.get(address);
  if (coming) {
    ahead.delete(address);
    return coming;
  }
  return new Promise((give, fail) => {
    waiting.push({ address, give, fail });
    gather();
  });
}

/** These will be opened soon, one after the other: they come together, and wait here. */
export function fetchAhead(addresses: readonly string[]): Promise<PackedFile[]> {
  return Promise.all([...new Set(addresses)].map(address => {
    const file = ahead.get(address) ?? openFile(address);
    ahead.set(address, file);
    // Who opens it then tries again
    return file.catch(() => { ahead.delete(address); return null; });
  }));
}

export async function openText(address: string, encoding = 'utf-8'): Promise<string | null> {
  const file = await openFile(address);
  return file && new TextDecoder(encoding).decode(file);
}

function gather(): void {
  if (isGathering || underWay >= AT_ONCE || waiting.length === 0) return;
  isGathering = true;
  setTimeout(() => {
    isGathering = false;
    const wishes = waiting;
    waiting = [];
    underWay++;
    void fetchTogether(wishes).catch(error => { for (const { fail } of wishes) fail(error); }).finally(() => { underWay--; gather(); });
  }, MOMENT);
}

async function fetchTogether(wishes: Wish[]): Promise<void> {
  const kept = await keptFiles(wishes.map(({ address }) => address));
  const open = wishes.filter(({ address, give }) => {
    const file = kept.get(address);
    if (file) give(file);
    return !file;
  });
  if (open.length === 0) return;
  const fresh = new Map<string, Uint8Array<ArrayBuffer>>();
  const take = ({ address, give }: Wish, file: PackedFile): void => {
    // A copy: who asked may hand the memory on
    if (file && areFilesKept()) fresh.set(address, file.slice());
    give(file);
  };
  const answer = hasPacks ? await fetch(PACK, { method: 'POST', body: JSON.stringify(open.map(({ address }) => address)) }) : null;
  if (answer?.ok && answer.body) await readPack(answer.body, (place, file) => take(open[place], file));
  else {
    hasPacks = false;
    await Promise.all(open.map(async wish => {
      const [address, parts] = wish.address.split('?');
      const single = await fetch(address.split('/').map(encodeURIComponent).join('/'));
      const file = single.ok ? new Uint8Array(await single.arrayBuffer()) : null;
      take(wish, file && parts ? cut(file, parts) : file);
    }));
  }
  if (fresh.size > 0) later(() => keepFiles(fresh));
}
