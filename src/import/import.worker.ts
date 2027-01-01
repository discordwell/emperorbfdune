// Finds the game in what the player chose and copies it into the storage of the browser. Nothing is sent anywhere.

import type { GameFile } from './formats/gamefile';
import { PARTS, recognise } from './recognise';
import { Keeper } from './storage';

export type Order = GameFile[];
export type News =
  /** How many files of the game there are, and how many bytes of each part still have to be copied. */
  | { kind: 'found'; count: number; sizes: Record<string, number> }
  | { kind: 'copied'; part: string; bytes: number }
  | { kind: 'kept'; part: string }
  | { kind: 'done' }
  | { kind: 'failed'; isFull: boolean; reason: string };

const tell = (news: News): void => self.postMessage(news);

/** One order after the other: two at a time would want to write the same files. */
let before = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<Order>) => { before = before.then(() => copy(data)); };

async function copy(data: Order): Promise<void> {
  try {
    const found = await recognise(data);
    const keeper = await Keeper.open();
    const wanted = [...await keeper.expect(found)];
    const parts = PARTS.map(({ id, owns }) => ({ id, files: wanted.filter(([name]) => owns(name)) })).filter(({ files }) => files.length > 0);
    tell({ kind: 'found', count: found.size, sizes: Object.fromEntries(parts.map(({ id, files }) => [id, files.reduce((sum, [, blob]) => sum + blob.size, 0)])) });
    for (const { id, files } of parts) {
      for (const [name, blob] of files) await keeper.copy(name, blob, bytes => tell({ kind: 'copied', part: id, bytes }));
      tell({ kind: 'kept', part: id });
    }
    tell({ kind: 'done' });
  } catch (error) {
    tell({ kind: 'failed', isFull: error instanceof DOMException && error.name === 'QuotaExceededError', reason: String(error) });
  }
}
