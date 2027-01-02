/** What engines.mjs runs, in Node and in a worker of a page. */
import { hashGame } from '../../src/core/SimulationHash';
import { createBattle, step } from './battle';
import { FIGHT, PEACE, fight } from './fight';

/** So many steps of the fight before the clock starts */
const WARM_UP = 100;
/** A worker begins at 0, before its code has come. Node has done other things before. */
const BORN = typeof WorkerGlobalScope === 'undefined' ? performance.now() : 0;

export interface Measured { median: number; most: number; check: number }
/** `first`: how long it took from nothing to the end of the first step, in ms */
export interface Prepared { first: number; go(steps: number): Measured }

export async function prepare(root: string, living: number): Promise<Prepared> {
  const ctx = await createBattle(root, FIGHT), act = fight(ctx, living);
  step(ctx);
  const first = performance.now() - BORN;
  for (let i = 1; i < PEACE + WARM_UP; i++) { act(); step(ctx); }
  return {
    first,
    go(steps) {
      const times = new Float64Array(steps);
      for (let i = 0; i < steps; i++) {
        act();
        const began = performance.now();
        step(ctx);
        times[i] = performance.now() - began;
      }
      times.sort();
      return { median: times[steps >> 1], most: times[Math.floor(steps * 0.95)], check: hashGame(ctx) };
    },
  };
}

if (typeof WorkerGlobalScope !== 'undefined') {
  let prepared: Prepared;
  const answer = async ({ living, steps }: { living?: number; steps?: number }): Promise<number | Measured> => {
    if (living === undefined) return prepared.go(steps!);
    prepared = await prepare('', living);
    return prepared.first;
  };
  const listen = (to: Pick<MessagePort, 'onmessage' | 'postMessage'>): void => { to.onmessage = ({ data }) => void answer(data).then(result => to.postMessage(result), reportError); };
  if ('onconnect' in self) self.onconnect = ({ ports: [port] }: MessageEvent) => listen(port); else listen(self as unknown as MessagePort);
}
