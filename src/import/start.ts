// Comes before the game: looks whether its files are there, and lets the player choose them if not.

import { showClosed } from './closed';
import type { GameFile } from './formats/gamefile';
import type { News, Order, Share } from './import.worker';
import { markFilesVersion, markOwnCopy, markServerOpen, onShowFiles, OWN_COPY, SIGN, tellArrived, tellCopying } from './ownCopy';
import { askServer, listServer, unlock, type ServerFile, type ServerState, type Unlocked } from './ownServer';
import { canPlay, PARTS, stateOf, type Part } from './recognise';
import { canStore, forget, look, type Kept } from './storage';
import { forgetPictures } from '../rendering/enlarge/kept';

const GAME = '/dist/game.js';
/** Asks for this page although the game could start: /?files */
const WISH = 'files';
/** The player has stopped the loading from the server: it does not go on by itself. */
const STOPPED = 'ebfd_loading_stopped';
/** Milliseconds in which a second tap still belongs to the button that was there before. */
const SECOND_TAP = 1000;

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const megabytes = (bytes: number): string => bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;

let worker: Worker | null = null;
let kept: Kept = { files: new Map(), lacking: new Set(), away: new Map() };
/** What is being copied, by the part it belongs to. */
let copying: Map<string, Share> = new Map();
let isLooking = false;
/** All that is to be copied, for the menu of the game. */
let whole = { bytes: 0, of: 0 };
/** What is being copied comes from the server, and goes on by itself after the page was loaded anew. */
let isLoading = false;
let server: ServerState = 'none';
/** The parts of the game that the server has. */
let onServer: ServerFile[] = [];
let pressedAt = -Infinity;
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

/** Whether this browser can keep the player's files and has somebody who answers from them. */
async function startServiceWorker(): Promise<boolean> {
  if (!isSecureContext || !('serviceWorker' in navigator) || !await canStore()) return false;
  // Without the option the browser may take what sw.js imports from its cache, and never see a new version.
  return navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(() => true, error => { console.warn('No service worker:', error); return false; });
}

async function begin(): Promise<void> {
  const isWished = new URLSearchParams(location.search).has(WISH);
  // Both at once: where the files are there already, the game does not wait for the service worker
  const answers = isWished ? false : gameAnswers(), keeps = startServiceWorker();
  void keeps.then(async canKeep => { if (canKeep) await meetServer(await askServer()); });
  if (await answers) return play();
  const canKeep = await keeps;
  kept = await look();
  if (!isWished && canKeep && canPlay(kept)) {
    await serviceWorkerAnswers();
    if (await gameAnswers()) return play();
  }
  showPage(canKeep);
}

/** `isAsked`: the player has just given the password. */
async function meetServer(state: ServerState, isAsked = false): Promise<void> {
  server = state;
  if (state === 'open') {
    markServerOpen();
    // Its music can be heard from now on
    tellArrived();
    onServer = await listServer('game');
    kept = await look();
    // What was broken off goes on by itself
    if (isAsked ? stillThere().length > 0 : mayGoOn()) load(!isLineDear());
  }
  draw();
}

/** Two gigabytes over a phone's line only when the player says so. Where the browser does not tell the line, a phone counts as one. */
function isLineDear(): boolean {
  const { connection } = navigator as Navigator & { connection?: { type?: string; saveData?: boolean } };
  return connection?.saveData || (connection?.type ? connection.type === 'cellular' : matchMedia('(pointer: coarse)').matches);
}

const mayGoOn = (): boolean => kept.away.size > 0 && !isLineDear() && !localStorage.getItem(STOPPED);

/** What the browser has not got of the server's parts. */
const stillThere = (): ServerFile[] => onServer.filter(({ name }) => !kept.files.has(name));

function load(isKept: boolean): void {
  if (isKept) localStorage.removeItem(STOPPED);
  give({ kind: 'onServer', files: onServer, isKept });
}

/** What has come stays. */
async function stopLoading(): Promise<void> {
  localStorage.setItem(STOPPED, '1');
  endWorker();
  await lookAgain();
  draw();
}

function endWorker(): void {
  worker?.terminate();
  worker = null;
  isLooking = isLoading = false;
  copying.clear();
  tellProgress();
}

const ANSWERS: Record<Unlocked, string> = {
  open: '', wrong: 'Wrong password.', 'too often': 'Too many tries. Wait a few minutes.', 'no answer': 'The server does not answer.',
};

async function tryWord(): Promise<void> {
  const word = element<HTMLInputElement>('start-word'), button = element<HTMLButtonElement>('start-unlock');
  button.disabled = true;
  const answer = await unlock(word.value);
  button.disabled = false;
  note(ANSWERS[answer]);
  if (answer !== 'open') return word.select();
  word.value = '';
  pressedAt = performance.now();
  await meetServer('open', true);
  if (onServer.length === 0) note(canPlay(kept) ? 'The music comes from this server now.' : 'The music is open. The game itself still needs disc 1.');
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
  if (new URLSearchParams(location.search).get('room')) note('A friend waits for you. The game needs its files first.');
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
  element<HTMLFormElement>('start-server').onsubmit = event => {
    event.preventDefault();
    void tryWord();
  };
  element('start-load').onclick = () => {
    if (performance.now() - pressedAt < SECOND_TAP) return;
    pressedAt = performance.now();
    if (isLoading) void stopLoading();
    else load(!isToBeRead());
  };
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
    // The cookie is the server's: the page cannot take it back
    if (!confirm(`Remove the game files from this browser? Saved games stay.${server === 'open' ? ' The password stays known here until you delete the cookies of this page.' : ''}`)) return;
    endWorker();
    await Promise.all([forget(), forgetPictures()]);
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

function take(files: GameFile[]): void {
  if (files.length > 0) give({ kind: 'given', files });
}

function give(order: Order): void {
  worker ??= startWorker();
  if (order.kind === 'given') isLooking = true;
  else isLoading = order.isKept;
  note('');
  worker.postMessage(order);
  draw();
}

function startWorker(): Worker {
  const started = new Worker('/dist/import.worker.js');
  // One after the other: to hear that a part is there takes longer than to hear that all is done
  let before = Promise.resolve();
  const hearNext = (news: News): void => { before = before.then(() => { if (started === worker) return hear(news); }); };
  started.onmessage = ({ data }: MessageEvent<News>) => hearNext(data);
  started.onerror = ({ message }) => hearNext({ kind: 'failed', order: isLoading ? 'onServer' : 'given', isFull: false, reason: message });
  return started;
}

async function hear(news: News): Promise<void> {
  switch (news.kind) {
    case 'found':
      isLooking = false;
      isLoading = news.order === 'onServer';
      copying = new Map(Object.entries(news.parts).filter(([, { bytes, of }]) => bytes < of));
      whole = Object.values(news.parts).reduce((sum, { bytes, of }) => ({ bytes: sum.bytes + bytes, of: sum.of + of }), { bytes: 0, of: 0 });
      isOutdated ||= isPlaying && news.order === 'given' && copying.has('game');
      // To begin, it is enough that the server has it
      if (news.order === 'onServer') await lookAgain();
      else if (news.count === 0) note('No files of the game in what you chose.');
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
      // His disc came first
      if (news.order === 'given' && mayGoOn()) load(true);
      if (news.order === 'onServer') {
        isLoading = false;
        await lookAgain();
      }
      break;
    case 'failed': {
      isLooking = isLoading = false;
      copying.clear();
      const { quota = 0, usage = 0 } = await navigator.storage.estimate();
      if (news.order === 'onServer') server = await askServer();
      await lookAgain();
      note(news.isFull ? `No room for all of it: the browser has ${megabytes(quota - usage)} left.${kept.away.size > 0 ? ' The rest is read from this server.' : ''}`
        : news.order === 'onServer' && server === 'locked' ? canPlay(kept) ? 'This server asks for the password again.' : '' : `That did not work: ${news.reason}`);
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
  if (copying.size > 0 && !isLoading) addEventListener('beforeunload', askBeforeLeaving);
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
  const isCopying = share !== undefined && !isReady;
  button.classList.toggle('copying', isCopying);
  button.style.setProperty('--done', String(share ? share.bytes / share.of : 0));
  button.textContent = isCopying ? 'Copying' : isPlaying ? 'Back' : 'Play';
  const lacks = element('start-lacks');
  lacks.hidden = isEmpty || isReady || share !== undefined || isLooking;
  const isLockedOut = server === 'locked' && states[0] === 'incomplete' && share === undefined && !isLooking;
  element('start').classList.toggle('locked-out', isLockedOut);
  lacks.textContent = states[0] !== 'incomplete' ? 'To play, disc 1 is still needed.'
    : isLockedOut ? 'The game is not all here yet. Give the password again, or choose disc 1.'
    : 'The copying was broken off. To play, choose disc 1 again.';
  element('start-server').hidden = server !== 'locked';
  const more = element('start-load'), rest = stillThere().reduce((sum, { size = 0 }) => sum + size, 0);
  more.hidden = server !== 'open' || rest === 0;
  more.textContent = isLoading ? 'Stop loading' : isToBeRead() ? 'Use this server' : `Load from this server, ${megabytes(rest)}`;
  element('start-choose').ariaBusy = String(isLooking);
  // All of it is only on the server
  element('start-forget').hidden = isEmpty || (isReady && kept.files.size === 0 && copying.size === 0);
  element('start-help').hidden = PARTS.every(({ id }, i) => states[i] === 'there' || copying.has(id));
  if (isLooking) note(copying.size > 0 ? NEXT : LOOKING);
  else if ([NEXT, LOOKING].includes(element('start-note').textContent)) note('');
}

/** Nothing is here, and not all of it is to come over this line: then it is played from the server. */
const isToBeRead = (): boolean => !canPlay(kept) && isLineDear();

/** How much of a part is here that can be read from the server meanwhile. */
function shareHere({ owns }: Part): number {
  const all = onServer.filter(({ name }) => owns(name)), sum = (files: ServerFile[]): number => files.reduce((bytes, { size = 0 }) => bytes + size, 0);
  return sum(all.filter(({ name }) => kept.files.has(name))) / sum(all);
}

const inPercent = (share: number): string => `${Math.floor(100 * share)} %`;

function drawPart(part: Part): HTMLElement {
  const { id, title, disc } = part;
  const row = document.createElement('li');
  const shown = document.createElement('span');
  const progress = copying.get(id);
  const state = stateOf(id, kept);
  row.className = progress ? 'copying' : state;
  const here = state === 'away' ? shareHere(part) : 0;
  shown.textContent = progress ? `${inPercent(progress.bytes / progress.of)} of ${megabytes(progress.of)}`
    : state === 'there' ? 'in this browser'
    : state === 'away' ? here > 0.01 ? `${inPercent(here)} in this browser` : 'on this server'
    : `${state}, disc ${disc}`;
  row.append(title, shown);
  return row;
}

onShowFiles(() => void showOverGame());
if (!showClosed()) void begin();
