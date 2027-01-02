import type { FinerNews, FinerOrder, FinerWork } from './finer.worker';

/** ms after its last answer until a worker goes, with its memory. */
const IDLE = 15_000;

/** A worker that is there as long as somebody waits for it. */
class Hand {
  private worker: Worker | null = null;
  private leaving: ReturnType<typeof setTimeout> | undefined;
  private readonly waiting = new Map<number, (get: FinerNews['get']) => void>();
  private orders = 0;

  /** Who waits gets nothing any more: what he has stays as it is. */
  private dismiss(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const answer of this.waiting.values()) answer(null);
    this.waiting.clear();
  }

  private hire(): Worker {
    const made = new Worker('/dist/finer.worker.js');
    made.onmessage = ({ data: { id, get } }: MessageEvent<FinerNews>) => {
      this.waiting.get(id)?.(get);
      this.waiting.delete(id);
      if (!this.waiting.size) this.leaving = setTimeout(() => this.dismiss(), IDLE);
    };
    made.onerror = error => { console.warn('Nothing finer can be made here:', error.message); this.dismiss(); };
    return made;
  }

  ask(order: Omit<FinerOrder, 'id'>): Promise<FinerNews['get']> {
    clearTimeout(this.leaving);
    this.worker ??= this.hire();
    const id = ++this.orders;
    return new Promise(resolve => {
      this.waiting.set(id, resolve);
      this.worker!.postMessage({ ...order, id });
    });
  }
}

/** One for the many models, and one for the ground, so that neither waits for the other. */
const hands = { models: new Hand(), ground: new Hand() };

/** Made beside the game, in the order asked for; null where that cannot be done. */
export function askFiner<Kind extends keyof FinerWork>(kind: Kind, ask: FinerWork[Kind]['ask']): Promise<FinerWork[Kind]['get'] | null> {
  if (typeof Worker === 'undefined') return Promise.resolve(null);
  return (kind === 'forms' ? hands.models : hands.ground).ask({ kind, ask } as Omit<FinerOrder, 'id'>) as Promise<FinerWork[Kind]['get'] | null>;
}
