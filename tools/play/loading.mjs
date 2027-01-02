/**
 * How long somebody waits for his first battle, and for what.
 *   npm start, and in another window:   node tools/play/loading.mjs [5] [--line 20,40] [--ways first,again,menu] [--think 3000] [--after] [--timeline] [--profile] [--ask "skirmish=AT,M29,HK:hard,OR:hard&seed=1"]
 * PORT=8210,8219 takes the servers in turns: two versions of the game in the same minutes.
 * The ways to a battle, each in a browser that is new: `first`, by its address with nothing kept; `again`, the same address once more; `menu`, opened
 * at the title, a skirmish set up in `--think` ms, and Start pressed; `menuAgain`, the same once more.
 * --disc EMPEROR1.iso: the files come from the player's own disc, as on a server that has none of the game (it must not have extracted/ and assets/models).
 * The browser keeps them from run to run then, so only `again` and `menuAgain` mean anything.
 * Nothing is drawn: without a graphics card the drawing takes nearly all of the time, and hides the rest. --draws draws all the same.
 * --look original,rich: the look on the first server and on the second, or on all.
 * --after: also the longest piece of work that the page did in one go in the three seconds after the picture, in ms of the processor.
 * --line: so many Mbit/s and ms there and back between the browser and the server, for page, workers and service worker together.
 * Each row, middle value and the lowest and highest: ms from the press (or from opening the address) to the first picture; `page` and `rules`, the time of
 * the processor that the page's thread and the worker of the rules had in it, which other programs on the machine do not lengthen; what came over the line until then.
 */
import { createServer, connect } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { drawNothing } from '../together/meet.mjs';

const args = process.argv.slice(2), given = (name, usual) => { const at = args.indexOf(`--${name}`); return at < 0 ? usual : args.splice(at, 2)[1]; };
const has = name => { const at = args.indexOf(`--${name}`); return at >= 0 && !!args.splice(at, 1); };
const line = given('line', '').split(',').map(Number), ways = given('ways', 'first,again,menu').split(','), think = +given('think', 3000), ask = given('ask', 'skirmish=AT,M29,HK:hard,OR:hard&seed=1'), disc = given('disc', null);
const hasTimeline = has('timeline'), hasProfile = has('profile'), isDrawn = has('draws'), isJson = has('json'), isVerbose = has('verbose'), isAfter = has('after'), looks = given('look', 'rich').split(','), runs = +(args[0] ?? 5), ports = String(process.env.PORT ?? 8080).split(',');
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'];
const CATEGORIES = ['toplevel', 'blink.user_timing', '__metadata', ...(hasProfile ? ['disabled-by-default-v8.cpu_profiler'] : [])];

/** A line of so many bits a second between the browser and a server: all connections share it. */
async function slowLine(port, [mbit, trip]) {
  const told = { bytes: 0, isSlow: true };
  let free = 0;
  /** One way of a connection. What is under way arrives in its order, whatever the timers do. */
  const carry = (from, to, isDown) => {
    const under = [];
    let timer = null;
    const arrive = () => {
      timer = null;
      for (const now = performance.now(); under[0]?.at <= now;) { const { data } = under.shift(); if (data) to.write(data); else to.end(); }
      if (under.length) timer = setTimeout(arrive, Math.max(0, under[0].at - performance.now()));
    };
    const send = data => {
      const now = performance.now();
      // What goes up is a few words
      if (isDown && mbit && data && told.isSlow) free = Math.max(free, now) + data.length * 8 / (mbit * 1000);
      under.push({ at: Math.max((isDown && mbit && told.isSlow ? free : now) + (trip || 0) / 2, under.at(-1)?.at ?? 0), data });
      if (!timer) arrive();
    };
    from.on('data', data => { if (isDown) told.bytes += data.length; send(data); });
    from.on('end', () => send(null));
    from.on('error', () => to.destroy());
  };
  const server = createServer(client => {
    const inner = connect(port, '127.0.0.1');
    client.setNoDelay(true); inner.setNoDelay(true);
    carry(client, inner, false); carry(inner, client, true);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { address: `http://localhost:${server.address().port}`, told, close: () => server.close() };
}

/** Runs in the page before anything else: writes down what happens when. */
function watch() {
  const seen = window.seen = [];
  /** Who is to be seen in the first picture and has no model yet */
  const whoIsLate = () => {
    const { unitRenderer } = window.ctx ?? {};
    return unitRenderer ? [...unitRenderer.actors.values()].filter(actor => !actor.figure && unitRenderer.isSeen(actor)).map(({ xaf }) => xaf) : ['all: no battle'];
  };
  const mark = window.mark = (name, more) => { seen.push([performance.timeOrigin + performance.now(), name, more]); performance.mark(`seen:${name}`); };
  let step = '', isHome = false, isGone = false;
  const look = () => {
    const now = document.getElementById('loading-step')?.textContent ?? '', [word] = now.split(' ');
    if (word && word !== step) { step = word; mark(now); }
    if (!isHome && document.querySelector('[data-page=home]')) { isHome = true; mark('menu'); }
    if (!isGone && document.getElementById('loading-screen')?.classList.contains('gone')) { isGone = true; mark('picture'); window.hasPicture?.(whoIsLate()); }
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'data-page'] });
  addEventListener('click', event => { if (event.target.closest?.('.start')) mark('press'); }, true);
  const { Worker } = window;
  window.Worker = class extends Worker {
    constructor(...of) {
      super(...of);
      const name = String(of[0]).split('/').pop();
      mark(`worker ${name}`);
      this.addEventListener('message', ({ data }) => { if (data?.kind && !['step', 'taken'].includes(data.kind)) mark(`< ${data.kind}`); });
      const { postMessage } = this;
      this.postMessage = (letter, move) => { if (letter?.kind && !['empty', 'see'].includes(letter.kind)) mark(`> ${letter.kind}`); postMessage.call(this, letter, move); };
    }
  };
}

async function open(context, address) {
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(120_000);
  page.on('console', message => { if (message.type() === 'error' && !/404/.test(message.text())) errors.push(message.text().slice(0, 200)); });
  page.on('pageerror', error => errors.push(String(error.stack).slice(0, 300)));
  let begun;
  const picture = new Promise(done => { begun = done; });
  await page.exposeFunction('hasPicture', late => { if (late.length) errors.push(`LATE: ${late.join()}`); begun(); });
  await page.goto(address, { waitUntil: 'commit' });
  return { page, errors, picture };
}

async function quiet(told) {
  for (let before = -1, still = 0, t = 0; still < 3 && t < 80; t++) { await new Promise(done => setTimeout(done, 500)); still = told.bytes - before < 4096 ? still + 1 : 0; before = told.bytes; }
}

async function go(browser, context, line, way, isLast) {
  await browser.startTracing(undefined, { categories: CATEGORIES });
  line.told.bytes = 0;
  const isMenu = way.startsWith('menu'), { page, errors, picture } = await open(context, `${line.address}/${isMenu ? '' : `?${ask}`}`);
  if (isMenu) {
    await page.click('[data-page=home] >> text=Skirmish');
    await page.waitForSelector('[data-page=skirmish] .start');
    await page.waitForTimeout(think);
    line.told.bytes = 0;
    await page.click('[data-page=skirmish] .start');
  }
  await Promise.race([picture, page.waitForTimeout(90_000).then(() => { throw new Error(`${way}: no picture after 90 seconds`); })]);
  const bytes = line.told.bytes;
  await page.waitForTimeout(isAfter || hasTimeline ? 3000 : 300);
  const trace = JSON.parse((await browser.stopTracing()).toString()).traceEvents;
  const seen = await page.evaluate(() => [[performance.timeOrigin, 'open'], ...window.seen]);
  const loads = await page.evaluate(() => performance.getEntriesByType('resource').map(({ name, startTime, responseStart, responseEnd, transferSize }) => [performance.timeOrigin + startTime, performance.timeOrigin + responseStart, performance.timeOrigin + responseEnd, name.replace(location.origin, ''), transferSize]));
  // What is kept for the next time is written while the battle runs: until nothing more comes
  line.told.isSlow = false;
  if (!isLast) await quiet(line.told);
  await page.close();
  line.told.isSlow = true;
  return { way, errors, bytes, loads, ...read(trace, seen, isMenu) };
}

/** What each thread did between the press and the picture */
function read(trace, seen, isMenu) {
  const at = name => seen.find(([, one]) => one === name)?.[0], from = isMenu ? at('press') : at('open'), to = at('picture');
  // The trace has a clock of its own: both know when a mark was made
  const marks = trace.filter(({ cat, name }) => cat === 'blink.user_timing' && name === 'seen:picture'), shift = marks[0].ts / 1000 - to;
  const names = new Map(trace.filter(({ name }) => name === 'thread_name').map(({ pid, tid, args }) => [`${pid} ${tid}`, args.name]));
  const { pid } = marks[0], spent = {}, tasks = {};
  for (const { ph, name, ts, dur, tdur, pid: where, tid, cat } of trace) {
    if (ph !== 'X' || tdur === undefined || !cat.includes('toplevel') || !/RunTask/.test(name)) continue;
    // The service worker may live in a process of its own
    const thread = names.get(`${where} ${tid}`) ?? tid;
    if (where !== pid && !/ServiceWorker/.test(thread)) continue;
    const began = ts / 1000 - shift, ended = began + dur / 1000;
    if (ended < from || began > to + 3000) continue;
    (tasks[thread] ??= []).push([began, ended, tdur / 1000]);
    if (began < to) spent[thread] = (spent[thread] ?? 0) + tdur / 1000 * (Math.min(ended, to) - Math.max(began, from)) / Math.max(0.001, ended - began);
  }
  return { from, to, menu: at('menu') && at('menu') - at('open'), wait: to - from, spent, tasks, seen, trace: hasProfile ? trace : null, shift, pid };
}

const SELF = /^\((idle|program|root)\)$/;
/** Which functions took the time of a thread between the press and the picture, by themselves and with what they called */
function profileOf({ trace, pid, from, to, shift }) {
  const threads = new Map(), names = new Map(trace.filter(({ name }) => name === 'thread_name').map(({ pid, tid, args }) => [`${pid} ${tid}`, args.name]));
  const starts = new Map(trace.filter(({ name }) => name === 'Profile').map(({ pid, id, tid, args }) => [`${pid} ${id}`, { tid, at: args.data.startTime }]));
  for (const event of trace) if (event.name === 'ProfileChunk') {
    const key = `${event.pid} ${event.id}`, start = starts.get(key);
    if (!start) continue;
    const one = threads.get(key) ?? { nodes: new Map(), at: start.at, self: new Map(), all: new Map(), name: names.get(`${event.pid} ${start.tid}`) };
    threads.set(key, one);
    const { cpuProfile, timeDeltas = [] } = event.args.data;
    for (const node of cpuProfile?.nodes ?? []) one.nodes.set(node.id, node);
    (cpuProfile?.samples ?? []).forEach((id, i) => {
      one.at += timeDeltas[i];
      const now = one.at / 1000 - shift, ms = timeDeltas[i] / 1000;
      if (now < from || now > to) return;
      const been = new Set();
      for (let node = one.nodes.get(id), isFirst = true; node; node = one.nodes.get(node.parent), isFirst = false) {
        const { functionName, url = '', lineNumber } = node.callFrame, name = `${functionName || '(anonymous)'} ${url.split('/').pop()}:${lineNumber ?? ''}`;
        if (isFirst) one.self.set(name, (one.self.get(name) ?? 0) + ms);
        if (!been.has(name)) one.all.set(name, (one.all.get(name) ?? 0) + ms);
        been.add(name);
      }
    });
  }
  for (const { name, self, all } of threads.values()) {
    const top = map => [...map].filter(([name]) => !SELF.test(name.split(' ')[0])).sort((a, b) => b[1] - a[1]).slice(0, 45);
    if (top(self).length < 3) continue;
    console.log(`\n${name}: by itself`.padEnd(72), 'with what it called');
    const [own, whole] = [top(self), top(all)];
    own.forEach(([name, ms], i) => console.log(`${ms.toFixed(0).padStart(5)} ${name}`.slice(0, 70).padEnd(72), whole[i] ? `${whole[i][1].toFixed(0).padStart(5)} ${whole[i][0]}`.slice(0, 90) : ''));
  }
}

function timelineOf({ from, to, seen, loads, tasks }) {
  const rows = [
    ...seen.map(([at, name]) => [at, `   ${name}`]),
    ...loads.map(([began, first, ended, name, size]) => [began, `      ${name.slice(0, 60)}  ${size >> 10} KB, first byte after ${(first - began).toFixed(0)}, all after ${(ended - began).toFixed(0)}`]),
    ...Object.entries(tasks).flatMap(([thread, list]) => list.filter(([began, ended]) => ended - began > 15).map(([began, ended, own]) => [began, `                 ${/Dedicated/.test(thread) ? 'RULES' : /Main/.test(thread) ? 'PAGE' : /ServiceWorker/.test(thread) ? 'SERVICE WORKER' : thread} busy for ${(ended - began).toFixed(0)} (processor ${own.toFixed(0)})`])),
  ];
  for (const [at, text] of rows.sort((a, b) => a[0] - b[0])) if (at >= from - 1000 && at < to + 3000) console.log(`${(at - from).toFixed(0).padStart(6)} ${text}`);
}

async function prepare(context, look = looks[0]) {
  await context.addInitScript(look => { localStorage.setItem('ebfd_look', look); }, look);
  if (!isDrawn) await context.addInitScript(drawNothing);
  await context.addInitScript(watch);
  await context.addInitScript(last => { localStorage.setItem('ebfd_skirmish', last); localStorage.setItem('ebfd_muted', '1'); sessionStorage.setItem('ebfd_greeted', '1'); }, menuBattle());
  return context;
}

/** In a browser that lasts, after the player has given his disc. Copying it takes a while. */
async function withDisc(address) {
  const folder = await mkdtemp(join(tmpdir(), 'loading-')), context = await chromium.launchPersistentContext(folder, { args: ARGS, viewport: VIEW }), page = await context.newPage();
  await page.goto(address);
  await page.waitForFunction(() => document.getElementById('start-images')?.onchange);
  await page.setInputFiles('#start-images', disc);
  await page.waitForFunction(() => { const play = document.getElementById('start-play'); return play && !play.hidden && !play.disabled; }, undefined, { timeout: 180_000 });
  // The sound comes after that
  await page.waitForFunction(() => !document.querySelector('#start-parts .copying'), undefined, { timeout: 180_000 });
  await page.close();
  await prepare(context);
  return { browser: context.browser(), context, close: async () => { await context.close(); await rm(folder, { recursive: true, force: true }); } };
}

const VIEW = { width: 1280, height: 720 };
const browser = disc ? null : await chromium.launch({ args: ARGS });
const lines = await Promise.all(ports.map(port => slowLine(port, line)));
const lasting = disc ? await Promise.all(lines.map(({ address }) => withDisc(address))) : null;
const got = new Map();
try {
  for (let run = 0; run < runs; run++) for (const [i, port] of ports.entries()) for (const group of [ways.filter(way => !way.startsWith('menu')), ways.filter(way => way.startsWith('menu'))]) {
    if (group.length === 0) continue;
    const context = lasting?.[i].context ?? await prepare(await browser.newContext({ viewport: VIEW }), looks[i]);
    for (const [turn, way] of group.entries()) {
      const one = await go(lasting?.[i].browser ?? browser, context, lines[i], way, turn === group.length - 1);
      if (one.errors.length) console.log(`${port} ${way} ERRORS`, one.errors.slice(0, 3));
      const key = `${port} ${way}`;
      got.set(key, [...got.get(key) ?? [], one]);
      if (isVerbose) console.log(`${key} ${one.wait.toFixed(0)} ms`);
      if (hasTimeline && run === runs - 1) { console.log(`\n${key}`); timelineOf(one); }
      if (hasProfile && run === runs - 1) { console.log(`\n${key}`); profileOf(one); }
    }
    if (!lasting) await context.close();
  }
} catch (error) { console.error(error); } finally { await browser?.close().catch(() => {}); for (const { close } of lasting ?? []) await close().catch(() => {}); for (const { close } of lines) close(); }

/** The battle of --ask, as the menu remembers it; a mission has none of its own there */
function menuBattle() {
  const asked = new URLSearchParams(ask), [house, map, ...enemies] = (asked.get('skirmish') ?? 'AT,M1,HK').split(',');
  asked.set('skirmish', house);
  if (map) asked.set('map', map);
  if (enemies.length) asked.set('enemies', enemies.join());
  return `/?${asked}`;
}

const say = (...cells) => console.log(cells.map((cell, i) => i ? String(cell).padStart(24) : String(cell).padEnd(16)).join(''));
const middle = list => { const sorted = list.toSorted((a, b) => a - b); return `${sorted[Math.floor(sorted.length / 2)]?.toFixed(0)} (${sorted[0]?.toFixed(0)}-${sorted.at(-1)?.toFixed(0)})`; };
say('', 'to the picture, ms', 'page, processor', 'rules, processor', ...disc ? ['service worker'] : [], 'over the line, KB', 'to the menu, ms', ...isAfter ? ['longest piece after it'] : []);
for (const [key, all] of [...got].sort(([a], [b]) => ways.indexOf(a.split(' ')[1]) - ways.indexOf(b.split(' ')[1]))) {
  const of = (one, name) => Object.entries(one.spent).reduce((sum, [thread, ms]) => sum + (name.test(thread) ? ms : 0), 0);
  say(key, middle(all.map(({ wait }) => wait)), middle(all.map(one => of(one, /RendererMain/))), middle(all.map(one => of(one, /DedicatedWorker/))), ...disc ? [middle(all.map(one => of(one, /ServiceWorker/)))] : [], middle(all.map(({ bytes }) => bytes / 1024)), all[0].menu ? middle(all.map(({ menu }) => menu)) : '',
    ...isAfter ? [middle(all.map(({ to, tasks }) => Math.max(0, ...Object.entries(tasks).flatMap(([thread, list]) => /RendererMain/.test(thread) ? list.filter(([began]) => began > to).map(([, , own]) => own) : []))))] : []);
}
if (isJson) console.log(JSON.stringify([...got].map(([key, all]) => [key, all.map(({ wait, spent, bytes, menu }) => ({ wait, spent, bytes, menu }))])));
