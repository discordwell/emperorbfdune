// Comes before the game: looks whether its files are there, and lets the player choose them if not.

import type { GameFile } from './formats/gamefile';
import type { News, Order } from './import.worker';
import { markFilesVersion, markOwnCopy, onShowFiles, OWN_COPY, SIGN, tellArrived, tellCopying } from './ownCopy';
import { canPlay, PARTS, stateOf, type Part } from './recognise';
import { canStore, forget, look, type Kept } from './storage';

const GAME = '/dist/game.js';
/** Asks for this page although the game could start: /?files */
const WISH = 'files';

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const megabytes = (bytes: number): string => bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;

let worker: Worker | null = null;
let kept: Kept = { files: new Map(), lacking: new Set() };
/** What is being copied, by the part it belongs to. */
let copying: Map<string, { bytes: number; of: number }> = new Map();
let isLooking = false;
/** All that is to be copied, for the menu of the game. */
let whole = { bytes: 0, of: 0 };
/** The game has begun, and this page lies over it when it is asked for. */
let isPlaying = false;
/** The game below has read files that have been replaced since. */
let isOutdated = false;

async function gameAnswers(): Promise<boolean> {
  const response = await fetch(SIGN).catch(() => null);
  const isThere = response !== null && response.ok && !response.headers.get('Content-Type')?.includes('html');
  if (!isThere) return false;
  const version = response.headers.get('ETag') ?? response.headers.get('Last-Modified');
  if (response.headers.has(OWN_COPY)) markOwnCopy();
  else if (version) markFilesVersion(version);
  return true;
}

/** The service worker answers for the files from its first visit on, but not on a page that was loaded past it. */
async function serviceWorkerAnswers(): Promise<void> {
  const { serviceWorker } = navigator;
  if (serviceWorker.controller) return;
  const taken = new Promise<void>(resolve => serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
  const registration = await serviceWorker.ready;
  registration.active?.postMessage('claim');
  await taken;
}

async function begin(): Promise<void> {
  // Without the option the browser may take what sw.js imports from its cache, and never see a new version.
  const canKeep = isSecureContext && 'serviceWorker' in navigator && await canStore() && await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    .then(() => true, error => { console.warn('No service worker:', error); return false; });
  const isWished = new URLSearchParams(location.search).has(WISH);
  if (!isWished && await gameAnswers()) return play();
  kept = await look();
  if (!isWished && canKeep && canPlay(kept)) {
    await serviceWorkerAnswers();
    if (await gameAnswers()) return play();
  }
  showPage(canKeep);
}

function play(): void {
  isPlaying = true;
  element('start').hidden = true;
  element('loading-screen').style.display = 'flex';
  // Not part of this file: the game is built by itself.
  void import(GAME);
}

/** Over the menu of the game, which goes on below. */
async function showOverGame(): Promise<void> {
  kept = await look();
  if (!element('start-play').onclick) setUp();
  element('start').hidden = false;
  drawNow();
  element('start-play').focus();
}

function goBack(): void {
  if (!canPlay(kept)) return;
  if (isOutdated) return location.replace(withoutWish());
  element('start').hidden = true;
}

function showPage(canKeep: boolean): void {
  element('loading-screen').style.display = 'none';
  element('start').hidden = false;
  if (!canKeep) {
    for (const button of document.querySelectorAll<HTMLButtonElement>('#start-area button')) button.disabled = true;
    return note(isSecureContext ? 'This browser window keeps no files. Try a normal window, not a private one.' : 'Open this page by https, or as http://localhost on this computer.');
  }
  setUp();
  draw();
}

function setUp(): void {
  const images = element<HTMLInputElement>('start-images');
  const folder = element<HTMLInputElement>('start-folder');
  for (const [button, input] of [['start-choose-images', images], ['start-choose-folder', folder]] as const) {
    element(button).onclick = () => input.click();
    input.onchange = () => {
      take([...input.files ?? []].map(file => ({ path: file.webkitRelativePath || file.name, blob: file })));
      input.value = '';
    };
  }
  // A phone has no folders to choose.
  for (const id of ['start-choose-folder', 'start-help-folder']) element(id).hidden = !('webkitdirectory' in folder) || matchMedia('(hover: none) and (pointer: coarse)').matches;
  element('start-play').onclick = async () => {
    if (isPlaying) return goBack();
    void navigator.storage.persist?.();
    await serviceWorkerAnswers();
    if (!await gameAnswers()) {
      kept = await look();
      note('The browser does not hand out the files. Load this page again.');
      return draw();
    }
    history.replaceState(history.state, '', withoutWish());
    play();
  };
  element('start-forget').onclick = async () => {
    if (!confirm('Remove the game files from this browser? Saved games stay.')) return;
    worker?.terminate();
    worker = null;
    isLooking = false;
    copying.clear();
    tellProgress();
    await forget();
    await tellServiceWorker();
    // The game below has nothing left to run on
    if (isPlaying) return location.replace(`/?${WISH}`);
    kept = await look();
    note('');
    draw();
  };
  window.addEventListener('keydown', event => { if (event.key === 'Escape' && isPlaying && !element('start').hidden) goBack(); });
  acceptDrops();
}

function withoutWish(): string {
  const address = new URL(location.href);
  address.searchParams.delete(WISH);
  return address.pathname + address.search + address.hash;
}

/** Comes back when it has heard: what is asked for from then on is answered from the new files. */
async function tellServiceWorker(): Promise<void> {
  const { active } = await navigator.serviceWorker.ready;
  const { port1, port2 } = new MessageChannel();
  const heard = new Promise(resolve => { port1.onmessage = resolve; });
  active!.postMessage('files changed', [port2]);
  await heard;
}

function acceptDrops(): void {
  const page = element('start');
  page.ondragover = event => {
    event.preventDefault();
    page.classList.add('over');
  };
  page.ondragleave = event => { if (!page.contains(event.relatedTarget as Node | null)) page.classList.remove('over'); };
  page.ondrop = async event => {
    event.preventDefault();
    page.classList.remove('over');
    // The list is empty as soon as this function waits for the first time.
    const dropped = [...event.dataTransfer?.items ?? []].map(item => item.webkitGetAsEntry() ?? item.getAsFile()).filter(item => item !== null);
    take((await Promise.all(dropped.map(item => item instanceof File ? [{ path: item.name, blob: item }] : filesOf(item)))).flat());
  };
}

async function filesOf(entry: FileSystemEntry): Promise<GameFile[]> {
  if (entry.isFile) return [{ path: entry.fullPath.slice(1), blob: await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)) }];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const all: GameFile[] = [];
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (some.length === 0) return all;
    all.push(...(await Promise.all(some.map(filesOf))).flat());
  }
}

function take(files: Order): void {
  if (files.length === 0) return;
  worker ??= startWorker();
  isLooking = true;
  note('');
  worker.postMessage(files);
  draw();
}

function startWorker(): Worker {
  const started = new Worker('/dist/import.worker.js');
  // One after the other: to hear that a part is there takes longer than to hear that all is done
  let before = Promise.resolve();
  const hearNext = (news: News): void => { before = before.then(() => { if (started === worker) return hear(news); }); };
  started.onmessage = ({ data }: MessageEvent<News>) => hearNext(data);
  started.onerror = ({ message }) => hearNext({ kind: 'failed', isFull: false, reason: message });
  return started;
}

async function hear(news: News): Promise<void> {
  switch (news.kind) {
    case 'found':
      isLooking = false;
      copying = new Map(Object.entries(news.sizes).map(([part, of]) => [part, { bytes: 0, of }]));
      whole = { bytes: 0, of: Object.values(news.sizes).reduce((sum, size) => sum + size, 0) };
      isOutdated ||= isPlaying && copying.has('game');
      if (news.count === 0) note('No files of the game in what you chose.');
      else if (copying.size === 0) note('All of that is there already.');
      kept = await look();
      break;
    case 'copied':
      copying.get(news.part)!.bytes += news.bytes;
      whole.bytes += news.bytes;
      break;
    case 'kept':
      copying.delete(news.part);
      await lookAgain();
      break;
    case 'done':
      copying.clear();
      break;
    case 'failed': {
      isLooking = false;
      copying.clear();
      const { quota = 0, usage = 0 } = await navigator.storage.estimate();
      note(news.isFull ? `No room for all of it: the browser has ${megabytes(quota - usage)} left.` : `That did not work: ${news.reason}`);
      await lookAgain();
    }
  }
  tellProgress();
  draw();
}

async function lookAgain(): Promise<void> {
  kept = await look();
  await tellServiceWorker();
  tellArrived();
}

/** Most ways between two battles load the page anew, and that would end the copying. */
const askBeforeLeaving = (event: BeforeUnloadEvent): void => event.preventDefault();

function tellProgress(): void {
  if (copying.size > 0) addEventListener('beforeunload', askBeforeLeaving);
  else removeEventListener('beforeunload', askBeforeLeaving);
  tellCopying(copying.size > 0 ? Math.floor(100 * whole.bytes / whole.of) : null);
}

const LOOKING = 'Looking at the files', NEXT = 'The new files come next';
const note = (text: string): void => { element('start-note').textContent = text; };

let isDrawing = false;
function draw(): void {
  if (isDrawing) return;
  isDrawing = true;
  requestAnimationFrame(() => {
    isDrawing = false;
    drawNow();
  });
}

function drawNow(): void {
  const states = PARTS.map(({ id }) => stateOf(id, kept));
  const isEmpty = copying.size === 0 && states.every(state => state === 'missing');
  const share = copying.get('game');
  const isReady = canPlay(kept);
  element('start').classList.toggle('empty', isEmpty);
  element('start-parts').replaceChildren(...(isEmpty ? [] : PARTS.map(drawPart)));

  const button = element<HTMLButtonElement>('start-play');
  button.hidden = isEmpty;
  button.disabled = !isReady;
  button.classList.toggle('copying', share !== undefined);
  button.style.setProperty('--done', String(share ? share.bytes / share.of : 0));
  button.textContent = share ? 'Copying' : isPlaying ? 'Back' : 'Play';
  const lacks = element('start-lacks');
  lacks.hidden = isEmpty || isReady || share !== undefined || isLooking;
  lacks.textContent = states[0] === 'incomplete' ? 'The copying was broken off. To play, choose disc 1 again.' : 'To play, disc 1 is still needed.';
  element('start-choose').ariaBusy = String(isLooking);
  element('start-forget').hidden = isEmpty;
  element('start-help').hidden = PARTS.every(({ id }, i) => states[i] === 'there' || copying.has(id));
  if (isLooking) note(copying.size > 0 ? NEXT : LOOKING);
  else if ([NEXT, LOOKING].includes(element('start-note').textContent)) note('');
}

function drawPart({ id, title, disc }: Part): HTMLElement {
  const row = document.createElement('li');
  const shown = document.createElement('span');
  const progress = copying.get(id);
  const state = stateOf(id, kept);
  row.className = progress ? 'copying' : state;
  shown.textContent = progress ? `${Math.floor(100 * progress.bytes / progress.of)} % of ${megabytes(progress.of)}` : state === 'there' ? state : `${state}, disc ${disc}`;
  row.append(title, shown);
  return row;
}

onShowFiles(() => void showOverGame());
void begin();
