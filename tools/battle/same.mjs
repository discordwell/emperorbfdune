/**
 * Is a game really its setup, its seed and its orders, and a saved game the game itself?
 *   node tools/battle/same.mjs [minutes] [battle ...]            a second process replays the orders of the first
 *   PORT=8105 node tools/battle/same.mjs --browser [minutes] [battle ...]     the browser at PORT replays them
 *   node tools/battle/same.mjs --saved [minutes] [battle ...]    saved at many moments; for each save a fresh process
 *                                                                loads it and plays ten minutes on
 * The first two compare the check number of every second (hashGame), the last one the whole state every ten seconds.
 * Battles: 0 to 7, or missions by their names; all skirmishes by default, all missions with --missions. Two people fight in 7,
 * and the browser sits at the side of the second: tools/together/twins.mjs has more of these.
 */
import { loadBattleCode, root } from './bundle.mjs';
import { fork } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const opponent = (prefix, difficulty) => ({ prefix, difficulty });
const BATTLES = [
  { map: 'M29', person: 'AT', seed: 11, players: [opponent('HK', 'hard'), opponent('OR', 'normal'), opponent('AT', 'easy')] },
  { map: 'M22', person: 'HK', seed: 12, players: [opponent('OR', 'hard')], credits: 20000 },
  { map: 'M24', person: 'OR', seed: 13, players: [opponent('AT', 'normal'), opponent('HK', 'normal'), opponent('OR', 'hard')], credits: 10000 },
  { map: 'M29', person: 'OR', seed: 14, players: [opponent('AT', 'easy')], credits: 40000 },
  { map: 'M22', person: 'AT', seed: 15, players: [opponent('HK', 'hard'), opponent('HK', 'hard')], credits: 10000 },
  { map: 'M22', seed: 16, players: [opponent('AT', 'easy'), opponent('HK', 'normal'), opponent('OR', 'hard'), opponent('AT', 'hard')], credits: 10000 },
  { map: 'M25', person: 'AT', seed: 17, players: [opponent('HK', 'hard'), opponent('OR', 'normal'), opponent('AT', 'easy'), opponent('HK', 'hard')], credits: 20000 },
  { map: 'M22', person: 'AT', subhouse: 'FR', shared: { person: 'Anna', team: 1 }, people: 2, seed: 18, credits: 10000,
    players: [{ ...opponent('HK', 'normal'), person: 'Ben', team: 1, subhouse: 'IX' }, { ...opponent('OR', 'hard'), team: 2 }, { ...opponent('AT', 'normal'), team: 2 }] },
];
/** For saves: steps between two looks at the whole state, steps that a loaded battle goes on, and steps between two saves at least */
const LOOK = 250, GO_ON = 15000, APART = Number(process.env.APART ?? 500);
const print = console.log.bind(console);
const file = fileURLToPath(import.meta.url);

if (process.argv[2] === 'part') {
  await part(...process.argv.slice(3));
  process.exit();
}

const flags = process.argv.slice(2).filter(arg => arg.startsWith('--')), args = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const how = ['browser', 'saved'].find(name => flags.includes(`--${name}`)) ?? 'replay';
const minutes = args[0] > 0 ? Number(args.shift()) : how === 'saved' ? 30 : 20;
if (how === 'saved' && minutes * 1500 <= 15000 + 250) { print('With --saved take more than ten minutes: so long each save goes on'); process.exit(1); }
const chosen = flags.includes('--missions') ? (await loadBattleCode(resolve(root, 'tools/battle/person.ts'))).missionNames() : args;
const dir = mkdtempSync(resolve(tmpdir(), 'same-'));
const read = name => JSON.parse(readFileSync(resolve(dir, name)));
let free = Math.min(3, availableParallelism());
const queue = [];
let bad = 0;
await Promise.all((chosen.length ? chosen : Object.keys(BATTLES)).map(how === 'saved' ? checkSaves : checkReplay));
rmSync(dir, { recursive: true });
process.exit(bad ? 1 : 0);

/** Runs a part of the work in a process of its own, three at once: others work on this machine too. */
async function run(...args) {
  if (free === 0) await new Promise(go => queue.push(go));
  else free--;
  await new Promise((done, fail) => fork(file, ['part', ...args.map(String)]).on('exit', code => code ? fail(new Error(`${args} ended with code ${code}`)) : done()));
  if (queue.length > 0) queue.shift()();
  else free++;
}

async function checkReplay(i) {
  const first = resolve(dir, `${i}-first.json`), second = resolve(dir, `${i}-second.json`);
  await run('record', i, minutes * 1500, first);
  if (how === 'browser') await inBrowser(first, second);
  else await run('replay', i, first, second);
  const a = read(first), b = read(second);
  const seen = new Map(b.checks), differs = a.checks.find(([step, hash]) => seen.get(step) !== hash);
  if (differs) bad++;
  const kinds = new Set(a.orders.map(o => o.order.type)).size;
  print(`battle ${i}: ${differs ? `DIFFERS from step ${differs[0]} on` : 'the same'}, ${seen.size} checks, ${a.orders.length} orders of ${kinds} kinds`);
}

async function checkSaves(i) {
  await run('play', i, minutes * 1500, dir);
  const played = read(`${i}.json`);
  await Promise.all(played.saves.map(async ({ tick, scene, bytes, ms }) => {
    await run('go-on', i, tick, dir);
    const { looks, checks } = read(`${i}-${tick}.json`);
    const differs = Object.keys(looks).map(Number).find(step => looks[step] !== played.looks[step]);
    const about = `battle ${i} saved at ${String(tick).padStart(5)}, ${Math.round(bytes / 1024)} KB, ${ms.toFixed(1)} ms (${scene.join(' ') || 'calm'})`;
    if (differs === undefined && checks) { print(`${about}: the same for ${((Math.max(...Object.keys(looks)) - tick) / 1500).toFixed(1)} minutes`); return; }
    bad++;
    if (differs === undefined) { print(`${about}: the same state, but other CHECKS`); return; }
    const from = Math.max(tick, differs - LOOK);
    await Promise.all([run('film', i, 'start', from, differs, dir), run('film', i, tick, from, differs, dir)]);
    print(`${about}: DIFFERS\n  ${read(`${i}-${tick}-film.json`).join('\n  ')}`);
  }));
}

async function part(what, i, ...rest) {
  const code = await loadBattleCode(resolve(root, 'tools/battle/person.ts'));
  const { openBattle, startBattle, step, restlessPerson, replayOf, captureBattle, captureState, packBattle, unpackBattle, hashState, differences, sceneOf } = code;
  // A mission goes by its name
  const setup = BATTLES[i] ?? i, seed = setup.seed ?? 1, personIn = ctx => {
    const people = Array.from({ length: setup.people ?? (setup.person || setup === i ? 1 : 0) }, (_, side) => restlessPerson(ctx, seed + side, side));
    return () => { for (const act of people) act(); };
  };
  const load = async (dir, tick) => {
    const savedGame = await unpackBattle(new Uint8Array(readFileSync(resolve(dir, `${i}-${tick}.save`))));
    const ctx = await startBattle(root, { ...savedGame.setup, savedGame });
    ctx.orders.play(JSON.parse(readFileSync(resolve(dir, `${i}.json`))).orders.filter(order => order.tick > tick));
    return ctx;
  };
  switch (what) {
    case 'record': {
      const [steps, out] = rest, ctx = await openBattle(root, setup), act = personIn(ctx);
      for (let n = 0; n < +steps; n++) { act(); step(ctx); }
      writeFileSync(out, JSON.stringify(replayOf(ctx)));
      return;
    }
    case 'replay': {
      const [first, out] = rest, replay = JSON.parse(readFileSync(first)), ctx = await openBattle(root, setup);
      ctx.orders.play(replay.orders);
      while (ctx.game.getTickCount() < replay.steps) step(ctx);
      writeFileSync(out, JSON.stringify({ checks: ctx.checks }));
      return;
    }
    case 'play': {
      const [steps, dir] = rest, ctx = await openBattle(root, setup), act = personIn(ctx);
      const saves = [], looks = {}, caught = new Map();
      for (let tick = 0; tick <= +steps; tick++) {
        const scene = sceneOf(ctx), isNew = scene.some(name => (caught.get(name) ?? 0) < 2);
        if (tick <= +steps - GO_ON - LOOK && tick - (saves.at(-1)?.tick ?? 0) >= APART && (isNew || tick % 7777 === 0)) {
          const before = performance.now(), saved = captureBattle(ctx, ''), ms = performance.now() - before, packed = await packBattle(saved);
          for (const name of scene) caught.set(name, (caught.get(name) ?? 0) + 1);
          saves.push({ tick, scene, bytes: packed.length, ms });
          looks[tick] = hashState(saved.state);
          writeFileSync(resolve(dir, `${i}-${tick}.save`), packed);
        }
        if (tick % LOOK === 0) looks[tick] ??= hashState(captureState(ctx));
        if (tick < +steps) { act(); step(ctx); }
      }
      writeFileSync(resolve(dir, `${i}.json`), JSON.stringify({ saves, looks, orders: ctx.orders.record, checks: ctx.checks }));
      return;
    }
    case 'go-on': {
      const [from, dir] = rest, ctx = await load(dir, +from), looks = {};
      const last = Math.ceil((+from + GO_ON) / LOOK) * LOOK;
      for (let tick = +from; ; tick++) {
        if (tick % LOOK === 0 || tick === +from) looks[tick] = hashState(captureState(ctx));
        if (tick === last) break;
        step(ctx);
      }
      const played = JSON.parse(readFileSync(resolve(dir, `${i}.json`)));
      const until = ctx.checks.length, same = ctx.checks.every(([step, hash], n) => played.checks[n][0] === step && played.checks[n][1] === hash);
      writeFileSync(resolve(dir, `${i}-${from}.json`), JSON.stringify({ looks, checks: same && until > 0 }));
      return;
    }
    case 'film': {
      // Both sides write down every step of a stretch; who comes last compares
      const [who, first, last, dir] = rest, ctx = who === 'start' ? await openBattle(root, setup) : await load(dir, who);
      const act = who === 'start' ? personIn(ctx) : () => {}, reel = (side, tick) => resolve(dir, `${i}-${side}-${first}-${tick}.reel`);
      while (ctx.game.getTickCount() < +last) {
        if (ctx.game.getTickCount() >= +first) writeFileSync(reel(who, ctx.game.getTickCount()), await packBattle(captureBattle(ctx, '')));
        act();
        step(ctx);
      }
      writeFileSync(reel(who, last), await packBattle(captureBattle(ctx, '')));
      if (who === 'start') return;
      while (!existsSync(reel('start', last))) await new Promise(done => setTimeout(done, 200));
      await new Promise(done => setTimeout(done, 500));
      const state = async (side, tick) => (await unpackBattle(new Uint8Array(readFileSync(reel(side, tick))))).state;
      let found = ['another hash, but the same when it is played again'];
      for (let tick = +first; tick <= +last; tick++) {
        const list = differences(await state('start', tick), await state(who, tick), 5);
        if (list.length > 0) { found = [`step ${tick}, without saving | loaded`, ...list]; break; }
      }
      writeFileSync(resolve(dir, `${i}-${who}-film.json`), JSON.stringify(found));
    }
  }
}

async function inBrowser(first, out) {
  const { chromium } = await import('@playwright/test');
  const replay = JSON.parse(readFileSync(first)), { house, seed, battle } = replay.setup;
  const { skirmishAddress, skirmishOf } = await loadBattleCode(resolve(root, 'tools/battle/person.ts'));
  const address = battle ? `mission=${encodeURIComponent(battle.script)}&seed=${seed}` : skirmishAddress(skirmishOf(replay.setup), house.person === undefined ? 0 : 1).slice('/?'.length);
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage();
    // The clock of the game stands still until the orders are there
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.goto(`http://localhost:${process.env.PORT ?? 8080}/?ui=2d&${address}`);
    await page.waitForFunction(() => window.game?.running, undefined, { timeout: 300_000, polling: 500 });
    const checks = await page.evaluate(async ({ orders, steps }) => {
      const { ctx, game } = window;
      if (game.getTickCount() > 0) throw new Error('the game has already begun');
      ctx.orders.play(orders);
      while (game.getTickCount() < steps) {
        // Sometimes several steps for one picture, as after a slow one
        const together = 1 + game.getTickCount() % 3;
        for (let i = 0; i < together && game.getTickCount() < steps; i++) game.step();
        window._eventBus.emit('game:tick', { tick: game.getTickCount(), steps: together });
        if (game.getTickCount() % 50 < 3) await new Promise(done => setTimeout(done));
      }
      return ctx.checks;
    }, replay);
    writeFileSync(out, JSON.stringify({ checks }));
  } finally {
    await browser.close();
  }
}
