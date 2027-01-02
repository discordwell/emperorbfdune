/**
 * Opens a battle in a browser without a window and holds it still from its first step on: every step, every picture, the clock and
 * all chance of the page are in the hands of the tool, so that two pages can show the same moment. For card.mjs and alike.mjs.
 */
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
const { chromium } = createRequire(import.meta.url)('@playwright/test');

const here = dirname(fileURLToPath(import.meta.url));
export const launch = () => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });

/** tools/battle/melee.ts for the page: it works on the numbers of the game that runs there, and not on some of its own. */
export async function meleeCode() {
  // All that the page offers (offerDebugging in src/index.ts)
  const refs = ['buildingQuery', 'unitQuery', 'Health', 'Owner', 'Position', 'Rotation', 'UnitType', 'BuildingType', 'Harvester', 'MoveTarget', 'AttackTarget', 'hasComponent'];
  const { outputFiles: [{ text }] } = await esbuild.build({
    stdin: { contents: `import { melee } from './melee'; window.melee = melee;`, resolveDir: resolve(here, '../battle'), loader: 'ts' },
    bundle: true, write: false, format: 'iife', logLevel: 'error',
    plugins: [{
      name: 'of-the-page',
      setup(build) {
        build.onResolve({ filter: /core\/ECS$/ }, () => ({ path: 'ecs', namespace: 'page' }));
        build.onResolve({ filter: /^\.\/(battle|crowd)$|SimulationHash$/ }, args => ({ path: args.path, namespace: 'page' }));
        build.onLoad({ filter: /.*/, namespace: 'page' }, ({ path }) => ({ contents: path === 'ecs' ? refs.map(name => `export const ${name} = window._ecsRefs.${name};`).join('\n') : 'export const createBattle = 0, step = 0, watchSystems = 0, hashGame = 0;' }));
      },
    }],
  });
  return text;
}

/** `address`: where the game is served, e.g. http://localhost:8120 ; `query`: the battle and what else stands behind the question mark; `look`: original, sharp or rich. */
export async function hold(browser, { address, query, width = 1600, height = 900, dpr = 1, before, look }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(300_000);
  page.on('pageerror', error => errors.push(String(error.stack).slice(0, 600)));
  page.on('console', message => { if (message.type() === 'error' && !/404/.test(message.text())) errors.push(message.text().slice(0, 600)); });
  await page.addInitScript(inTheHand);
  if (before) await page.addInitScript(before);
  if (look) await page.addInitScript(look => localStorage.setItem('ebfd_look', look), look);
  await page.goto(`${address}/?${query}`);
  await page.waitForFunction(() => window.held && !document.getElementById('loading-screen')?.checkVisibility(), undefined, { timeout: 180_000 });
  await page.evaluate(await meleeCode());
  // Sounds go by the real clock, and take from the same chance
  await page.evaluate(() => {
    window.ctx.audioManager.playEvent = () => {};
    // Its loop has ended, so that it need not think it stands still
    window.game.paused = false;
    return window.hand.models();
  });
  return { page, errors, close: () => context.close() };
}

/** Runs in the page before anything else. */
function inTheHand() {
  const draw = window.requestAnimationFrame.bind(window), realNow = performance.now.bind(performance);
  // As soon as the battle is there it stands still, before its first step
  window.requestAnimationFrame = callback => draw(time => {
    if (window.game && !window.held) { window.held = true; window.game.paused = true; window.game.running = false; }
    callback(time);
  });
  let seed = 1, start = 0, clock = null;
  const again = n => { if (start) seed = start * 7919 + n; };
  const dice = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const realRandom = Math.random;
  window.hand = {
    now: realNow,
    /**
     * From here on chance is the same each time, in each step and picture anew: what asks it once more often in one of them changes nothing in the next.
     * `isStrict`: the names that three.js throws dice for when it makes a thing do not count, for two versions that make other things. That takes time.
     */
    seed(number, isStrict = false) {
      start = seed = number;
      const isName = () => /^at new |instance_members_initializer/.test(new Error().stack.split('\n')[4]?.trim() ?? '');
      Math.random = isStrict ? () => isName() ? realRandom() : dice() : dice;
    },
    unseed() { start = 0; Math.random = realRandom; },
    /** The page's clock stands at this, or runs again. */
    clock(ms) { clock = ms; performance.now = ms === null ? realNow : () => clock; },
    /** So many steps without a picture. `before` is called before each. */
    async steps(count, before) {
      for (let i = 0; i < count; i++) {
        again(window.game.getTickCount());
        before?.();
        window.game.step();
        window._eventBus.emit('game:tick', { tick: window.game.getTickCount(), steps: 1 });
        await window.hand.rest();
        if (window.hand.isWatched) window.hand.glance();
        if (i % 10 === 9) await new Promise(done => setTimeout(done));
      }
    },
    /** All that is done for a picture but the drawing. Some things are left where the last picture had them. With `isWatched` there is one after each step. */
    isWatched: false,
    glance() {
      const { renderer } = window.ctx.scene, { render } = renderer;
      // What fills a picture in memory once, as the form of the ground and its colours for the dust, is drawn: it would be empty for good. It is no scene
      renderer.render = (what, camera) => { if (!what.isScene) render.call(renderer, what, camera); };
      this.picture(0.9);
      renderer.render = render;
    },
    /** What waits only for its turn has it, as it would before the next picture: blasts whose model is there already. */
    async rest() { for (let i = 0; i < 60; i++) await null; },
    picture(alpha) { again(-1 - window.game.getTickCount()); for (const part of window.game.renderSystems) part.render(alpha, 1 / 60, 1 / 60, 0); },
    /** Until the better looks have all that is made for them beside the game: the finer forms of the models, and the grain and form of the ground. Each picture takes a piece of it. */
    async finer() {
      const { stage, scene } = window.ctx.scene, { known, isFormed, lookRelief, better } = scene.getObjectByName('ground').material.uniforms;
      if (!known || !better.value) return;
      const isReady = () => known.value === 1 && (!lookRelief.value || isFormed.value === 1) && [...stage.troupes.values()].every(troupe => troupe.isFine);
      const was = clock;
      for (let i = 0; i < 2000 && !isReady(); i++) {
        if (was !== null) clock += 40;
        this.glance();
        await new Promise(done => setTimeout(done, 10));
      }
      clock = was;
      if (!isReady()) console.error('The better look was not ready');
    },
    /** Until everybody has his model and nothing is loaded any more. */
    async models() {
      const { ctx, later } = window, pause = ms => new Promise(done => setTimeout(done, ms));
      for (let i = 0; i < 600; i++) {
        // Four at once are loaded in the background: when four more have had their turn, none of the earlier ones waits
        await Promise.all([1, 2, 3, 4].map(() => new Promise(done => later(() => pause(30).then(done)))));
        await pause(50);
        let missing = 0;
        for (const actor of ctx.unitRenderer.actors.values()) if (actor.xaf && !actor.figure) missing++;
        if (missing === 0) break;
      }
      // Pictures of smoke are asked for when the first cloud of a kind is drawn. Some are in no file, and for those nobody waits
      const coming = () => [...ctx.effects.sprites.known.values()].filter(picture => !picture).length;
      for (let quiet = 0, last = coming(); quiet < 8;) { await pause(100); const now = coming(); quiet = now === 0 ? 8 : now === last ? quiet + 1 : 0; last = now; }
    },
  };
}
