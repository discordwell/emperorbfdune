/// <reference lib="webworker" />
// The service worker. It answers the addresses of the game's files from the player's own copy, and keeps the page itself for days without a network.
// Where the web server has the converted files, as in development, it stays out of the way.

import { OwnAssets, type Answer } from './assets';
import { OWN_COPY, SIGN } from './ownCopy';
import { OWN_SERVER } from './ownServer';
import type { Source } from './formats/gamefile';
import { cut, PACK, packHead } from './pack';
import { canPlay } from './recognise';
import { look } from './storage';
import { STILLS } from './stills';

declare const self: ServiceWorkerGlobalScope;

const PAGE = 'page-1';
/** When this was built (esbuild.config.js) */
declare const BUILT: number;
/** What was made of the grounds of maps. It takes a quarter of a second each time and always comes out the same, until there is a new version of this program. */
const MADE = `made-${typeof BUILT === 'number' ? BUILT : 0}`, IS_MADE = /^\/assets\/maps\/terrain\//;
/** Tells the page that the answer is not the server's. */
const OWN = { [OWN_COPY]: '1' };
/** So many files are read at the same time for one answer: those that lie side by side on the disc come together. */
const AT_ONCE = 64;
const IS_OF_THE_GAME = /^\/(extracted|assets\/(models|textures|audio|maps\/terrain))\//;

/** Undefined until somebody has looked. Null where the files do not come from here. */
let own: Promise<OwnAssets | null> | undefined;

const openOwn = async (): Promise<OwnAssets | null> => {
  const kept = await look();
  if (!canPlay(kept) || await serverHasTheGame()) return null;
  return new OwnAssets(new Map<string, Source>([...kept.files, ...kept.away]));
};

async function serverHasTheGame(): Promise<boolean> {
  const response = await fetch(SIGN).catch(() => null);
  return response !== null && response.ok && !response.headers.get('Content-Type')?.includes('html');
}

self.addEventListener('install', () => void self.skipWaiting());

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(names.filter(name => ![PAGE, STILLS, MADE].includes(name)).map(name => caches.delete(name)))));
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', event => {
  if (event.data === 'files changed') {
    own = undefined;
    event.waitUntil(Promise.all([STILLS, MADE].map(name => caches.delete(name))));
    event.ports[0].postMessage('heard');
  }
  // A page that was loaded past the service worker, as with shift and reload, asks for it.
  if (event.data === 'claim') event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (origin !== self.location.origin) return;
  if (request.method === 'POST' && pathname === PACK) event.respondWith(packFromOwn(request));
  // The owner's files: the page is not to keep them, and a piece of music is asked for in parts
  if (request.method !== 'GET' || pathname.startsWith(OWN_SERVER)) return;
  event.respondWith(IS_OF_THE_GAME.test(pathname) ? fromOwn(request, decodeURIComponent(pathname)) : fromServer(event));
});

async function fromOwn(request: Request, path: string): Promise<Response> {
  // Every page begins with this one. The page before it may have gone in the middle of the copying, without a word about its last files.
  if (path === SIGN) own = undefined;
  const assets = await (own ??= openOwn());
  if (!assets) return fetch(request);
  try {
    const answer = await answerFor(assets, path);
    return answer ? await respond(answer, request.headers.get('Range')) : new Response(null, { status: 404, headers: OWN });
  } catch (error) {
    console.error(`${path} cannot be converted:`, error);
    return new Response(String(error), { status: 500 });
  }
}

async function answerFor(assets: OwnAssets, path: string): Promise<Answer | null> {
  if (!IS_MADE.test(path)) return assets.answer(path);
  const cache = await caches.open(MADE).catch(() => null), kept = await cache?.match(path);
  if (kept) return { type: kept.headers.get('Content-Type')!, body: new Uint8Array(await kept.arrayBuffer()) };
  const answer = await assets.answer(path);
  // A browser without room for it makes it anew each time
  if (answer?.body instanceof Uint8Array) void cache?.put(path, new Response(answer.body as Uint8Array<ArrayBuffer>, { headers: { 'Content-Type': answer.type } })).catch(() => {});
  return answer;
}

async function packFromOwn(request: Request): Promise<Response> {
  const assets = await (own ??= openOwn());
  if (!assets) return fetch(request);
  const addresses = await request.json() as string[], pieces: Uint8Array<ArrayBuffer>[] = [];
  let next = 0;
  const work = async (): Promise<void> => {
    while (next < addresses.length) {
      const place = next++;
      const [address, parts] = addresses[place].split('?');
      const answer = await answerFor(assets, address).catch(error => { console.error(`${address} cannot be converted:`, error); return null; });
      const whole = answer && (answer.body instanceof Uint8Array ? answer.body : new Uint8Array(await answer.body.arrayBuffer()));
      const file = whole && parts ? cut(whole, parts) : whole;
      pieces.push(packHead(place, file ? file.length : null));
      if (file?.length) pieces.push(file as Uint8Array<ArrayBuffer>);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  const pack = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const piece of pieces) { pack.set(piece, at); at += piece.length; }
  return new Response(pack, { headers: OWN });
}

async function respond({ type, body }: Answer, range: string | null): Promise<Response> {
  const whole = body instanceof Uint8Array ? new Blob([body as Uint8Array<ArrayBuffer>]) : body;
  const content = (part: Source): Blob | Promise<ArrayBuffer> => part instanceof Blob ? part : part.arrayBuffer();
  const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(range ?? '') ?? [];
  if (first === undefined) return new Response(await content(whole), { headers: { ...OWN, 'Content-Type': type, 'Accept-Ranges': 'bytes' } });
  const start = Number(first);
  const end = Math.min(last ? Number(last) + 1 : whole.size, whole.size);
  return new Response(await content(whole.slice(start, end)), {
    status: 206,
    headers: { ...OWN, 'Content-Type': type, 'Content-Range': `bytes ${start}-${end - 1}/${whole.size}`, 'Content-Length': String(end - start) },
  });
}

/** The newest version, or without a network the last one. Always asks: a browser may hold on to an old file, and an old game beside new answers for its files does not go well. */
async function fromServer(event: FetchEvent): Promise<Response> {
  const { request } = event;
  const response = await fetch(request, { cache: 'no-cache' }).catch(() => null);
  if (!response) return await caches.match(request) ?? Response.error();
  if (response.status === 200) {
    const copy = response.clone();
    event.waitUntil(caches.open(PAGE).then(cache => cache.put(request, copy)));
  }
  return response;
}
