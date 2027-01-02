// Enlarges pictures, the most wanted first, and keeps what it has made. Only enlarged.ts talks to it.

import type { Picture } from '../../import/formats/tga';
import { Card } from './card';
import { checksum, keepPicture, keptPicture } from './kept';
import program from './kernels.wasm';
import { enlarge, type Hands, type Times } from './layers';
import { readNet } from './net';
import { Processor } from './processor';
import numbers from './small.net';
import './small.net.licence.js';

export type Order =
  | { kind: 'enlarge'; id: number; name: string; picture: Picture; by: Times; wanted: number }
  /** Somebody else asks for the same one. */
  | { kind: 'wanted'; id: number; wanted: number };
/** `slice`: the longest that the graphics card has worked for us without a rest, in milliseconds; 0 without one. Only for tools/sharp/browser.mjs. */
export interface Made { id: number; picture: Picture | null; slice: number }

interface Job { id: number; name: string; picture: Picture; by: Times; wanted: number; sum: string }

/** Raise it when the same picture comes out otherwise than before: the kept ones are made anew. */
const WAY = '1';

const jobs = new Map<number, Job>();
/** Questions whether a picture is kept, that wait for their answer. */
const looking = new Set<Promise<void>>();
let hands: Promise<Hands> | null = null;
/** That `hands` use, if one does. */
let card: Card | null = null;
let isBusy = false;

const tell = (id: number, picture: Picture | null): void => {
  self.postMessage({ id, picture, slice: card?.longest ?? 0 } satisfies Made, { transfer: picture ? [picture.pixels.buffer] : [] });
};

async function open(): Promise<Hands> {
  const net = readNet(numbers);
  const processor = await Processor.open(net, program);
  // tools/sharp/browser.mjs names the worker: no card, or also one that is only played
  const found = self.name === 'processor' ? null : await Card.open(net, processor, self.name === 'played').catch(error => { console.warn('The graphics card does not enlarge:', error); return null; });
  if (found && await countsRight(found, processor, net.layers.length)) card = found;
  return { net, processor, maker: card ?? processor };
}

/** A card, or the program between it and the browser, can count wrongly without a word. */
async function countsRight(tried: Card, processor: Processor, rim: number): Promise<boolean> {
  const size = 24, across = size + 2 * rim;
  const picture = Float32Array.from({ length: across * across * 4 }, (_, i) => i % 4 === 3 ? 0 : (i * 7919 >> 4) % 256 / 255);
  const right = (await processor.make(picture, size, size)).slice();
  const made = await tried.make(picture, size, size).catch(() => null);
  if (made?.every((v, i) => Math.abs(v - right[i]) < 0.004)) return true;
  console.warn('The graphics card counts otherwise than the processor, so it does not enlarge.');
  return false;
}

self.onmessage = async ({ data }: MessageEvent<Order>) => {
  if (data.kind === 'wanted') {
    const job = jobs.get(data.id);
    if (job) job.wanted = data.wanted;
    return;
  }
  const { id, name, picture, by, wanted } = data;
  const job = { id, name, picture, by, wanted, sum: checksum(name, picture, by) };
  jobs.set(id, job);
  const look = lookFor(job);
  looking.add(look);
  await look;
  looking.delete(look);
  if (jobs.size && !isBusy) void work();
};

/** What is kept is answered at once. */
async function lookFor({ id, sum }: Job): Promise<void> {
  const kept = await keptPicture(WAY, sum).catch(() => null);
  if (!kept) return;
  jobs.delete(id);
  tell(id, kept);
}

async function work(): Promise<void> {
  isBusy = true;
  for (;;) {
    // Else the first one asked for would be begun before the others are known
    while (looking.size) await Promise.all(looking);
    // Of two that are wanted alike the one that came first
    let job: Job | null = null;
    for (const other of jobs.values()) if (!job || other.wanted > job.wanted) job = other;
    if (!job) break;
    jobs.delete(job.id);
    const picture = await make(job).catch(error => { console.warn(`${job.name} is not enlarged:`, error); return null; });
    const kept = picture && keepPicture(WAY, job.sum, picture);
    tell(job.id, picture);
    await kept?.catch(error => console.warn('An enlarged picture is not kept:', error));
    // Somebody may have said meanwhile what he wants more
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  isBusy = false;
}

async function make({ name, picture, by }: Job): Promise<Picture> {
  const all = await (hands ??= open());
  try {
    return await enlarge(all, name, picture, by);
  } catch (error) {
    if (all.maker === all.processor) throw error;
    console.warn('The graphics card stops enlarging:', error);
    hands = Promise.resolve({ ...all, maker: all.processor });
    return enlarge(await hands, name, picture, by);
  }
}
