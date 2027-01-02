import type { Picture } from '../../import/formats/tga';
import type { Made, Order } from './enlarge.worker';
import type { Times } from './layers';

/** So long after its last answer the worker goes, with its memory and what it has of the graphics card. */
const IDLE = 15_000;

interface Asked { id: number; wanted: number; promise: Promise<Picture | null>; answer(picture: Picture | null): void }

/** By name and size. */
const asked = new Map<string, Asked>();
/** Null where this machine cannot do it. */
let worker: Worker | null | undefined;
let leaving: ReturnType<typeof setTimeout> | undefined;
let count = 0;

const tell = (order: Order): void => worker?.postMessage(order);

/**
 * A picture of the game twice or four times as large, made in this browser out of the player's own and kept there. Null where the
 * machine cannot do it. The most wanted come first: of two alike the one asked for first, and who asks for one again that is not
 * ready yet adds to how much it is wanted. `picture` is as openPicture gives it, and stays the caller's. What comes back has the
 * alpha of splitHouse in Shelf.ts already if its name has a "=", and belongs on the graphics card and nowhere else.
 */
export function enlarged(name: string, picture: Picture, by: Times, wanted = 1): Promise<Picture | null> {
  const key = `${by} ${name.toLowerCase()}`, before = asked.get(key);
  if (before) {
    before.wanted += wanted;
    tell({ kind: 'wanted', id: before.id, wanted: before.wanted });
    return before.promise;
  }
  if (worker === undefined) worker = hire();
  if (!worker) return Promise.resolve(null);
  clearTimeout(leaving);
  let answer: Asked['answer'] = () => {};
  const promise = new Promise<Picture | null>(resolve => { answer = resolve; });
  const id = count++;
  asked.set(key, { id, wanted, promise, answer: made => { asked.delete(key); answer(made); } });
  tell({ kind: 'enlarge', id, name: name.toLowerCase(), picture, by, wanted });
  return promise;
}

function hire(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  const hired = new Worker('/dist/enlarge.worker.js');
  hired.onmessage = ({ data: { id, picture } }: MessageEvent<Made>) => {
    for (const one of asked.values()) if (one.id === id) { one.answer(picture); break; }
    if (asked.size) return;
    leaving = setTimeout(() => { hired.terminate(); worker = undefined; }, IDLE);
  };
  hired.onerror = event => {
    console.warn('Pictures are not enlarged:', event.message);
    hired.terminate();
    worker = null;
    for (const one of [...asked.values()]) one.answer(null);
  };
  return hired;
}
