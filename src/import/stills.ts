// A small picture and the length of each film in a list. To find one the film has to be decoded up to its first good picture, so it is done when it comes into view, and kept.

import type { Face, FilmNews, FilmOrder } from './film.worker';

/** The browser's store for them. */
export const STILLS = 'stills-1';
const SECONDS = 'X-Seconds';
const AT_ONCE = 4;

export interface Still { picture: Blob; seconds: number }

/** Somebody's face out of a film, as a square picture. */
export function portrait(address: string, face: Face): Promise<Blob> {
  return findOnce(`${address}?second=${face.second}`, async () => {
    const worker = hire();
    try { return await ask(worker, { kind: 'still', address, face }); } finally { worker.terminate(); }
  }).then(({ picture }) => picture);
}

async function findOnce(key: string, decode: () => Promise<Still>): Promise<Still> {
  // A browser has no store for a page from another machine at home, without https
  if (!isSecureContext) return decode();
  const kept = await caches.open(STILLS);
  const known = await kept.match(key);
  if (known) return { picture: await known.blob(), seconds: Number(known.headers.get(SECONDS)) };
  const still = await decode();
  await kept.put(key, new Response(still.picture, { headers: { [SECONDS]: String(still.seconds) } }));
  return still;
}

const hire = (): Worker => new Worker('/dist/film.worker.js');

function ask(worker: Worker, order: FilmOrder): Promise<Still> {
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<FilmNews>) => {
      if (data.kind === 'still') resolve(data);
      else if (data.kind === 'failed') reject(new Error(data.reason));
    };
    worker.onerror = ({ message }) => reject(new Error(message));
    worker.postMessage(order);
  });
}

export class Stills {
  private readonly shown = new Map<Element, { address: string; show: (still: Still) => void }>();
  /** Those in view that have none yet, from the top down. */
  private waiting: Element[] = [];
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private busy = 0;
  private isPaused = false;
  private readonly observer: IntersectionObserver;

  /** `root` is what scrolls. */
  constructor(root: Element) {
    this.observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        this.waiting = this.waiting.filter(element => element !== target);
        if (isIntersecting) this.waiting.push(target);
      }
      this.goOn();
    }, { root, rootMargin: '100px' });
  }

  watch(element: Element, address: string, show: (still: Still) => void): void {
    this.shown.set(element, { address, show });
    this.observer.observe(element);
  }

  /** A film that plays needs the processor for itself. */
  pause(isPaused: boolean): void {
    this.isPaused = isPaused;
    this.goOn();
  }

  close(): void {
    this.observer.disconnect();
    this.waiting = [];
    for (const worker of this.workers) worker.terminate();
  }

  private goOn(): void {
    while (!this.isPaused && this.busy < AT_ONCE && this.waiting.length > 0) {
      const element = this.waiting.shift()!;
      this.observer.unobserve(element);
      const { address, show } = this.shown.get(element)!;
      this.busy++;
      this.find(address).then(show, error => console.warn(`No picture of ${address}:`, error)).finally(() => {
        this.busy--;
        this.goOn();
      });
    }
  }

  private find(address: string): Promise<Still> {
    const worker = this.idle.pop() ?? this.hire();
    return findOnce(address, () => ask(worker, { kind: 'still', address })).finally(() => this.idle.push(worker));
  }

  private hire(): Worker {
    const worker = hire();
    this.workers.push(worker);
    return worker;
  }
}
