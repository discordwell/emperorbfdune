/**
 * What a picture costs the graphics card and the script: one large melee of five sides (tools/battle/melee.ts) in the middle of
 * the picture, with the rules on the page and without the shroud, so that everybody is seen. There need be no graphics card: it counts what one would be told to do.
 *   PORT=8120 node tools/play/card.mjs [200,1000,2000,5000] [usual,near,far,out,base] [--map M29] [--points] [--profile] [--kept] [--worker] [--shroud] [--steps 120] [--size 1600x900] [--dpr 1] [--query draw=old] [--look rich] [--fine 0]     --fine -1: without the form of the ground too
 * It prints for one picture: calls, triangles, corners (runs of the vertex shader at the least) and, with --points, runs of the
 * fragment shader for each part of the picture, how often it reads a texture, and how often a point is painted over; the bytes sent to the card, for the first
 * picture after a step and for those between; and milliseconds of script (the lowest middle of eight rounds, nothing drawn, and less by as much as other programs held it up) for
 * `update` (after each step) and `render` (each picture). --profile: which functions need them. --kept: what the card holds.
 * --worker: nothing is counted, and the rules run in their worker as they are played: what the page does for a step then, with the packet.
 */
import { writeFileSync } from 'node:fs';
import { hold, launch, meleeCode } from './hold.mjs';

const args = process.argv.slice(2), given = name => { const at = args.indexOf(`--${name}`); return at < 0 ? null : args.splice(at, 2)[1]; }, has = name => { const at = args.indexOf(`--${name}`); return at >= 0 && !!args.splice(at, 1); };
const map = given('map') ?? 'M29', steps = +(given('steps') ?? 120), [width, height] = (given('size') ?? '1600x900').split('x').map(Number), dpr = +(given('dpr') ?? 1), query = given('query'), shots = given('shots'), look = given('look') ?? undefined, fine = given('fine');
const isProfiled = has('profile'), isPainted = has('points'), isKept = has('kept'), isShrouded = has('shroud'), isPlayed = has('worker');
const counts = (args[0] ?? '200,1000,2000,5000').split(',').map(Number), views = (args[1] ?? 'usual').split(',');
const address = process.env.ADDRESS ?? `http://localhost:${process.env.PORT ?? 8080}`;

const browser = await launch();
try {
  if (isPlayed) for (const living of counts) for (const view of views) await played(living, view);
  else for (const living of counts) {
    const { page, errors, close } = await hold(browser, { address, query: `skirmish=AT,${map},HK:hard,OR:hard,AT:hard,HK:hard&seed=1&engine=page${query ? `&${query}` : ''}`, width, height, dpr, before: watchCard, look });
    await page.evaluate(async ([n, isShrouded]) => {
      window.hand.seed(1);
      window.home = window.ctx.scene.getCameraTarget();
      if (!isShrouded) window.ctx.fogOfWar.setEnabled(false);
      window.goOn = window.melee(window.ctx, n);
      await window.hand.steps(1, window.goOn);
      await window.hand.models();
      await window.hand.steps(100, window.goOn);
      await window.hand.models();
    }, [living, isShrouded]);
    for (const view of views) {
      const client = isProfiled ? await page.context().newCDPSession(page) : null;
      const seen = await page.evaluate(lookAt, view);
      await page.evaluate(async fine => { await window.hand.finer(); if (fine !== null) { const { uniforms } = window.ctx.scene.scene.getObjectByName('ground').material; uniforms.fine.value = Math.max(0, Number(fine)); if (fine === '-1') uniforms.lookRelief.value = 0; } }, fine);
      const count = await page.evaluate(countPicture, isPainted);
      console.log(`\n== ${living} units, ${view} (${seen.zoom} from the ground), ${map}, ${width}x${height}x${dpr}: ${seen.units} living, ${seen.shown} of them in the picture, ${count.particles} clouds, ${count.lights} lights`);
      table(count);
      if (shots) await page.screenshot({ path: `${shots}/${living}-${view}.png` });
      if (client) { await client.send('Profiler.enable'); await client.send('Profiler.setSamplingInterval', { interval: 200 }); await client.send('Profiler.start'); }
      const times = await page.evaluate(clock, { steps, rounds: 8 });
      if (client) show((await client.send('Profiler.stop')).profile, times);
      console.log(`  script, ms: after a step ${f(times.update)} (${parts(times.updateParts)}), for the first picture after it ${f(times.first)} (${parts(times.firstParts)}), for each between ${f(times.render)} (${parts(times.renderParts)})`);
      if (isKept) kept(await page.evaluate(() => window.card.kept()));
    }
    if (errors.length) console.log('ERRORS', errors.slice(0, 5));
    await close();
  }
} finally { await browser.close(); }

/** The game as it is played: the melee goes on in the worker, and the page follows. */
async function played(living, view) {
  const page = await browser.newPage({ viewport: { width, height } }), errors = [];
  page.on('pageerror', error => errors.push(String(error.stack).slice(0, 600)));
  await page.addInitScript(watchCard);
  await page.goto(`${address}/?skirmish=AT,${map},HK:hard,OR:hard,AT:hard,HK:hard&seed=1${query ? `&${query}` : ''}`);
  await page.waitForFunction(() => window.game?.getTickCount() > 0 && !document.getElementById('loading-screen')?.checkVisibility(), undefined, { timeout: 180_000 });
  await page.evaluate(([code, living]) => window.inRules(({ ctx, ecs, game }, code, living) => {
    const own = { _ecsRefs: ecs };
    new Function('window', code)(own);
    const goOn = own.melee(ctx, living), { step } = game;
    game.step = function () { goOn(); step.call(this); };
  }, code, living), [await meleeCode(), living]);
  await page.evaluate(() => { window.card.idle = true; window.ctx.fogOfWar.setEnabled(false); });
  const from = await page.evaluate(() => window.game.getTickCount());
  await page.waitForFunction(from => window.game.getTickCount() > from + 150, from, { timeout: 300_000 });
  const seen = await page.evaluate(follow, view);
  console.log(`\n== ${living} units in the worker, ${view}, ${map}: ${seen.steps} steps, ${seen.awake} units awake`);
  console.log(`  script of the page for a step, ms: ${f(seen.all)}, 95 of 100 ${f(seen.most)} (${parts(seen.parts)})`);
  if (errors.length) console.log('ERRORS', errors.slice(0, 3));
  await page.close();
}

/** Runs in the page: goes to the crowd and watches so many steps. */
async function follow(view) {
  const { ctx, game } = window, { Health, Position, unitQuery } = window._ecsRefs, pause = ms => new Promise(done => setTimeout(done, ms));
  const units = [...unitQuery(game.getWorld())].filter(eid => Health.current[eid] > 0), near = at => units.filter(eid => Math.hypot(Position.x[eid] - Position.x[at], Position.z[eid] - Position.z[at]) < 32).length;
  const thick = units.filter((_, i) => i % Math.ceil(units.length / 200) === 0).map(eid => [near(eid), eid]).sort((a, b) => b[0] - a[0])[0][1];
  ctx.scene.swoop = null;
  ctx.scene.straighten();
  ctx.scene.snapTo(Position.x[thick], Position.z[thick]);
  // As a large battle has it: twice as far out
  if (view === 'out') ctx.scene.setRoom(2);
  if (view !== 'usual') ctx.scene.setZoom(view === 'near' ? 30 : 1e6);
  await pause(5000);
  const things = Array.from({ length: 4000 }, (_, i) => ({ x: i, y: i * 0.5, next: (i * 1237) % 4000 }));
  const gauge = () => { const t = performance.now(); let sum = 0; for (let k = 0; k < 25; k++) for (let i = 0, at = 0; i < 4000; i++) { const thing = things[at]; sum += thing.x * thing.y; thing.y = sum % 7; at = thing.next; } return performance.now() - t + (sum < 0 ? 1 : 0); };
  let quiet = Infinity;
  for (let i = 0; i < 60; i++) quiet = Math.min(quiet, gauge());
  const sums = new Map(), rows = [], real = game.follow.bind(game), bus = window._eventBus, emit = bus.emit.bind(bus);
  const wrap = (owner, name, label) => { const was = owner[name]; owner[name] = function (...given) { const t = performance.now(); const back = was.apply(this, given); sums.set(label, (sums.get(label) ?? 0) + performance.now() - t); return back; }; };
  wrap(ctx.effectsManager, 'follow', 'shells'); wrap(ctx.unitRenderer, 'update', 'units'); wrap(ctx.effects, 'tick', 'effects'); wrap(ctx.effectsManager, 'tick', 'battle'); wrap(ctx.fogOfWar, 'update', 'shroud'); wrap(ctx.minimapRenderer, 'update', 'minimap');
  let now = 1, isOn = true;
  game.follow = (done, hasBegun, take) => {
    if (!isOn || hasBegun) return real(done, hasBegun, take);
    now = gauge(); quiet = Math.min(quiet, now); sums.clear();
    const t = performance.now();
    real(done, hasBegun, () => { const t = performance.now(); take(); sums.set('packet and what it tells', performance.now() - t); });
    rows.push({ all: performance.now() - t, pace: now, parts: new Map(sums) });
  };
  bus.emit = (name, data) => {
    if (name !== 'game:tick' || !rows.length || !isOn) return emit(name, data);
    const t = performance.now(); emit(name, data); const ms = performance.now() - t, last = rows.at(-1); last.all += ms; last.parts.set('listeners', ms);
  };
  const until = performance.now() + 60_000;
  while (rows.length < 200 && performance.now() < until) await pause(100);
  isOn = false;
  const all = rows.map(row => row.all * quiet / row.pace).sort((a, b) => a - b), lists = {};
  for (const row of rows) for (const [name, ms] of row.parts) (lists[name] ??= []).push(ms * quiet / row.pace);
  const parts = Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, list.sort((a, b) => a - b)[list.length >> 1]]));
  return { steps: rows.length, all: all[all.length >> 1], most: all[Math.floor(all.length * 0.95)], parts, awake: ctx.unitRenderer.nearby?.length ?? units.length };
}

function f(ms) { return ms.toFixed(2); }
function parts(list) { return Object.entries(list).filter(([, ms]) => ms >= 0.01).map(([name, ms]) => `${name} ${f(ms)}`).join(', '); }
function k(number) { return number === undefined ? '' : number >= 1e6 ? `${(number / 1e6).toFixed(2)}M` : number >= 1e3 ? `${(number / 1e3).toFixed(1)}k` : `${Math.round(number)}`; }

function table({ passes, sent, points, calls }) {
  const line = cells => console.log('  ' + cells.map((cell, i) => i ? String(cell).padStart(10) : String(cell).padEnd(16)).join(''));
  line(['', 'calls', 'triangles', 'corners', ...(points ? ['points', 'per point', 'reads', 'per run'] : [])]);
  const all = { calls: 0, triangles: 0, corners: 0 };
  for (const [name, pass] of Object.entries(passes)) {
    for (const key of ['calls', 'triangles', 'corners']) all[key] += pass[key];
    const painted = points?.passes[name] ?? (pass.filled ? { sum: pass.filled, size: pass.filled, reads: pass.reads } : null);
    if (painted) for (const key of ['sum', 'reads']) all[key] = (all[key] ?? 0) + painted[key];
    line([name, pass.calls, k(pass.triangles), k(pass.corners), ...(points && painted ? [k(painted.sum), (painted.sum / painted.size).toFixed(2), k(painted.reads), (painted.reads / painted.sum).toFixed(1)] : [])]);
  }
  line(['all', all.calls, k(all.triangles), k(all.corners), ...(points ? [k(all.sum), '', k(all.reads), ''] : [])]);
  if (points) console.log(`  a point of the picture is painted ${points.mean.toFixed(2)} times, 95 of 100 at most ${points.most95}, 99 of 100 ${points.most99}, one ${points.most}; by clouds alone ${points.clouds.mean.toFixed(2)}, ${points.clouds.most95}, ${points.clouds.most99}, ${points.clouds.most}`);
  console.log(`  words to the card: ${calls.step} in the first picture after a step, ${calls.between} in one between`);
  for (const [when, list] of Object.entries(sent)) console.log(`  sent ${when}: ${k(list.reduce((sum, [, bytes]) => sum + bytes, 0))} bytes (${list.slice(0, 8).map(([name, bytes, times]) => `${name}${times > 1 ? ` x${times}` : ''} ${k(bytes)}`).join(', ')})`);
}

function kept({ textures, buffers, all }) {
  console.log(`  on the card: ${k(all)} bytes`);
  for (const [name, list] of [['textures', textures], ['buffers', buffers]]) for (const [what, bytes, times] of list.slice(0, 16)) console.log(`    ${name} ${what} x${times}: ${k(bytes)}`);
}

function show({ nodes, samples, timeDeltas }, { pictures, updates }) {
  const own = new Map(), byId = new Map(nodes.map(node => [node.id, node]));
  samples.forEach((id, i) => own.set(id, (own.get(id) ?? 0) + timeDeltas[i]));
  const nameOf = ({ callFrame: { functionName, url, lineNumber, columnNumber } }) => `${functionName || '?'} ${url.split('/').at(-1)}:${lineNumber}:${columnNumber}`;
  // What the rules need is not ours: only what is called after a step and for a picture
  const sums = { 'after a step': new Map(), 'for a picture': new Map() };
  const walk = (node, sum) => {
    const name = node.callFrame.functionName, into = name === 'game.onlooker' || name === 'emit' && !sum ? sums['after a step'] : name === 'picture' ? sums['for a picture'] : sum;
    if (into && own.has(node.id)) into.set(nameOf(node), (into.get(nameOf(node)) ?? 0) + own.get(node.id));
    for (const child of node.children ?? []) walk(byId.get(child), into);
  };
  walk(nodes[0], null);
  for (const [when, sum] of Object.entries(sums)) {
    const times = when === 'for a picture' ? pictures : updates, all = [...sum.values()].reduce((a, b) => a + b, 0);
    console.log(`  ${when}, ms each time: ${(all / 1000 / times).toFixed(2)}`);
    for (const [name, time] of [...sum].sort((a, b) => b[1] - a[1]).slice(0, 32)) console.log(`    ${(time / 1000 / times).toFixed(3)}  ${name}`);
  }
  writeFileSync('/tmp/card.cpuprofile', JSON.stringify({ nodes, samples, timeDeltas }));
}

/** Runs in the page: the view that the table is about, two seconds of the battle after it has gone there. */
async function lookAt(view) {
  const { ctx } = window, { Health, Position, unitQuery } = window._ecsRefs;
  const units = [...unitQuery(ctx.game.getWorld())].filter(eid => Health.current[eid] > 0 && Position.x[eid] >= 0), near = at => units.filter(eid => Math.hypot(Position.x[eid] - Position.x[at], Position.z[eid] - Position.z[at]) < 32).length;
  // Where the crowd is densest
  const thick = units.filter((_, i) => i % Math.ceil(units.length / 200) === 0).map(eid => [near(eid), eid]).sort((a, b) => b[0] - a[0])[0][1];
  ctx.scene.swoop = null;
  ctx.scene.straighten();
  ctx.scene.snapTo(Position.x[thick], Position.z[thick]);
  // As a large battle has it: twice as far out
  if (view === 'out') ctx.scene.setRoom(2);
  // As a battle begins
  if (view === 'base') { const { x, z } = window.home; ctx.scene.snapTo(x, z); }
  else if (view !== 'usual') ctx.scene.setZoom(view === 'near' ? 30 : 1e6);
  window.hand.isWatched = true;
  await window.hand.steps(50, window.goOn);
  // Pictures of smoke come when they are needed first
  await window.hand.models();
  await window.hand.steps(50, window.goOn);
  window.hand.isWatched = false;
  window.hand.picture(0.5);
  const at = ctx.scene.cameraTarget.clone(), inPicture = units.filter(eid => { if (!ctx.unitRenderer.isShown(eid)) return false; at.set(Position.x[eid], Position.y[eid], Position.z[eid]).project(ctx.scene.camera); return Math.abs(at.x) < 1 && Math.abs(at.y) < 1; });
  return { zoom: Math.round(ctx.scene.getZoom()), units: units.length, shown: inPicture.length };
}

/** Runs in the page: one step, and the two pictures after it. */
async function countPicture(isPainted) {
  const { ctx, card, hand } = window;
  card.watch(ctx);
  window.goOn();
  await hand.steps(1);
  card.begin(); hand.picture(0.3); const first = card.end();
  card.begin(); hand.picture(0.7); const second = card.end();
  const points = isPainted ? card.points(ctx) : null;
  return { passes: second.passes, sent: { 'after a step': first.sent, 'between two steps': second.sent }, calls: { step: first.words, between: second.words }, points, particles: ctx.effects.particles.count, lights: card.lights(ctx) };
}

/** Runs in the page: milliseconds of script, with everything told to the card but to draw. */
async function clock({ steps, rounds }) {
  const { ctx, card, hand, game } = window, scene = ctx.scene;
  const spent = new Map(), wrap = (owner, name, label) => {
    const real = owner?.[name];
    if (typeof real !== 'function') return;
    owner[name] = function (...given) { const t = hand.now(); try { return real.apply(this, given); } finally { spent.set(label, (spent.get(label) ?? 0) + hand.now() - t); } };
  };
  if (!window.isClocked) {
    window.isClocked = true;
    window.spent = spent;
    wrap(ctx.effectsManager, 'follow', 'shells'); wrap(ctx.unitRenderer, 'update', 'units'); wrap(ctx.effects, 'tick', 'effects');
    for (const part of ['weapons', 'wounds', 'dust']) wrap(ctx.effectsManager[part], 'tick', part);
    wrap(ctx.effectsManager.wounds, 'watch', 'wounds.watch');
    wrap(ctx.effectsManager, 'tick', 'battle'); wrap(ctx.fogOfWar, 'update', 'shroud'); wrap(ctx.minimapRenderer, 'update', 'minimap');
    wrap(ctx.effects, 'frame', 'effects'); wrap(ctx.effects.sprites, 'end', 'sort'); wrap(ctx.unitRenderer, 'drawMarks', 'marks'); wrap(ctx.effects.particles, 'draw', 'clouds'); wrap(ctx.effectsManager, 'frame', 'battle');
    wrap(ctx.unitRenderer, 'frame', 'units');
    wrap(scene.stage, 'prepare', 'stage'); wrap(scene, 'drawShadows', 'shadow'); wrap(scene.renderer, 'render', 'three');
  }
  const { spent: sums } = window, middle = list => list.sort((a, b) => a - b)[list.length >> 1];
  const all = { update: Infinity, first: Infinity, render: Infinity, updateParts: {}, firstParts: {}, renderParts: {}, updates: 0, pictures: 0 };
  const onlooker = game.onlooker, bus = window._eventBus;
  // Other programs take their share of the machine, now more and now less: a piece of work that is always the same says how much
  const things = Array.from({ length: 4000 }, (_, i) => ({ x: i, y: i * 0.5, next: (i * 1237) % 4000 }));
  const gauge = () => { const t = hand.now(); let sum = 0; for (let k = 0; k < 25; k++) for (let i = 0, at = 0; i < 4000; i++) { const thing = things[at]; sum += thing.x * thing.y; thing.y = sum % 7; at = thing.next; } return hand.now() - t + (sum < 0 ? 1 : 0); };
  let quiet = Infinity;
  for (let i = 0; i < 60; i++) quiet = Math.min(quiet, gauge());
  let update = 0;
  game.onlooker = world => { const t = hand.now(); onlooker(world); update = hand.now() - t; };
  card.idle = true;
  let pace = 1;
  const take = into => { for (const [name, ms] of sums) (into[name] ??= []).push(ms * pace); sums.clear(); };
  for (let round = 0; round < rounds; round++) {
    const updates = [], renders = [], firsts = [], updateParts = {}, renderParts = {}, firstParts = {};
    for (let i = 0; i < steps / rounds; i++) {
      window.goOn();
      const now = gauge();
      quiet = Math.min(quiet, now);
      pace = quiet / now;
      sums.clear();
      game.step();
      const t = hand.now();
      bus.emit('game:tick', { tick: game.getTickCount(), steps: 1 });
      updates.push((update + hand.now() - t) * pace);
      take(updateParts);
      await hand.rest();
      // The first picture after a step has more to do than those between, of which there are as many or more
      [0.2, 0.6].forEach((alpha, k) => {
        const t = hand.now();
        hand.picture(alpha);
        (k ? renders : firsts).push((hand.now() - t) * pace);
        take(k ? renderParts : firstParts);
      });
      if (i % 5 === 4) await new Promise(done => setTimeout(done));
    }
    all.updates += updates.length; all.pictures += renders.length + firsts.length;
    const u = middle(updates), r = middle(renders), middles = lists => Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, middle(list)]));
    if (u < all.update) { all.update = u; all.updateParts = middles(updateParts); }
    const first = middle(firsts);
    if (first < all.first) { all.first = first; all.firstParts = middles(firstParts); }
    if (r < all.render) { all.render = r; all.renderParts = middles(renderParts); }
  }
  card.idle = false;
  game.onlooker = onlooker;
  return all;
}

/** Runs in the page before anything else: listens to what is told to the card. */
function watchCard() {
  const gl = WebGL2RenderingContext.prototype, card = window.card = { idle: false };
  const sizes = new Map(), bound = new Map();
  let label = 'other', fills = null, passes = null, sent = null, words = 0, geometry = null;
  const note = (name, bytes) => { if (!sent || !bytes) return; const known = sent.get(name) ?? [0, 0]; known[0] += bytes; known[1]++; sent.set(name, known); };
  const around = (name, before) => { const real = gl[name]; gl[name] = function (...given) { if (before.call(this, ...given) === false) return undefined; return real.apply(this, given); }; };
  for (const name of Object.getOwnPropertyNames(gl)) {
    const { value } = Object.getOwnPropertyDescriptor(gl, name);
    if (typeof value === 'function' && name !== 'constructor') gl[name] = function (...given) { words++; return value.apply(this, given); };
  }
  const draw = (mode, count, copies = 1, first = null) => {
    if (passes && count * copies > 0) {
      const corners = first === null || !geometry ? count : cornersOf(geometry, first, first + count);
      const pass = passes[label] ??= { calls: 0, triangles: 0, corners: 0 };
      pass.calls++;
      if (fills) { const points = fills.size(), { uniforms } = fills.material; pass.filled = (pass.filled ?? 0) + points; pass.reads = (pass.reads ?? 0) + points * (uniforms.stride ? 5 : uniforms.wide ? 2 : 4); }
      pass.triangles += mode === 4 ? count / 3 * copies : 0;
      pass.corners += corners * copies;
    }
    return !card.idle;
  };
  const size = type => type === 0x1405 ? 4 : type === 0x1403 ? 2 : 1;
  around('drawElements', (mode, count, type, offset) => draw(mode, count, 1, offset / size(type)));
  around('drawArrays', (mode, first, count) => draw(mode, count));
  around('drawElementsInstanced', (mode, count, type, offset, copies) => draw(mode, count, copies, offset / size(type)));
  around('drawArraysInstanced', (mode, first, count, copies) => draw(mode, count, copies));
  for (const name of ['clear', 'clearBufferfv', 'clearBufferfi', 'blitFramebuffer', 'generateMipmap']) around(name, () => !card.idle);
  const units = 0x84C0;
  let unit = units;
  around('activeTexture', which => { unit = which; });
  around('bindTexture', (target, texture) => { bound.set(target + unit * 65536, texture); });
  around('bindBuffer', (target, buffer) => { bound.set(target, buffer); });
  around('bindRenderbuffer', (target, buffer) => { bound.set(target, buffer); });
  const FORMATS = { 0x8814: [16, 'rgba32f'], 0x881A: [8, 'rgba16f'], 0x8D88: [8, 'rgba16i'], 0x8058: [4, 'rgba8'], 0x8C43: [4, 'srgb8a8'], 0x1908: [4, 'rgba'], 0x8229: [1, 'r8'], 0x1903: [1, 'r'], 0x81A6: [4, 'depth24'], 0x8CAC: [4, 'depth32f'], 0x88F0: [4, 'depth24s8'], 0x83F2: [1, 'dxt3'], 0x8815: [12, 'rgb32f'], 0x822E: [4, 'r32f'], 0x8230: [8, 'rg32f'], 0x8236: [4, 'r32ui'], 0x8D70: [16, 'rgba32ui'], 0x8D82: [16, 'rgba32i'], 0x8235: [4, 'r32i'] };
  const bytesOf = (format, points) => (FORMATS[format] ?? [4])[0] * points, nameOf = format => (FORMATS[format] ?? [0, `0x${format?.toString(16)}`])[1];
  const textureNow = target => bound.get((target >= 0x8515 && target <= 0x851A ? 0x8513 : target) + unit * 65536);
  const keep = (thing, kind, name, bytes) => { if (thing) sizes.set(thing, { kind, name, bytes }); };
  around('texStorage2D', (target, levels, format, w, h) => { let sum = 0; for (let i = 0; i < levels; i++) sum += bytesOf(format, Math.max(1, w >> i) * Math.max(1, h >> i)); keep(textureNow(target), 'textures', `${w}x${h} ${nameOf(format)} ${levels} levels`, sum); });
  around('texStorage3D', (target, levels, format, w, h, d) => { let sum = 0; for (let i = 0; i < levels; i++) sum += bytesOf(format, Math.max(1, w >> i) * Math.max(1, h >> i) * d); keep(textureNow(target), 'textures', `${w}x${h}x${d} ${nameOf(format)} ${levels} levels`, sum); });
  around('texImage2D', function (target, level, format, w, h, ...rest) { if (typeof h === 'number' && level === 0 && rest.length > 2) keep(textureNow(target), 'textures', `${w}x${h} ${nameOf(format)} by texImage`, bytesOf(format, w * h)); const data = rest.at(-1); note(`image ${w}x${h}`, data?.byteLength ?? 0); });
  around('compressedTexImage2D', (target, level, format, w, h, border, data) => { keep(textureNow(target), 'textures', `${w}x${h} ${nameOf(format)}`, data.byteLength); note('compressed', data.byteLength); });
  around('texSubImage2D', (target, level, x, y, w, h, format, type, data) => note(`texture ${w}x${h}`, data && typeof w === 'number' ? bytesOfPart(w * h, format, type) : 0));
  around('texSubImage3D', (target, level, x, y, z, w, h, d, format, type, data) => note(`texture ${w}x${h}x${d}`, data ? bytesOfPart(w * h * d, format, type) : 0));
  const bytesOfPart = (points, format, type) => points * (format === 0x1903 || format === 0x8D94 ? 1 : format === 0x8227 || format === 0x8228 ? 2 : 4) * (type === 0x1406 || type === 0x1405 || type === 0x1404 ? 4 : type === 0x1402 || type === 0x140B || type === 0x1403 ? 2 : 1);
  around('bufferData', (target, data) => { const bytes = typeof data === 'number' ? data : data?.byteLength ?? 0; keep(bound.get(target), 'buffers', target === 0x8893 ? 'index' : 'attributes', bytes); note('new buffer', typeof data === 'number' ? 0 : bytes); });
  around('bufferSubData', (target, offset, data, start, length) => note('part of a buffer', length ? length * data.BYTES_PER_ELEMENT : data.byteLength));
  around('renderbufferStorage', (target, format, w, h) => keep(bound.get(target), 'textures', `target ${w}x${h} ${nameOf(format)}`, bytesOf(format, w * h)));
  around('renderbufferStorageMultisample', (target, samples, format, w, h) => keep(bound.get(target), 'textures', `target ${w}x${h} ${nameOf(format)} x${samples}`, bytesOf(format, w * h * Math.max(1, samples))));
  around('deleteTexture', texture => { sizes.delete(texture); });
  around('deleteBuffer', buffer => { sizes.delete(buffer); });
  around('deleteRenderbuffer', buffer => { sizes.delete(buffer); });

  const nameOfMesh = (ctx, object, material, camera) => {
    const { stage } = ctx.scene, pip = ctx.scene.getPIPRenderer();
    if (camera === pip?.camera) return 'small picture';
    if (object.userData.pass) return object.userData.pass;
    if (object.parent === stage.shadows) return 'shadow';
    if (object.parent === stage.overhead) return 'from above';
    if (object.parent === stage.depths) return 'depths';
    // What fills a whole picture in memory (Pass.ts), by what it is for
    if (!object.parent && !material.depthTest) return material.uniforms.stride ? 'made soft' : 'other passes';
    if (object.parent === stage.root) return material.defines?.GHOST ? 'units cloaked' : ['units solid', 'units clear', 'units glow'][material.defines?.BLEND] ?? 'units';
    if (object === ctx.effects.sprites.mesh) return 'clouds';
    if (object === ctx.effectsManager.tracks?.mesh || object === ctx.effectsManager.marks?.mesh) return 'marks';
    return object.name || object.type;
  };
  const ranges = new WeakMap();
  /** How many corners of a geometry a range of its index names */
  const cornersOf = ({ index }, from, to) => {
    if (!index.array || index.usage === 35048) return Math.round((to - from) * 2 / 3);
    let known = ranges.get(index);
    if (!known) ranges.set(index, known = new Map());
    const key = `${from} ${to}`;
    if (!known.has(key)) known.set(key, new Set(index.array.subarray(from, to)).size);
    return known.get(key);
  };
  card.watch = ctx => {
    if (card.isWatching) return;
    card.isWatching = true;
    const { renderer } = ctx.scene, real = renderer.renderBufferDirect;
    renderer.renderBufferDirect = (camera, scene, shape, material, object, group) => {
      label = nameOfMesh(ctx, object, material, camera);
      // What the object draws by itself afterwards belongs to it too
      geometry = shape;
      const size = () => { const target = renderer.getRenderTarget(), { width, height } = target ?? renderer.domElement; return width * height; };
      fills = !object.parent && !material.depthTest ? { material, size } : null;
      real(camera, scene, shape, material, object, group);
      fills = null;
    };
  };
  card.begin = () => { passes = {}; sent = new Map(); words = 0; };
  card.end = () => {
    const out = { passes, sent: [...sent].map(([name, [bytes, times]]) => [name, bytes, times]).sort((a, b) => b[1] - a[1]), words };
    passes = sent = null;
    return out;
  };
  card.kept = () => {
    const lists = { textures: new Map(), buffers: new Map() };
    let all = 0;
    for (const { kind, name, bytes } of sizes.values()) { const known = lists[kind].get(name) ?? [0, 0]; known[0] += bytes; known[1]++; lists[kind].set(name, known); all += bytes; }
    const sorted = list => [...list].map(([name, [bytes, times]]) => [name, bytes, times]).sort((a, b) => b[1] - a[1]);
    return { textures: sorted(lists.textures), buffers: sorted(lists.buffers), all };
  };
  card.lights = ctx => { let lights = 0; ctx.scene.scene.traverse(thing => { const material = Array.isArray(thing.material) ? thing.material[0] : thing.material; lights = Math.max(lights, material?.uniforms?.lightCount?.value ?? 0); }); return lights; };

  /** Draws the last picture again so that each run of a fragment shader adds one to its point, each part of the picture in a colour of its own. */
  card.points = ctx => {
    const { scene } = ctx, { renderer } = scene, { stage } = scene;
    const Target = scene.shadowTarget.constructor, size = renderer.getDrawingBufferSize({ set(x, y) { this.x = x; this.y = y; return this; }, multiplyScalar(s) { this.x *= s; this.y *= s; return this; }, floor() { this.x = Math.floor(this.x); this.y = Math.floor(this.y); return this; }, x: 0, y: 0 });
    const out = { passes: {} }, FLOAT = 1015, RGBA = 1023, ADD = 100, CUSTOM = 5, ONE = 201;
    const made = new Map();
    /** The source of a shader with every look at a texture counted */
    const withReads = source => {
      let out = '';
      for (let at = 0; ;) {
        const found = /\b(texture(2D|Lod|Grad|LodOffset)?|texelFetch)\s*\(/g;
        found.lastIndex = at;
        const next = found.exec(source);
        if (!next) return 'float reads_ = 0.0;\n' + out + source.slice(at);
        let end = found.lastIndex;
        for (let deep = 1; deep > 0; end++) deep += source[end] === '(' ? 1 : source[end] === ')' ? -1 : 0;
        // What stands between the brackets may look at a texture too
        const inside = withReads(source.slice(found.lastIndex, end - 1)).slice('float reads_ = 0.0;\n'.length);
        out += `${source.slice(at, next.index)}(reads_ += 1.0, ${next[0]}${inside}))`;
        at = end;
      }
    };
    const counting = (material, channel, isReads) => {
      const key = `${material.uuid} ${channel} ${isReads}`;
      if (made.has(key)) return made.get(key);
      const weight = [0, 0, 0, 0];
      if (channel !== null) weight[channel] = 1;
      const fragmentShader = isReads && material.isShaderMaterial ? withReads(material.fragmentShader) : material.fragmentShader, times = isReads ? ' * reads_' : '';
      const common = { side: material.side, depthTest: material.depthTest, depthWrite: material.depthWrite, transparent: material.transparent, blending: CUSTOM, blendEquation: ADD, blendSrc: ONE, blendDst: ONE, blendSrcAlpha: ONE, blendDstAlpha: ONE, polygonOffset: material.polygonOffset, polygonOffsetFactor: material.polygonOffsetFactor, polygonOffsetUnits: material.polygonOffsetUnits };
      const copy = material.isShaderMaterial ? new material.constructor({ uniforms: material.uniforms, defines: material.defines, vertexShader: material.vertexShader, fragmentShader: fragmentShader.replace(/void\s+main\s*\(\s*\)/, 'void main_()') + `\nvoid main() { main_(); gl_FragColor = vec4(${weight.map(n => n.toFixed(1)).join(', ')})${times}; }`, ...common }) : material;
      // three.js writes the last colour after main: no change for what it does not know
      made.set(key, copy);
      return copy;
    };
    const run = (root, camera, target, channelOf, isReads = false) => {
      const changed = [];
      root.traverse(thing => {
        if (!thing.material) return;
        const was = thing.material;
        changed.push([thing, was]);
        thing.material = Array.isArray(was) ? was.map(each => counting(each, channelOf(thing, each), isReads)) : counting(was, channelOf(thing, was), isReads);
      });
      const background = root.background, before = renderer.getClearAlpha();
      root.background = null;
      renderer.setClearAlpha(0);
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(root, camera);
      const numbers = new Float32Array(target.width * target.height * 4);
      renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, numbers);
      renderer.setRenderTarget(null);
      renderer.setClearAlpha(before);
      root.background = background;
      for (const [thing, was] of changed) thing.material = was;
      return numbers;
    };
    const target = new Target(size.x, size.y, { type: FLOAT, format: RGBA }), points = size.x * size.y;
    const groups = [['ground', 'units solid', 'units clear', 'units glow'], ['clouds', 'marks', 'ribbons', 'air']];
    const all = new Float32Array(points), clouds = new Float32Array(points);
    for (const names of groups) {
      const channelOf = (thing, material) => { const at = names.indexOf(nameOfMesh(ctx, thing, material, scene.camera)); return at < 0 ? null : at; };
      const numbers = run(scene.scene, scene.camera, target, channelOf), read = run(scene.scene, scene.camera, target, channelOf, true);
      names.forEach((name, channel) => {
        let sum = 0, reads = 0;
        for (let i = 0; i < points; i++) { const n = numbers[i * 4 + channel]; sum += n; reads += read[i * 4 + channel]; all[i] += n; if (name === 'clouds' || name === 'air') clouds[i] += n; }
        if (sum) out.passes[name] = { sum, size: points, reads };
      });
    }
    const shape = list => { let sum = 0; for (const n of list) sum += n; const sorted = list.slice().sort(); return { mean: sum / points, most95: sorted[Math.floor(points * 0.95)], most99: sorted[Math.floor(points * 0.99)], most: sorted[points - 1] }; };
    Object.assign(out, shape(all), { clouds: shape(clouds) });
    const { width, height } = scene.shadowTarget, shadow = new Target(width, height, { type: FLOAT, format: RGBA });
    for (const [name, root, camera, isOn] of [['shadow', stage.shadows, scene.shadowCamera, true], ['from above', stage.overhead, scene.shadowCamera, stage.overhead && ctx.scene.scene.getObjectByName('ground').material.uniforms.overhead?.value.z > 0]]) {
      if (!isOn) continue;
      const of = name === 'shadow' ? shadow : new Target(1024, 1024, { type: FLOAT, format: RGBA }), [sum, reads] = [false, true].map(isReads => { const numbers = run(root, camera, of, () => 0, isReads); let sum = 0; for (let i = 0; i < numbers.length; i += 4) sum += numbers[i]; return sum; });
      if (sum) out.passes[name] = { sum, size: of.width * of.height, reads };
    }
    target.dispose(); shadow.dispose();
    for (const copy of made.values()) if (copy.isShaderMaterial) copy.dispose();
    return out;
  };
}
