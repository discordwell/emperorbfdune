// Finds the game in what the player chose, or takes it from a server that has it for him, and copies it into the storage of
// the browser. What he chose is sent nowhere.

import type { GameFile } from './formats/gamefile';
import { FileOnServer, Refused, serverAddress, type ServerFile } from './ownServer';
import { PARTS, recognise } from './recognise';
import { Keeper } from './storage';

/** How far something is. */
export interface Share { bytes: number; of: number }
export type Order =
  | { kind: 'given'; files: GameFile[] }
  /** Not `isKept`: they are only read there, one by one, as the game needs them. */
  | { kind: 'onServer'; files: ServerFile[]; isKept: boolean };
export type News =
  /** How many files of the game there are, and how many bytes of each part, with those that are here already. */
  | { kind: 'found'; order: Order['kind']; count: number; parts: Record<string, Share> }
  | { kind: 'copied'; part: string; bytes: number }
  | { kind: 'kept'; part: string }
  | { kind: 'done'; order: Order['kind'] }
  | { kind: 'failed'; order: Order['kind']; isFull: boolean; reason: string };

/** Two tabs would write the same files. */
const LOCK = 'own-files';
/** Milliseconds until the server, or the other tab, is asked again. */
const PATIENCE = 3000;

const tell = (news: News): void => self.postMessage(news);
const sleep = (): Promise<void> => new Promise(done => setTimeout(done, PATIENCE));
const isFull = (error: unknown): boolean => error instanceof DOMException && error.name === 'QuotaExceededError';
const partOf = (name: string): string => PARTS.find(({ owns }) => owns(name))!.id;

/** What the player gives comes before what the server has: that one stops, and the page asks for it again afterwards. */
let givenOrders = 0;
class Overtaken extends Error {}

/** One order after the other: two at a time would want to write the same files. */
let before = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<Order>) => {
  if (data.kind === 'given') givenOrders++;
  before = before.then(() => data.kind === 'given' ? copy(data.files) : load(data.files, data.isKept)).then(() => tell({ kind: 'done', order: data.kind }), error => {
    if (!(error instanceof Overtaken)) tell({ kind: 'failed', order: data.kind, isFull: isFull(error), reason: String(error) });
  });
};

function tellFound(order: Order['kind'], all: Iterable<[string, { size?: number }]>, wanted: ReadonlyMap<string, unknown>): void {
  const parts: Record<string, Share> = {};
  let count = 0;
  for (const [name, { size = 0 }] of all) {
    const share = parts[partOf(name)] ??= { bytes: 0, of: 0 };
    share.of += size;
    if (!wanted.has(name)) share.bytes += size;
    count++;
  }
  tell({ kind: 'found', order, count, parts });
}

async function copy(given: GameFile[]): Promise<void> {
  givenOrders--;
  const found = await recognise(given);
  const keeper = await Keeper.open();
  const wanted = await keeper.expect(found);
  tellFound('given', found, wanted);
  await keep([...wanted], async (name, blob, onProgress) => keeper.copy(name, blob, onProgress));
}

async function load(files: ServerFile[], isKept: boolean): Promise<void> {
  const known = files.filter(({ name, size }) => size && PARTS.some(({ owns }) => owns(name)));
  for (;;) {
    const isMine = await navigator.locks.request(LOCK, { ifAvailable: true }, async lock => {
      if (!lock) return false;
      const keeper = await Keeper.open();
      const wanted = await keeper.expectFromServer(Object.fromEntries(known.map(({ name, size, file }) => [name, { size: size!, file }])));
      if (!isKept) return true;
      tellFound('onServer', known.map(file => [file.name, file]), wanted);
      await keep([...wanted], async (name, { file, size }, onProgress) => {
        const { quota = Infinity, usage = 0 } = await navigator.storage.estimate();
        if (quota - usage < size) throw new DOMException('There is no more room.', 'QuotaExceededError');
        await patiently(() => keeper.copy(name, new FileOnServer(serverAddress(file), 0, size, 'low'), at => {
          onProgress(at);
          stopIfOvertaken();
        }, true));
      });
      return true;
    });
    if (isMine) return;
    stopIfOvertaken();
    await sleep();
  }
}

function stopIfOvertaken(): void {
  if (givenOrders > 0) throw new Overtaken();
}

/** In the order in which they stand. `copyOne` says again and again how far its file is. */
async function keep<T>(files: [string, T][], copyOne: (name: string, file: T, onProgress: (at: number) => void) => Promise<void>): Promise<void> {
  for (const [i, [name, file]] of files.entries()) {
    const part = partOf(name);
    let before = 0;
    await copyOne(name, file, at => {
      tell({ kind: 'copied', part, bytes: at - before });
      before = at;
    });
    if (!files.slice(i + 1).some(([other]) => partOf(other) === part)) tell({ kind: 'kept', part });
  }
}

/** The line may be gone for a while. */
async function patiently(run: () => Promise<void>): Promise<void> {
  for (;;) {
    try {
      return await run();
    } catch (error) {
      if (error instanceof Refused || error instanceof Overtaken || isFull(error)) throw error;
      await sleep();
      stopIfOvertaken();
    }
  }
}
