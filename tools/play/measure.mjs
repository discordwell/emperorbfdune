/**
 * What a large melee costs on this machine with its own graphics card: for each number of units the rules, the script and the card, and how evenly the pictures come.
 *   npm start, and in another window:   node tools/play/measure.mjs [200,500,1000,2000,5000] [--port 8080] [--size 1600x900] [--dpr 2] [--seconds 8] [--engine worker|page|old] [--map M29] [--software]
 * A browser without a window fights tools/battle/melee.ts in the middle of the picture, five sides, no shroud. Each row, in milliseconds, middle / 95 of 100:
 * `step` of the rules (25 a second), `script` of the page for a picture, `card` from the last word to it until it is done, `picture` from one to the next.
 * With the rules in their worker, as it is played, the page's work after a step is in `script`. `picture` is then taken without waiting for the card in between.
 * --engine page or old: the rules on the page, in Rust or in TypeScript; `after it` is the page's work after a step.
 * --look original, sharp or rich; rich is what a new player has.
 * --software: without a card, only to see that it runs.
 */
import { createRequire } from 'node:module';
import { hold, meleeCode } from './hold.mjs';
const { chromium } = createRequire(import.meta.url)('@playwright/test');

const args = process.argv.slice(2), given = (name, usual) => { const at = args.indexOf(`--${name}`); return at < 0 ? usual : args.splice(at, 2)[1]; };
const isSoftware = args.includes('--software') && !!args.splice(args.indexOf('--software'), 1);
const port = given('port', process.env.PORT ?? 8080), [width, height] = given('size', '1600x900').split('x').map(Number), dpr = +given('dpr', 2), seconds = +given('seconds', 8), engine = given('engine', 'worker'), map = given('map', 'M29'), look = given('look', 'rich');
const counts = (args[0] ?? '200,500,1000,2000,5000').split(',').map(Number);

const browser = await chromium.launch(isSoftware
  ? { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] }
  : { channel: 'chromium', args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] });
try {
  const say = (...cells) => console.log(cells.map((cell, i) => String(cell).padStart(i ? 15 : 6)).join(''));
  for (const living of counts) {
    const address = `http://localhost:${port}`, query = `skirmish=AT,${map},HK:hard,OR:hard,AT:hard,HK:hard&seed=1&engine=${engine}`;
    const { page, errors, close } = engine === 'worker' ? await play(address, query) : await hold(browser, { address, query, width, height, dpr });
    const got = engine === 'worker' ? await measurePlay(page, living) : await page.evaluate(run, { living, seconds });
    if (living === counts[0]) {
      console.log(`${got.card}, ${width} by ${height}, ${dpr} points each way, engine ${engine}`);
      say('units', 'in sight', 'step', 'after it', 'script', 'card', 'picture', 'calls', 'triangles');
    }
    const ms = list => { const sorted = list.toSorted((a, b) => a - b), at = q => (sorted[Math.floor(q * (sorted.length - 1))] ?? 0).toFixed(1); return `${at(0.5)} / ${at(0.95)}`; };
    say(Math.round(got.living), got.shown, ms(got.step), got.after.length ? ms(got.after) : '', ms(got.script), ms(got.card_ms), ms(got.between), got.calls, `${Math.round(got.triangles / 1000)}k`);
    if (errors.length) console.log('ERRORS', errors.slice(0, 3));
    await close();
  }
} finally { await browser.close(); }

/** The game as it is played, with the rules in their worker. */
async function play(address, query) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr }), page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(String(error.stack).slice(0, 600)));
  await page.addInitScript(() => {
    const draw = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => draw(time => { const began = performance.now(); callback(time); window.onPicture?.(time, began, performance.now()); });
  });
  await page.addInitScript(look => localStorage.setItem('ebfd_look', look), look);
  await page.goto(`${address}/?${query}`);
  await page.waitForFunction(() => window.game?.getTickCount() > 0 && !document.getElementById('loading-screen')?.checkVisibility(), undefined, { timeout: 180_000 });
  return { page, errors, close: () => context.close() };
}

async function measurePlay(page, living) {
  await page.evaluate(([code, living]) => window.inRules(({ ctx, ecs, game }, code, living) => {
    const own = { _ecsRefs: ecs };
    new Function('window', code)(own);
    const goOn = own.melee(ctx, living), { step } = game, watch = globalThis.watch = { step: [], living: 0 };
    game.step = function () { watch.living = goOn(); const began = performance.now(); step.call(this); watch.step.push(performance.now() - began); };
  }, code, living), [await meleeCode(), living]);
  await page.evaluate(() => window.ctx.fogOfWar.setEnabled(false));
  // Until all fight and everybody has his model
  const from = await page.evaluate(() => window.game.getTickCount());
  await page.waitForFunction(from => window.game.getTickCount() > from + 200, from, { timeout: 120_000 });
  const got = await page.evaluate(watchPlay, seconds), { step, living: there } = await page.evaluate(() => window.inRules(() => globalThis.watch));
  return { ...got, step: step.slice(-25 * seconds), living: there, after: [] };
}

/** Runs in the page: the view on the densest place, then half of the time as it is played, and half with a wait for the card behind each picture. */
async function watchPlay(seconds) {
  const { ctx, game } = window, { Health, Position, unitQuery } = window._ecsRefs, gl = ctx.scene.renderer.getContext(), told = { calls: 0, triangles: 0 };
  const units = [...unitQuery(game.getWorld())].filter(eid => Health.current[eid] > 0), near = at => units.filter(eid => Math.hypot(Position.x[eid] - Position.x[at], Position.z[eid] - Position.z[at]) < 32).length;
  const thick = units.filter((_, i) => i % Math.ceil(units.length / 200) === 0).map(eid => [near(eid), eid]).sort((a, b) => b[0] - a[0])[0][1];
  ctx.scene.swoop = null;
  ctx.scene.straighten();
  ctx.scene.snapTo(Position.x[thick], Position.z[thick]);
  for (const [name, count, many] of [['drawElements', 1], ['drawArrays', 2], ['drawElementsInstanced', 1, 4], ['drawArraysInstanced', 2, 3], ['drawRangeElements', 3]]) {
    const draw = gl[name];
    gl[name] = function (...of) { told.calls++; told.triangles += (of[0] === gl.TRIANGLES ? of[count] / 3 : of[0] === gl.TRIANGLE_STRIP ? of[count] - 2 : 0) * (many ? of[many] : 1); return draw.apply(this, of); };
  }
  await new Promise(done => setTimeout(done, 1500));
  const got = { script: [], card_ms: [], between: [], shown: 0, calls: 0, triangles: 0 }, point = new Uint8Array(4), info = gl.getExtension('WEBGL_debug_renderer_info');
  got.card = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  const start = performance.now(), half = seconds * 500;
  let last = 0;
  told.calls = told.triangles = 0;
  await new Promise(done => {
    window.onPicture = (time, began, ended) => {
      if (!told.calls) return; // some other callback than the game's
      got.calls = Math.max(got.calls, told.calls); got.triangles = Math.max(got.triangles, told.triangles);
      told.calls = told.triangles = 0;
      if (began - start < half) { if (last) got.between.push(time - last); last = time; got.script.push(ended - began); return; }
      const wait = performance.now();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, point);
      got.card_ms.push(performance.now() - wait);
      if (began - start > 2 * half) { window.onPicture = null; done(); }
    };
  });
  const at = ctx.scene.cameraTarget.clone();
  for (const eid of unitQuery(game.getWorld())) if (Health.current[eid] > 0) { at.set(Position.x[eid], Position.y[eid], Position.z[eid]).project(ctx.scene.camera); if (Math.abs(at.x) < 1 && Math.abs(at.y) < 1) got.shown++; }
  return got;
}

/** Runs in the page: first the melee without pictures until all fight, then for some seconds as the game does it. */
async function run({ living, seconds }) {
  const { ctx, game, hand } = window, { Health, Position, unitQuery } = window._ecsRefs, { renderer } = ctx.scene, gl = renderer.getContext();
  ctx.fogOfWar.setEnabled(false);
  const goOn = window.melee(ctx, living);
  await hand.steps(1, goOn);
  await hand.models();
  await hand.steps(150, goOn);
  await hand.models();
  const units = [...unitQuery(game.getWorld())].filter(eid => Health.current[eid] > 0), near = at => units.filter(eid => Math.hypot(Position.x[eid] - Position.x[at], Position.z[eid] - Position.z[at]) < 32).length;
  const thick = units.filter((_, i) => i % Math.ceil(units.length / 200) === 0).map(eid => [near(eid), eid]).sort((a, b) => b[0] - a[0])[0][1];
  ctx.scene.swoop = null;
  ctx.scene.straighten();
  ctx.scene.snapTo(Position.x[thick], Position.z[thick]);

  const got = { step: [], after: [], script: [], card_ms: [], between: [], living: 0, shown: 0, calls: 0, triangles: 0 }, point = new Uint8Array(4), STEP = 40;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  got.card = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  let last = 0, due = 0, pictures = 0, steps = 0;
  const told = { calls: 0, triangles: 0 }, corners = (count, mode) => mode === gl.TRIANGLES ? count / 3 : mode === gl.TRIANGLE_STRIP ? count - 2 : 0;
  for (const [name, count, many] of [['drawElements', 1], ['drawArrays', 2], ['drawElementsInstanced', 1, 4], ['drawArraysInstanced', 2, 3], ['drawRangeElements', 3]]) {
    const draw = gl[name];
    gl[name] = function (...of) { told.calls++; told.triangles += corners(of[count], of[0]) * (many ? of[many] : 1); return draw.apply(this, of); };
  }
  await new Promise(done => {
    const picture = now => {
      if (last) got.between.push(now - last);
      due += last ? Math.min(now - last, 200) : 0;
      last = now;
      for (let n = 0; due >= STEP && n < 2; n++, due -= STEP) {
        got.living += goOn(); steps++;
        const t = performance.now();
        const onlooker = game.onlooker; let spent = 0;
        game.onlooker = world => { const t = performance.now(); onlooker(world); spent = performance.now() - t; };
        game.step();
        game.onlooker = onlooker;
        const all = performance.now() - t, t2 = performance.now();
        window._eventBus.emit('game:tick', { tick: game.getTickCount(), steps: 1 });
        got.step.push(all - spent); got.after.push(spent + performance.now() - t2);
      }
      due = Math.min(due, STEP);
      told.calls = told.triangles = 0;
      const began = performance.now();
      for (const part of game.renderSystems) part.render(due / STEP, 1 / 60, 1 / 60, 0);
      const ended = performance.now();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, point); // waits until the card is through
      got.script.push(ended - began); got.card_ms.push(performance.now() - ended);
      got.calls = Math.max(got.calls, told.calls); got.triangles = Math.max(got.triangles, told.triangles);
      pictures++;
      if (steps < seconds * 25) requestAnimationFrame(picture); else done();
    };
    requestAnimationFrame(picture);
  });
  got.living /= steps;
  const at = ctx.scene.cameraTarget.clone();
  for (const eid of unitQuery(game.getWorld())) if (Health.current[eid] > 0) { at.set(Position.x[eid], Position.y[eid], Position.z[eid]).project(ctx.scene.camera); if (Math.abs(at.x) < 1 && Math.abs(at.y) < 1) got.shown++; }
  return got;
}
