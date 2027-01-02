/**
 * What a step of the rules takes of the page's processor time, and the pictures round it, for one version or for two in turns: the melee of
 * tools/battle/melee.ts with the rules in their worker, as it is played. Two versions see the same steps of the same battle.
 *   node tools/play/after.mjs [5000] [usual,near,far,out] [--new http://localhost:8080] [--old http://localhost:8081] [--rounds 5] [--steps 100] [--warm 1000] [--map M29] [--shroud] [--parts] [--garbage] [--profile after|picture]
 * It is the time of the page's own thread, so other programs count less than by the clock. Nothing is drawn: a browser without a card would do that here as well.
 * In milliseconds, 20 of 100 are shorter / middle / 95 of 100 / 99 of 100 / most. On a busy machine the first is the one to compare by.
 * - `after a step`: packet, units, effects, radar and side bar.
 * - `picture with a step`: all of the script of the first picture that shows it, with the work before if it had to wait for that.
 * - `between`: a picture in which no step comes.
 * - Timers, such as those of the side bar, hold up pictures as well.
 * --look original,rich: the look of the first version and of the second, or of both.
 * --warm: so many steps go by before. --parts: what each part takes. --garbage: bytes that are thrown away for each step, and who makes them.
 * --profile: which functions; serve a version that is not --production, or nobody can read their names. KEEP=FILE keeps the last profile.
 */
import { writeFileSync } from 'node:fs';
import { launch, meleeCode } from './hold.mjs';

const args = process.argv.slice(2), given = (name, usual) => { const at = args.indexOf(`--${name}`); return at < 0 ? usual : args.splice(at, 2)[1]; }, has = name => { const at = args.indexOf(`--${name}`); return at >= 0 && !!args.splice(at, 1); };
const versions = [['old', given('old')], ['new', given('new', `http://localhost:${process.env.PORT ?? 8080}`)]].filter(([, address]) => address);
const rounds = +given('rounds', 5), steps = +given('steps', 100), warm = +given('warm', 1000), map = given('map', 'M29'), profiled = given('profile'), isShrouded = has('shroud'), isParted = has('parts'), isWeighed = has('garbage'), looks = given('look', 'original').split(',');
const counts = (args[0] ?? '5000').split(',').map(Number), views = (args[1] ?? 'usual').split(',');
const PARTS = [
  ['effectsManager', 'follow', 'shells'], ['unitRenderer', 'update', 'units'], ['effects', 'tick', 'effects'], ['effectsManager', 'tick', 'battle'], ['fogOfWar', 'update', 'shroud'], ['minimapRenderer', 'update', 'radar'],
  ['unitRenderer', 'frame', 'figures'], ['scene.stage', 'prepare', 'rows'], ['scene', 'drawShadows', 'shadows'], ['scene.renderer', 'render', 'three'],
];

const browser = await launch();
try { for (const living of counts) for (const view of views) await compare(living, view); } finally { await browser.close(); }

async function compare(living, view) {
  const pages = [];
  for (const [i, [name, address]] of versions.entries()) pages.push({ name, ...await open(address, living, looks[i] ?? looks[0]) });
  const place = await pages[0].page.evaluate(densest);
  for (const { page } of pages) await page.evaluate(goThere, { place, view });
  const got = new Map(pages.map(({ name }) => [name, { after: [], apart: [], ready: [], late: 0, picture: [], between: [], timers: [], parts: new Map(), steps: 0, bytes: 0, sites: new Map(), functions: new Map() }]));
  for (let round = -1; round < rounds; round++) for (const one of round % 2 ? pages : pages.toReversed()) {
    const { events, timers, garbage, profile } = await watch(one, round < 0 ? 25 : steps);
    if (round < 0) continue;
    got.get(one.name).timers.push(...timers);
    read(got.get(one.name), events, garbage, profile);
  }
  for (const { name, page, errors } of pages) {
    const { seen, lasts } = await page.evaluate(() => ({ seen: window.ctx.scene.stage.inSight, lasts: window.game.getTickCount() }));
    say(`${living} units, ${view}${isShrouded ? ', shroud' : ''}, ${name}: ${seen} models in the picture, up to step ${lasts}`, got.get(name));
    if (errors.length) console.log('ERRORS', errors.slice(0, 3));
    await page.context().close();
  }
}

async function open(address, living, look) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } }), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(300_000);
  page.on('pageerror', error => errors.push(String(error.stack).slice(0, 600)));
  await page.addInitScript(() => {
    const draw = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => draw(time => {
      if (!window.isWatched) return callback(time);
      console.timeStamp('p('); callback(time); console.timeStamp('p)');
    });
  });
  await page.addInitScript(look => localStorage.setItem('ebfd_look', look), look);
  await page.goto(`${address}/?skirmish=AT,${map},HK:hard,OR:hard,AT:hard,HK:hard&seed=1`);
  await page.waitForFunction(() => window.game?.getTickCount() > 0 && !document.getElementById('loading-screen')?.checkVisibility(), undefined);
  await page.evaluate(([code, living]) => window.inRules(({ ctx, ecs, game }, code, living) => {
    const own = { _ecsRefs: ecs };
    new Function('window', code)(own);
    const goOn = own.melee(ctx, living), { step } = game;
    game.step = function () { goOn(); step.call(this); };
  }, code, living), [await meleeCode(), living]);
  await page.evaluate(isShrouded => {
    if (!isShrouded) window.ctx.fogOfWar.setEnabled(false);
    window.ctx.audioManager.playEvent = () => {};
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'clear', 'clearBufferfv', 'clearBufferfi', 'blitFramebuffer', 'generateMipmap']) WebGL2RenderingContext.prototype[name] = () => {};
  }, isShrouded);
  await page.evaluate(listen, isParted ? PARTS : []);
  // Until the browser knows which functions are worth its best. Whoever changes an object of the game after that, as `listen` does, makes it forget them all
  await page.evaluate(() => window.game.setSpeed(3));
  await page.waitForFunction(warm => window.game.getTickCount() > warm, warm);
  await page.evaluate(() => { window.game.setSpeed(1); window.game.pause(); });
  return { page, errors, client: await context.newCDPSession(page) };
}

/** Runs in the page: where the crowd is densest. */
function densest() {
  const { Health, Position, unitQuery } = window._ecsRefs, units = [...unitQuery(window.game.getWorld())].filter(eid => Health.current[eid] > 0 && Position.x[eid] >= 0);
  const near = at => units.filter(eid => Math.hypot(Position.x[eid] - Position.x[at], Position.z[eid] - Position.z[at]) < 32).length;
  const thick = units.filter((_, i) => i % Math.ceil(units.length / 200) === 0).map(eid => [near(eid), eid]).sort((a, b) => b[0] - a[0])[0][1];
  return [Position.x[thick], Position.z[thick]];
}

/** Runs in the page. */
function goThere({ place, view }) {
  const { scene } = window.ctx;
  scene.swoop = null;
  scene.straighten();
  scene.snapTo(...place);
  // As a large battle has it: twice as far out
  if (view === 'out') scene.setRoom(2);
  if (view !== 'usual') scene.setZoom(view === 'near' ? 30 : 1e6);
}

/** Runs in the page: marks where each piece of work begins and ends. */
function listen(parts) {
  const { ctx, game } = window, bus = window._eventBus, emit = bus.emit;
  const around = (owner, name, label) => {
    const real = owner[name];
    owner[name] = function (...given) { if (!window.isWatched) return real.apply(this, given); console.timeStamp(`${label}(`); const back = real.apply(this, given); console.timeStamp(`${label})`); return back; };
  };
  const { follow } = game;
  game.follow = function (done, hasBegun, take) {
    if (!window.isWatched || hasBegun) return follow.call(this, done, hasBegun, take);
    console.timeStamp('s(');
    follow.call(this, done, hasBegun, parts.length ? () => { console.timeStamp('packet('); take(); console.timeStamp('packet)'); } : take);
    console.timeStamp('s)');
  };
  bus.emit = function (name, data) {
    if (name !== 'game:tick' || !window.isWatched) return emit.call(this, name, data);
    console.timeStamp('t('); emit.call(this, name, data); console.timeStamp('t)');
  };
  if (ctx.scene.between) around(ctx.scene, 'between', 'r');
  for (const [way, name, label] of parts) around(way.split('.').reduce((at, step) => at[step], ctx), name, label);
}

/** So many steps of this page, while the other one stands still. */
async function watch({ page, client }, count) {
  // The browser tells of all its pages, and of the workers of each
  let own = '';
  const events = [], timers = [], take = ({ value }) => { for (const { name, pid, tid, tts, tdur, args } of value) {
    if (name === 'TimeStamp' && /[()]$/.test(args.data.message)) { events.push([args.data.message, tts]); own = `${pid} ${tid}`; }
    else if (name === 'TimerFire' && tdur) timers.push([`${pid} ${tid}`, tdur / 1000]);
  } };
  await page.evaluate(() => window.game.pause());
  await page.waitForTimeout(300);
  if (isWeighed) await client.send('HeapProfiler.startSampling', { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  else if (profiled) { await client.send('Profiler.enable'); await client.send('Profiler.setSamplingInterval', { interval: 100 }); await client.send('Profiler.start'); }
  client.on('Tracing.dataCollected', take);
  await client.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline'], excludedCategories: ['*'] } });
  await page.evaluate(count => new Promise(done => {
    const until = window.game.getTickCount() + count;
    window.isWatched = true;
    const look = () => { if (window.game.getTickCount() < until) setTimeout(look, 20); else { window.isWatched = false; done(); } };
    look();
  }), count);
  const over = new Promise(done => client.once('Tracing.tracingComplete', done));
  await client.send('Tracing.end');
  await over;
  client.off('Tracing.dataCollected', take);
  const garbage = isWeighed ? (await client.send('HeapProfiler.stopSampling')).profile : null, profile = !isWeighed && profiled ? (await client.send('Profiler.stop')).profile : null;
  if (profile && process.env.KEEP) writeFileSync(process.env.KEEP, JSON.stringify(profile));
  await page.evaluate(() => window.game.pause());
  return { events: events.sort((a, b) => a[1] - b[1]), timers: timers.filter(([thread]) => thread === own).map(([, ms]) => ms), garbage, profile };
}

function read(into, events, garbage, profile) {
  const open = [];
  // What the steps since the last picture have taken, and how much of it while a picture waited
  let after = 0, inside = 0, came = 0, parts = new Map();
  for (const [mark, at] of events) {
    const name = mark.slice(0, -1);
    if (mark.endsWith('(')) { open.push([name, at]); continue; }
    // The end of what had begun before we looked
    if (open.at(-1)?.[0] !== name) { open.length = 0; continue; }
    const ms = (at - open.pop()[1]) / 1000;
    if (name === 's' || name === 't' || name === 'r') {
      if (name === 'r') into.ready.push(ms); else after += ms;
      if (name === 's') came++;
      if (open.some(([name]) => name === 'p')) inside += ms; else into.apart.push(ms);
    } else if (name === 'p') {
      if (!came) into.between.push(ms);
      else {
        if (came === 1) { into.after.push(after); into.picture.push(ms); for (const [part, ms] of parts) { if (!into.parts.has(part)) into.parts.set(part, []); into.parts.get(part).push(ms); } }
        if (inside > 0) into.late++;
      }
      into.steps += came;
      after = inside = came = 0;
      parts = new Map();
    } else parts.set(name, (parts.get(name) ?? 0) + ms);
  }
  const nameOf = ({ functionName, url, lineNumber, columnNumber }) => `${functionName || '?'} ${url.split('/').at(-1)}:${lineNumber + 1}:${columnNumber + 1}`;
  if (garbage) {
    const walk = (node, path) => {
      const own = node.selfSize, name = nameOf(node.callFrame);
      if (own) { into.bytes += own; const site = `${name} < ${path.slice(-2).reverse().map(each => each.split(' ')[0]).join(' < ')}`; into.sites.set(site, (into.sites.get(site) ?? 0) + own); }
      for (const child of node.children ?? []) walk(child, [...path, name]);
    };
    walk(garbage.head, []);
  }
  if (profile) {
    const own = new Map(), byId = new Map(profile.nodes.map(node => [node.id, node]));
    profile.samples.forEach((id, i) => own.set(id, (own.get(id) ?? 0) + profile.timeDeltas[i]));
    const walk = (node, isIn) => {
      const { functionName } = node.callFrame, name = nameOf(node.callFrame);
      isIn ||= profiled === 'picture' ? functionName === 'loop' : functionName === 'game.follow' || functionName === 'bus.emit';
      if (isIn && own.has(node.id)) into.functions.set(name, (into.functions.get(name) ?? 0) + own.get(node.id));
      for (const child of node.children ?? []) walk(byId.get(child), isIn);
    };
    walk(profile.nodes[0], false);
  }
}

function say(title, { after, apart, ready, late, picture, between, timers, parts, steps, bytes, sites, functions }) {
  const line = list => { const sorted = list.toSorted((a, b) => a - b), at = q => (sorted[Math.floor(q * (sorted.length - 1))] ?? 0).toFixed(2); return `${at(0.2)} / ${at(0.5)} / ${at(0.95)} / ${at(0.99)} / ${at(1)}`; };
  console.log(`\n== ${title}`);
  console.log(`  after a step ${line(after)}   picture with a step ${line(picture)} (${picture.length})   between ${line(between)} (${between.length})`);
  console.log(`  of ${picture.length} pictures with a step ${late} waited for its work; done apart from a picture, in one piece: ${line(apart)}${ready.length ? `; rows, clouds and lights made ready there: ${line(ready)}` : ''}`);
  const long = timers.filter(ms => ms > 0.5);
  console.log(`  timers beside the pictures: ${(timers.reduce((a, b) => a + b, 0) / steps).toFixed(2)} for each step, ${long.length} of them longer than 0.5: ${line(long)}`);
  for (const [name, list] of parts) console.log(`    ${name.padEnd(8)} ${line(list)}`);
  const top = (from, unit) => { for (const [name, sum] of [...from].sort((a, b) => b[1] - a[1]).slice(0, 45)) console.log(`    ${(sum / unit / steps).toFixed(3)}  ${name}`); };
  if (bytes) { console.log(`  ${(bytes / 1024 / steps).toFixed(0)} KB of garbage for each step with its pictures`); top(sites, 1024); }
  if (functions.size) { console.log(`  ms in each step: ${([...functions.values()].reduce((a, b) => a + b, 0) / 1000 / steps).toFixed(2)}`); top(functions, 1000); }
}
