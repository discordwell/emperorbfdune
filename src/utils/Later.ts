/**
 * What a battle will need soon but not for its first picture: loaded while it already runs, a few things at a time,
 * in the order asked for. Whoever needs something at once loads it past this list.
 */
type Job = () => unknown;

const AT_ONCE = 4;
/** So long at most one waits for a pause between two pictures, in milliseconds. */
const PATIENCE = 60;

const jobs: Job[] = [];
let running = 0;
let isOpen = false;

/** Resolves in a pause between two pictures: for work that would hold one up. */
export const pause = (): Promise<void> => new Promise(resolve => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: PATIENCE });
  else setTimeout(resolve, 20);
});

let channel: MessageChannel | null = null;
const due: (() => void)[] = [];
/** Runs in a task of its own as soon as the picture that is being made is handed over: until the next one there is mostly time, and that one comes first if there is none. */
export function afterPicture(work: () => void): void {
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => due.shift()?.();
  }
  due.push(work);
  channel.port2.postMessage(null);
}

export function later(job: Job): void {
  jobs.push(job);
  if (isOpen) next();
}

/** The first picture stands: from now on there is time for the rest. */
export function openLater(): void {
  isOpen = true;
  for (let i = running; i < AT_ONCE; i++) next();
}

/** How much still waits or is under way. */
export const laterCount = (): number => jobs.length + running;

function next(): void {
  if (running >= AT_ONCE) return;
  const job = jobs.shift();
  if (!job) return;
  running++;
  // What it needs has mostly come already, so without the pause one model after the other would be made in one go
  void pause().then(job).catch(error => console.error('Loading in the background:', error)).finally(() => { running--; next(); });
}
