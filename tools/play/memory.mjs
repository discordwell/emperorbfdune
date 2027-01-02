/**
 * Does the page's memory grow in a long battle? Plays one much faster than usual, the rules in their worker, and writes each minute of the game
 * what is left after a collection. Nothing is painted, all else is done: figures, clouds, what is sent to the card. The camera goes from fight to fight.
 *   PORT=8120 node tools/play/memory.mjs                       two to four minutes: 300 units in one melee, the fallen come back, so that nothing but a leak may grow
 *   PORT=8120 node tools/play/memory.mjs --battle "skirmish=,M29,AT:hard,HK:hard,OR:hard,AT:hard&size=large&seed=1" --minutes 30
 * --living 300: units of the melee. --quiet 10: from this minute on the computers sleep. --speed 12: so many times faster than usual.
 * --still: the camera stays. --snapshots DIR [--at 10,20,30]: heap snapshots of the page at these minutes, for the developer tools of Chrome.
 * Page and worker: "objects + blocks of numbers" in MB. At the end: how much more the last third of the run has than the one
 * before it, and the lists, maps and sets of the page that got longer and longer, by the way to them from ctx. A few MB more are models and sounds,
 * which are loaded until every kind has been seen and heard. These lists may grow: orders.record, gameStats, wounds.craters (one for each tile at
 * most), effects.lamps (as long as the most lights at once), stage.freeWays (places of the fallen, for the next) and stage.troupes (one for each model).
 */
import { createWriteStream } from 'node:fs';
import { launch, meleeCode } from './hold.mjs';

const args = process.argv.slice(2), given = (name, usual) => { const at = args.indexOf(`--${name}`); return at < 0 ? usual : args[at + 1]; };
const battle = given('battle', null), minutes = +given('minutes', 12), living = +given('living', 300), quiet = +given('quiet', Infinity), speed = +given('speed', 12);
const isStill = args.includes('--still'), snapshots = given('snapshots', null), snapshotsAt = given('at', '10,20,30').split(',').map(Number);
const address = process.env.ADDRESS ?? `http://localhost:${process.env.PORT ?? 8080}`, MINUTE = 1500, MB = 2 ** 20;

const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = [];
  page.on('pageerror', error => errors.push(String(error.stack).slice(0, 400)));
  page.on('console', message => { if (message.type() === 'error' && !/404/.test(message.text())) errors.push(message.text().slice(0, 400)); });
  await page.addInitScript(leaveOutPainting);
  await page.goto(`${address}/?${battle ?? 'skirmish=AT,M29,HK:hard,OR:hard,AT:hard,HK:hard&seed=1'}`);
  await page.waitForFunction(() => window.game?.getTickCount() > 5, undefined, { timeout: 180_000 });
  if (!battle) await page.evaluate(([code, living]) => window.inRules(({ ctx, ecs, game }, code, living) => {
    const own = { _ecsRefs: ecs };
    new Function('window', code)(own);
    const goOn = own.melee(ctx, living), { step } = game;
    ctx.victorySystem.setEnabled(false);
    game.step = function () { goOn(); step.call(this); };
  }, code, living), [await meleeCode(), living]);
  await page.evaluate(speed => {
    // Faster than a person may choose
    window.game.speedMultiplier = speed;
    window.game.feed.setSpeed(speed);
  }, speed);
  if (!isStill) await page.evaluate(travel);

  const heap = await heaps(page), rows = [];
  const look = async minute => {
    const [own, rules] = await heap.measure(), seen = await page.evaluate(count);
    rows.push({ minute, page: own, rules, ...seen, lists: new Map(await page.evaluate(measureLists)) });
    console.log(`${String(minute).padStart(3)} min  ${String(seen.units).padStart(5)} units  page ${f(own)}  worker ${f(rules)}  card ${(seen.card / MB).toFixed(0)} MB in ${seen.buffers} buffers, ${seen.textures} textures  ${seen.nodes} nodes`);
    if (snapshots && snapshotsAt.includes(minute)) await heap.snapshot(`${snapshots}/${minute}.heapsnapshot`);
  };
  await look(0);
  for (let minute = 1; minute <= minutes; minute++) {
    await page.waitForFunction(tick => window.game.getTickCount() >= tick, minute * MINUTE, { timeout: 600_000, polling: 50 });
    await look(minute);
    if (minute === quiet) await page.evaluate(() => window.inRules(({ ctx, game }) => { game.systems = game.systems.filter(system => !ctx.aiPlayers.includes(system)); }));
  }
  const parts = [['objects of the page', r => r.page.objects], ['its blocks', r => r.page.blocks], ['objects of the worker', r => r.rules.objects], ['its blocks', r => r.rules.blocks], ['card', r => r.card / MB]];
  console.log(`The last third has more, MB: ${parts.map(([name, of]) => `${name} ${(mean(lastThird(rows), of) - mean(middleThird(rows), of)).toFixed(1)}`).join(', ')}`);
  console.log('Longer and longer:', longer(rows) || 'nothing');
  if (errors.length) console.log('ERRORS', errors.length, errors.slice(0, 3));
} finally { await browser.close(); }

function f({ objects, blocks }) { return `${objects.toFixed(1)} + ${blocks.toFixed(1)}`; }

function lastThird(rows) { return rows.slice(-Math.floor(rows.length / 3)); }
function middleThird(rows) { const third = Math.floor(rows.length / 3); return rows.slice(-2 * third, -third); }
function mean(rows, of) { return rows.reduce((sum, row) => sum + of(row), 0) / rows.length; }

/** Lists that were never so short in the last third of the run as they were at most in the third before it. */
function longer(rows) {
  const last = lastThird(rows), middle = middleThird(rows);
  const sizes = (part, name) => part.map(({ lists }) => lists.get(name) ?? 0);
  return [...new Set(last.flatMap(({ lists }) => [...lists.keys()]))].map(name => [name, Math.max(...sizes(middle, name)), Math.min(...sizes(last, name)), last.at(-1)?.lists.get(name) ?? 0])
    .filter(([, before, since]) => since > before + 5).sort((a, b) => b[3] - a[3]).map(([name, before, , now]) => `\n  ${name}: ${before}, then ${now}`).join('');
}

/** The memory of the page and of the worker of the rules. */
async function heaps(page) {
  const own = await page.context().newCDPSession(page), top = await browser.newBrowserCDPSession();
  const { targetInfos } = await top.send('Target.getTargets'), { targetId } = targetInfos.find(({ type, url }) => type === 'worker' && /rules/.test(url));
  const { sessionId } = await top.send('Target.attachToTarget', { targetId, flatten: false }), waiting = new Map();
  let last = 0;
  top.on('Target.receivedMessageFromTarget', ({ message }) => { const { id, result } = JSON.parse(message); waiting.get(id)?.(result); waiting.delete(id); });
  const inWorker = method => new Promise(done => { waiting.set(++last, done); void top.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: last, method }) }); });
  const measure = async send => {
    // What the first one sets free lets go of more
    for (let i = 0; i < 2; i++) await send('HeapProfiler.collectGarbage');
    const { usedSize, backingStorageSize } = await send('Runtime.getHeapUsage');
    return { objects: usedSize / MB, blocks: backingStorageSize / MB };
  };
  return {
    measure: () => Promise.all([measure(method => own.send(method)), measure(inWorker)]),
    async snapshot(path) {
      const file = createWriteStream(path), write = ({ chunk }) => file.write(chunk);
      own.on('HeapProfiler.addHeapSnapshotChunk', write);
      await own.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
      own.off('HeapProfiler.addHeapSnapshotChunk', write);
      await new Promise(done => file.end(done));
    },
  };
}

/** Runs in the page before anything else: a program that paints in the place of a card would take all the time. Counts what the card holds. */
function leaveOutPainting() {
  const gl = WebGL2RenderingContext.prototype, bound = {}, held = window.held = { buffers: new Map(), textures: new Map() };
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'clear', 'blitFramebuffer', 'generateMipmap']) gl[name] = () => {};
  const after = (name, note) => { const real = gl[name]; gl[name] = function (...given) { note(...given); return real.apply(this, given); }; };
  after('bindBuffer', (target, buffer) => { bound[target] = buffer; });
  after('bindTexture', (target, texture) => { bound.texture = texture; });
  after('bufferData', (target, data) => { held.buffers.set(bound[target], typeof data === 'number' ? data : data.byteLength); });
  after('deleteBuffer', buffer => { held.buffers.delete(buffer); });
  after('deleteTexture', texture => { held.textures.delete(texture); });
  const size = { 0x8814: 16, 0x8815: 12, 0x881A: 8, 0x8D88: 8, 0x8230: 8, 0x8D70: 16, 0x8D82: 16, 0x8229: 1, 0x1903: 1, 0x83F2: 1 };
  const keep = (levels, format, w, h, deep = 1) => held.textures.set(bound.texture, (size[format] ?? 4) * w * h * deep * (levels > 1 ? 4 / 3 : 1));
  after('texStorage2D', (target, ...rest) => keep(...rest));
  after('texStorage3D', (target, ...rest) => keep(...rest));
  after('texImage2D', (target, level, format, w, h) => { if (level === 0 && typeof h === 'number') keep(1, format, w, h); });
  after('compressedTexImage2D', (target, level, format, w, h, border, data) => { if (level === 0) held.textures.set(bound.texture, data.byteLength); });
}

/** Runs in the page: every two seconds the camera goes to another unit. */
function travel() {
  const { ctx, game } = window, { Health, Position, unitQuery } = window._ecsRefs;
  let turn = 0;
  setInterval(() => {
    const units = [...unitQuery(game.getWorld())].filter(eid => Health.current[eid] > 0 && Position.x[eid] >= 0);
    if (units.length === 0) return;
    const eid = units[(turn++ * 7919) % units.length];
    ctx.scene.snapTo(Position.x[eid], Position.z[eid]);
  }, 2000);
}

/** Runs in the page. */
function count() {
  const { Health, unitQuery } = window._ecsRefs, sum = sizes => [...sizes.values()].reduce((a, b) => a + b, 0), { buffers, textures } = window.held;
  return {
    units: [...unitQuery(window.game.getWorld())].filter(eid => Health.current[eid] > 0).length,
    card: sum(buffers) + sum(textures), buffers: buffers.size, textures: textures.size, nodes: document.getElementsByTagName('*').length,
  };
}

/** Runs in the page: how long every list, map and set is that ctx leads to, those in the same place of many things together. */
function measureLists() {
  const sizes = new Map(), known = new Set([window.ctx]), next = [[window.ctx, 'ctx']];
  for (let i = 0; i < next.length; i++) {
    const [thing, way] = next[i];
    const isMap = thing instanceof Map, isList = Array.isArray(thing) || thing instanceof Set || isMap;
    if (isList) sizes.set(way, (sizes.get(way) ?? 0) + (thing.size ?? thing.length));
    const inside = isList ? [...thing.values()].map(value => [value, `${way}[]`]) : Object.keys(thing).map(key => [thing[key], `${way}.${key}`]);
    for (const [value, where] of inside) {
      if (typeof value !== 'object' || value === null || known.has(value) || ArrayBuffer.isView(value) || value instanceof EventTarget || value instanceof WebGL2RenderingContext || where.length > 90) continue;
      known.add(value);
      next.push([value, where]);
    }
  }
  return [...sizes];
}
