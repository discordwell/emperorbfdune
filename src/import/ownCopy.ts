/** The header by which the service worker marks what comes from the player's own copy. */
export const OWN_COPY = 'X-Own-Copy';

/**
 * What a source of the game's files must have to be complete. Not rules.txt: folders converted for
 * an older version have that one too, but neither this list nor the sound tables.
 */
export const SIGN = '/assets/models/original.json';

// The start page lives on under the game and goes on copying there. Both are built by themselves, so all they know of
// each other stands on the document.
const page = (): HTMLElement => document.documentElement;
const SHOW = 'own-files:show', NEWS = 'own-files:news', ARRIVED = 'own-files:arrived';

/** Whether the game runs from files that the player gave to this browser. start.ts has found out before the game begins. */
export const hasOwnCopy = (): boolean => page().hasAttribute('data-own-copy');
export const markOwnCopy = (): void => page().setAttribute('data-own-copy', '');

/** Which files the web server has, or null if it does not say so or they are the player's own. */
export const filesVersion = (): string | null => typeof document === 'undefined' ? toldToWorker : page().getAttribute('data-files');
export const markFilesVersion = (version: string): void => page().setAttribute('data-files', version);
/** A worker has no document: the page tells it. */
let toldToWorker: string | null = null;
export const tellFilesVersion = (version: string | null): void => { toldToWorker = version; };

/** The server has files for its owner, and lets this browser have them (ownServer.ts). */
export const isServerOpen = (): boolean => page().hasAttribute('data-own-server');
export const markServerOpen = (): void => page().setAttribute('data-own-server', '');

/** Percent of the files that are on their way, or null. */
export const copying = (): number | null => page().dataset.copying === undefined ? null : Number(page().dataset.copying);

export function tellCopying(percent: number | null): void {
  if (percent === copying()) return;
  if (percent === null) delete page().dataset.copying;
  else page().dataset.copying = String(percent);
  window.dispatchEvent(new Event(NEWS));
}

export function onCopying(run: () => void, signal: AbortSignal): void {
  window.addEventListener(NEWS, run, { signal });
}

/** Another part of the files can be read from now on: sound, films, the disc of a house. Or the rest of it will not come. */
export const tellArrived = (): boolean => window.dispatchEvent(new Event(ARRIVED));
export const onArrived = (run: () => void, signal?: AbortSignal): void => window.addEventListener(ARRIVED, run, { signal });

/** The start page over the running game. */
export const showFiles = (): boolean => window.dispatchEvent(new Event(SHOW));
export const onShowFiles = (run: () => void): void => window.addEventListener(SHOW, run);
