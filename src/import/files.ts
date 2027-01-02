// The game's files for the page. A battle needs hundreds of small ones, and each request of its own costs the way to the
// server and back. So what is asked for in one moment comes in one piece, and what came over a line is kept for the next battle.

import { later } from '../utils/Later';
import { areFilesKept, keepFiles, keptFiles } from './keptFiles';
import { OWN_COPY } from './ownCopy';
import { cut, openPack, PACK, readPack, type PackedFile } from './pack';

interface Wish { address: string; give: (file: PackedFile) => void; fail: (error: unknown) => void }

/** Milliseconds in which wishes gather. */
const MOMENT = 4;
/** A browser opens six connections to one server, and music and pictures need some of them. */
const AT_ONCE = 4;

/** The ground of a map is megabytes, and from a disc it has to be made first: nobody else shall wait for it. */
const IS_GROUND = /^\/assets\/maps\/terrain\/|\/(test\.CPT|texture\.dat)\?/;

/** Packs of grounds that are on their way */
const grounds = new Set<AbortController>();
/** Another map is wanted now: what still comes of the one before would only hold it up. */
export function dropGrounds(): void { for (const one of grounds) one.abort(); }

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

/** What has been asked for so far is on its way when this resolves. For who is about to keep the page busy. */
export const sent = (): Promise<void> => new Promise(resolve => setTimeout(resolve, MOMENT));

function gather(): void {
  if (isGathering || underWay >= AT_ONCE || waiting.length === 0) return;
  isGathering = true;
  setTimeout(() => {
    isGathering = false;
    const wishes = waiting;
    waiting = [];
    for (const isGround of [false, true]) {
      const some = wishes.filter(({ address }) => IS_GROUND.test(address) === isGround), stop = new AbortController();
      if (some.length === 0) continue;
      underWay++;
      if (isGround) grounds.add(stop);
      void fetchTogether(some, stop.signal).catch(error => { for (const { fail } of some) fail(error); }).finally(() => { underWay--; grounds.delete(stop); gather(); });
    }
  }, MOMENT);
}

async function fetchTogether(wishes: Wish[], signal: AbortSignal): Promise<void> {
  const kept = await keptFiles(wishes.map(({ address }) => address));
  const open = wishes.filter(({ address, give }) => {
    const file = kept.get(address);
    if (file) give(file);
    return !file;
  });
  if (open.length === 0) return;
  signal.throwIfAborted();
  const fresh = new Map<string, Uint8Array<ArrayBuffer>>();
  const take = ({ address, give }: Wish, file: PackedFile): void => {
    // A copy: who asked may hand the memory on
    if (file && areFilesKept()) fresh.set(address, file.slice());
    give(file);
  };
  const answer = hasPacks ? await fetch(PACK, { method: 'POST', body: JSON.stringify(open.map(({ address }) => address)), signal }) : null;
  const give = (place: number, file: PackedFile): void => take(open[place], file);
  if (answer?.ok && answer.headers.has(OWN_COPY)) openPack(new Uint8Array(await answer.arrayBuffer()), give);
  else if (answer?.ok && answer.body) await readPack(answer.body, give);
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
