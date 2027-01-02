/**
 * Is it still the same picture? Holds the same battle at the same step in two versions of the game and compares them point by point.
 *   OLD=http://localhost:8121 NEW=http://localhost:8120 node tools/play/alike.mjs [scene,scene] [usual,near,far] [--bare] [--out FOLDER] [--query draw=old] [--look original]
 * Scenes: base, fight, crowd (the same with 900), chosen, cloaked, dying, rising, falling, and the same with `night-` before it. --bare leaves out smoke, tracers and stains, which
 * fall by chance. `--query`: what stands behind the address of OLD. `--look sharp`: both pages in this look; `--look original,rich`: OLD in the one and NEW in the other. Chance and the clock are the same in both pages.
 * It prints the mean difference (of 255), how many of 1,000 points differ by more than 8 and by more than 40, and with --out writes
 * for each scene one picture: old, new, and the difference made eight times brighter.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { hold, launch } from './hold.mjs';
const { PNG } = createRequire(import.meta.url)('pngjs');

const args = process.argv.slice(2), given = name => { const at = args.indexOf(`--${name}`); return at < 0 ? null : args.splice(at, 2)[1]; };
const isBare = args.includes('--bare') && !!args.splice(args.indexOf('--bare'), 1), out = given('out'), query = given('query'), looks = (given('look') ?? 'original').split(',');
const KINDS = ['base', 'fight', 'crowd', 'chosen', 'cloaked', 'dying', 'rising', 'falling'];
const scenes = (args[0] && args[0] !== 'all' ? args[0].split(',') : [...KINDS, ...KINDS.map(kind => `night-${kind}`)]), views = (args[1] ?? 'usual').split(',');
const OLD = process.env.OLD ?? 'http://localhost:8121', NEW = process.env.NEW ?? 'http://localhost:8120';
const DAY = 'M29', NIGHT = 'M1';
if (out) mkdirSync(out, { recursive: true });

const browser = await launch();
try {
  for (const night of [false, true]) {
    const wanted = scenes.filter(scene => scene.startsWith('night-') === night).map(scene => scene.replace('night-', ''));
    for (const scene of wanted) {
      const shots = await Promise.all([[OLD, query, looks[0]], [NEW, null, looks.at(-1)]].map(async ([address, more, inLook]) => {
        const { page, errors, close } = await hold(browser, { address, query: `skirmish=AT,${night ? NIGHT : DAY},HK,OR&seed=3&engine=page${more ? `&${more}` : ''}`, width: 1280, height: 720, look: inLook });
        await page.evaluate(play, scene);
        const pictures = [];
        for (const view of views) {
          await page.evaluate(() => window.hand.finer());
          const text = await page.evaluate(look, { view, isBare });
          pictures.push({ view, text, picture: PNG.sync.read(await page.screenshot()) });
        }
        if (errors.length) console.log(`ERRORS ${address}`, errors.slice(0, 4));
        await close();
        return pictures;
      }));
      shots[0].forEach(({ view, text, picture: a }, i) => {
        const { picture: b, text: other } = shots[1][i], name = `${night ? 'night-' : ''}${scene}-${view}`;
        const { mean, more8, more40, difference } = compare(a, b);
        console.log(`${name.padEnd(24)} mean ${mean.toFixed(3)}, over 8: ${more8.toFixed(1)}, over 40: ${more40.toFixed(1)} of 1000   ${text}${text === other ? '' : ` / ${other}`}`);
        if (out) writeFileSync(`${out}/${name}.png`, PNG.sync.write(beside([a, b, difference])));
      });
    }
  }
} finally { await browser.close(); }

function compare(a, b) {
  const difference = new PNG({ width: a.width, height: a.height }), points = a.width * a.height;
  let sum = 0, more8 = 0, more40 = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let most = 0;
    for (let k = 0; k < 3; k++) { const d = Math.abs(a.data[i + k] - b.data[i + k]); sum += d; most = Math.max(most, d); difference.data[i + k] = Math.min(255, d * 8); }
    difference.data[i + 3] = 255;
    if (most > 8) more8++;
    if (most > 40) more40++;
  }
  return { mean: sum / points / 3, more8: more8 / points * 1000, more40: more40 / points * 1000, difference };
}

function beside(pictures) {
  const { width, height } = pictures[0], sheet = new PNG({ width: width * pictures.length, height });
  pictures.forEach((picture, i) => PNG.bitblt(picture, sheet, 0, 0, width, height, width * i, 0));
  return sheet;
}

/** Runs in the page: brings the battle to the moment of the scene. */
async function play(scene) {
  const { ctx, hand, game } = window, { Health, Owner, Position, Rotation, buildingQuery, unitQuery } = window._ecsRefs, world = game.getWorld();
  document.head.insertAdjacentHTML('beforeend', '<style>#ui-overlay, .screen { display: none !important }</style>');
  hand.clock(50_000);
  hand.seed(5, true);
  hand.isWatched = true;
  const own = [...buildingQuery(world)].filter(eid => Owner.playerId[eid] === 0), yard = own.find(eid => ctx.commands.isYard(eid)) ?? own[0];
  const home = { x: Position.x[yard], z: Position.z[yard] };
  let middle = { x: home.x + 6, z: home.z };
  // All shapes of the base and all that explodes, so that nothing comes a step later in one of the pages
  const { unitRenderer, effectsManager, artMap } = ctx;
  for (const eid of own) for (const shape of ['h0', 'h1', 'h2', 'h3']) await unitRenderer.model(artMap.get(unitRenderer.nameOf(eid))?.xaf ?? '', shape);
  for (const name of ctx.gameRules.units.keys()) effectsManager.weapons.meet(name);
  for (const { xaf } of [...artMap.values()].filter(({ xaf }) => xaf && /expl|debris|splat|fire|smoke|crater|lightning|hit|flash|shock|blast/i.test(xaf))) ctx.effects.play(xaf, 0, 0, 0);
  await hand.models();
  ctx.effects.clear();
  const spawn = (names, owner, x, z, across = 6) => names.map((name, i) => ctx.spawnUnit(world, name, owner, x + (i % across) * 3.2, z + Math.floor(i / across) * 3.2));
  const free = { x: ctx.terrain.getMapWidth(), z: ctx.terrain.getMapHeight() };
  // What is loaded now came at another moment in the other page: smoke and blasts begin anew
  const fresh = async () => { await hand.models(); ctx.effects.clear(); };
  // In a large battle only what lies in the picture smokes and blows up, so the view goes there in time
  const goThere = at => { ctx.scene.swoop = null; ctx.scene.straighten(); ctx.scene.snapTo(at.x, at.z); hand.picture(0.5); };
  const densest = () => {
    const units = [...unitQuery(world)].filter(eid => Health.current[eid] > 0 && Position.x[eid] >= 0), near = at => units.filter(eid => Math.hypot(Position.x[eid] - Position.x[at], Position.z[eid] - Position.z[at]) < 32).length;
    const thick = units.map(eid => [near(eid), eid]).sort((a, b) => b[0] - a[0])[0][1];
    return { x: Position.x[thick], z: Position.z[thick] };
  };
  const everybody = (prefix, more = []) => [...[...ctx.gameRules.units.keys()].filter(name => name.startsWith(prefix) && !/wreck|husk/i.test(name)), ...more];
  if (scene === 'base') {
    spawn(everybody('AT'), 0, home.x + 10, home.z + 10);
    await hand.steps(1); await hand.models(); await hand.steps(5); await fresh(); await hand.steps(80);
  } else if (scene === 'fight' || scene === 'crowd') {
    ctx.fogOfWar.setEnabled(false);
    const goOn = window.melee(ctx, scene === 'fight' ? 240 : 900);
    await hand.steps(1, goOn); await hand.models(); await hand.steps(110, goOn); middle = densest(); goThere(middle); await fresh(); await hand.steps(60, goOn); await fresh(); await hand.steps(60, goOn); await hand.models();
  } else if (scene === 'chosen') {
    const eids = spawn(everybody('AT'), 0, home.x + 8, home.z + 8);
    await hand.steps(1); await hand.models(); await hand.steps(5); await fresh(); await hand.steps(80);
    eids.forEach((eid, i) => { Health.current[eid] = Health.max[eid] * (1 - (i % 7) / 8); });
    ctx.selectionManager.select(eids.slice(0, 20));
    middle = { x: home.x + 14, z: home.z + 12 };
    await hand.steps(6);
  } else if (scene === 'cloaked') {
    const eids = spawn(everybody('AT'), 0, home.x + 8, home.z + 8);
    await hand.steps(1); await hand.models(); await hand.steps(5); await fresh(); await hand.steps(80);
    const { hidden } = ctx.combatSystem.fighters;
    await hand.steps(20, () => { for (const eid of eids) hidden[eid] = 1; });
    middle = { x: home.x + 14, z: home.z + 12 };
  } else if (scene === 'dying') {
    const eids = spawn([...everybody('AT'), ...everybody('HK'), ...everybody('OR')], 0, home.x + 6, home.z + 6, 10);
    await hand.steps(1); await hand.models(); await hand.steps(30);
    middle = { x: home.x + 18, z: home.z + 16 };
    goThere(middle);
    await fresh();
    const kinds = ['normal', 'burn', 'dissolve', 'electrify', 'explode', 'crush'], isMan = eid => ctx.gameRules.units.get(ctx.unitRenderer.nameOf(eid)).infantry;
    const kill = list => list.forEach((eid, i) => { Health.current[eid] = 0; window._eventBus.emit('unit:died', { entityId: eid, killerEntity: -1, deathType: kinds[i % kinds.length] }); });
    const men = eids.filter(isMan), machines = eids.filter(eid => !isMan(eid));
    kill(men.slice(0, 8)); await hand.steps(25); kill(men.slice(8)); await hand.steps(8);
    kill(machines.filter((_, i) => i % 2)); await hand.steps(6);
  } else if (scene === 'rising') {
    const names = ['ATBarracks', 'ATFactory', 'ATRefinery', 'ATSmWindtrap', 'ATRocketTurret'].filter(name => ctx.gameRules.buildings.has(name));
    const eids = names.map((name, i) => ctx.spawnBuilding(world, name, 0, Math.floor(home.x / 2) * 2 + 14 + (i % 3) * 14, Math.floor(home.z / 2) * 2 + 14 + Math.floor(i / 3) * 14));
    eids.forEach((eid, i) => ctx.rising.set(eid, game.getTickCount() + 60 + i * 20));
    await hand.steps(1); await hand.models(); await hand.steps(40); await hand.models(); await hand.steps(4);
    middle = { x: home.x + 24, z: home.z + 18 };
  } else if (scene === 'falling') {
    await hand.steps(20);
    // Each of its shapes once, so that the next time it is there at once
    for (const part of [0.5, 0.2, 1]) { for (const eid of own) Health.current[eid] = Health.max[eid] * part; await hand.steps(1); await hand.models(); }
    await fresh();
    for (const eid of own) Health.current[eid] = Health.max[eid] * 0.5;
    await hand.steps(30);
    for (const eid of own.slice(0, 2)) { Health.current[eid] = 0; window._eventBus.emit('unit:died', { entityId: eid, killerEntity: -1 }); }
    await hand.steps(14);
  }
  goThere(middle);
  window.middle = middle;
}

/** Runs in the page: one picture of it. */
async function look({ view, isBare }) {
  const { ctx, hand } = window, { scene } = ctx, WATCHED = 6;
  scene.straighten();
  if (view !== 'usual') scene.setZoom(view === 'near' ? 30 : 1e6);
  scene.snapTo(window.middle.x, window.middle.z);
  // What this view needs for the first time
  hand.picture(0.4);
  await hand.models();
  // Some steps with a picture each, as in a game: what the drawing does little by little would not be there else
  hand.isWatched = true;
  await hand.steps(WATCHED);
  hand.isWatched = false;
  scene.snapTo(window.middle.x, window.middle.z);
  scene.shakeStrength = 0;
  // Also the coarser shapes of this view, which are made behind the battle
  hand.picture(0.4);
  await hand.models();
  // The first puts the camera where it will be, the second is the one that counts. What has been loaded since the last step comes with the next one else
  scene.stage.touch?.();
  hand.picture(0.4);
  if (isBare) scene.scene.traverse(thing => { if (thing === ctx.effects.sprites.mesh || /marks|ribbons/.test(thing.name)) { thing.visible = false; thing.layers.disableAll(); } });
  hand.picture(0.4);
  await new Promise(done => setTimeout(done, 50));
  return `${ctx.unitRenderer.actors.size} there, ${ctx.effects.particles.count} clouds, chance ${Math.random().toFixed(4)}`;
}
