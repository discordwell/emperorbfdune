/**
 * How long is it from a click to the first picture that shows something of it, and to the first in which the unit moves? With the rules in
 * their worker and with the rules on the page, side by side, so that both have the same machine.
 *   PORT=8080 node tools/play/click.mjs [units] [pictures a second] [clicks of each kind] [more of the address]      50 60 24
 * A real mouse clicks at any moment. Times in ms, from the time of the event to the end of the script of that picture, middle / 95 of 100.
 * The drawing is left out (the card is a program here), and the pictures come by a clock of the tool: a browser without a window knows only 60.
 * So many `units` fight a melee in the middle of the map; who is clicked at stands at home.
 */
import { launch } from './browser.mjs';
import { meleeCode } from './hold.mjs';

const [units = 50, hertz = 60, clicks = 24, more = ''] = process.argv.slice(2), melee = await meleeCode();
const WAYS = { worker: '', page: '&engine=page' }, HOME = 'ATSmWindtrap', BUILT = 'ATBarracks';

/** In the page before anything else: pictures by our own clock, and who watches them */
function ownPictures(hertz) {
  let asked = [], number = 0;
  window.requestAnimationFrame = callback => { asked.push([++number, callback]); return number; };
  window.cancelAnimationFrame = gone => { asked = asked.filter(([number]) => number !== gone); };
  const clock = new Worker(URL.createObjectURL(new Blob([`
    const every = ${1000 / hertz}, now = () => performance.timeOrigin + performance.now();
    let next = now();
    const wait = () => { while (now() < next); postMessage(next); next = Math.max(next + every, now()); setTimeout(wait, next - now() - 1.5); };
    wait();`])));
  clock.onmessage = ({ data }) => {
    const time = data - performance.timeOrigin;
    // A browser leaves out the picture for which it is too late
    if (performance.now() - time > 1000 / hertz) return;
    const now = asked;
    asked = [];
    for (const [, callback] of now) callback(time);
    window.onPicture?.(performance.now());
  };
  window.addEventListener('DOMContentLoaded', () => localStorage.setItem('ebfd_films_seen', '["intro","houseChosen:AT"]'));
}

/** In the page: the units at home, and what of a click can be seen in a picture */
async function prepare() {
  const { ctx } = window, { Position, Owner, buildingQuery } = window._ecsRefs, box = { min: { set: () => ({ multiplyScalar() {} }) }, max: { set: () => ({ multiplyScalar() {} }) } };
  ctx.scene.renderer.render = () => {};
  const yard = [...buildingQuery(ctx.game.getWorld())].find(eid => Owner.playerId[eid] === 0), x = Position.x[yard], z = Position.z[yard];
  const T = window.T = { box, yard: { x, z }, men: [] };
  T.screen = (x, z) => { const at = ctx.scene.camera.position.clone().set(x, ctx.terrain.getHeightAt(x, z), z).project(ctx.scene.camera); return { x: (at.x + 1) / 2 * innerWidth, y: (1 - at.y) / 2 * innerHeight }; };
  /** Where the card has it in the last picture */
  T.pose = eid => { const e = ctx.unitRenderer.roomOf(eid, box)?.elements; return e ? [e[12], e[14], e[0], e[2]] : [0, 0, 0, 0]; };
  /** What lies in the numbers for the card near a place */
  const near = (data, count, floats, x, z, reach) => { for (let i = 0; i < count; i++) if (Math.hypot(data[i * floats] - x, data[i * floats + 2] - z) < reach) return true; return false; };
  T.signs = {
    ring: ({ eid }) => { const { sorted, geometry } = ctx.effects.sprites; return near(sorted, geometry.instanceCount, 20, Position.x[eid], Position.z[eid], 0.3); },
    mark: ({ x, z }) => { const { data, count } = ctx.effectsManager.lively; return near(data, count, 20, x, z, 3); },
    moves: ({ eid, was }) => { const now = T.pose(eid); return Math.hypot(now[0] - was[0], now[1] - was[1]) > 0.01 || Math.hypot(now[2] - was[2], now[3] - was[3]) > 0.005; },
    button: ({ name, was }) => document.querySelector(`#sidebar .tile[data-type="${name}"]`).className !== was,
    /** The building itself, or its plan, in the place of the click */
    stands: ({ x, z, old }) => T.building(x, z, old) || [...ctx.scene.stage.troupes.values()].some(({ live }) => live.some(({ isPlan, place }) => isPlan && Math.hypot(place.elements[12] - x, place.elements[14] - z) < 1)),
  };
  /** `old`: who was there before, and may be just gone */
  T.building = (x, z, old) => [...ctx.unitRenderer.actors.values()].some(({ kind, eid, figure }) => kind === 'building' && !old.includes(eid) && figure?.visible && Math.hypot(Position.x[eid] - x, Position.z[eid] - z) < 1);
  /** Until all these signs have been seen after the next event of this sort: ms for each */
  T.watch = (event, signs, about) => {
    let began = 0;
    const seen = {};
    window.addEventListener(event, ({ timeStamp }) => { began = timeStamp; }, { capture: true, once: true });
    T.seen = new Promise((done, fail) => {
      const late = setTimeout(() => { window.onPicture = null; fail(new Error(`nothing seen of ${signs.filter(sign => !(sign in seen))}`)); }, 5000);
      window.onPicture = ended => {
        if (!began) return;
        for (const sign of signs) if (!(sign in seen) && T.signs[sign](about)) seen[sign] = ended - began;
        if (signs.every(sign => sign in seen)) { window.onPicture = null; clearTimeout(late); done(seen); }
      };
    });
  };
  T.men = [await window.spawnUnit('ATMongoose', 0, x - 22, z + 14), await window.spawnUnit('ATMongoose', 0, x - 10, z + 14)];
}

const goOnFighting = ({ ctx, ecs, game }, men, code, living) => {
  const own = { _ecsRefs: ecs }, combat = Object.getPrototypeOf(ctx.combatSystem), { isWaiting } = combat;
  new Function('window', code)(own);
  const goOn = own.melee(ctx, living), { step } = game;
  // The melee sends everybody who has nothing to do
  combat.isWaiting = function (eid) { return !men.includes(eid) && isWaiting.call(this, eid); };
  game.step = function () { goOn(); ctx.harvestSystem.solaris[0] = 50_000; step.call(this); };
};

async function measure(way) {
  const browser = await launch(), page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = [], found = {};
  page.on('pageerror', error => errors.push(String(error.stack).slice(0, 400)));
  const T = (work, about) => page.evaluate(work, about), pause = (least = 300) => page.waitForTimeout(least + Math.random() * 45);
  const note = (kind, seen) => { for (const [sign, ms] of Object.entries(seen)) (found[`${kind}: ${sign}`] ??= []).push(ms); };
  const click = async (at, button = 'left') => { await page.mouse.move(at.x, at.y); await pause(60); await page.mouse.click(at.x, at.y, { button }); return T(() => window.T.seen); };
  try {
    await page.addInitScript(ownPictures, +hertz);
    await page.goto(`http://localhost:${process.env.PORT ?? 8080}/?ui=2d&skirmish=AT,M29,HK:easy,OR:easy,AT:easy,HK:easy&seed=1${WAYS[way]}${more}`);
    await page.waitForFunction(() => window.game?.getTickCount() > 0, undefined, { timeout: 120_000 });
    await T(prepare);
    await T(([source, ...rest]) => window.inRules(new Function(`return ${source}`)(), ...rest), [String(goOnFighting), await T(() => window.T.men), melee, +units]);
    await T(() => { const { x, z } = window.T.yard; ctx.scene.swoop = null; ctx.scene.setZoom(75); ctx.scene.snapTo(x - 8, z + 8); });
    // What is still being loaded holds up pictures too
    await page.waitForFunction(() => window.game.getTickCount() > 250 && window.T.men.every(eid => window.T.pose(eid)[0]), undefined, { timeout: 60_000 });
    await pause(3000);

    for (let i = 0; i < clicks; i++) {
      // One man is chosen, then the other
      const at = await T(i => { const { men, screen, watch } = window.T, eid = men[i % 2], { Position } = window._ecsRefs; watch('pointerup', ['ring'], { eid }); return screen(Position.x[eid], Position.z[eid]); }, i);
      note('choose', await click(at));
      await pause();
      // He goes to and fro
      const to = await T(i => {
        const { men, yard, screen, watch, pose } = window.T, eid = men[i % 2], x = yard.x - (i % 4 < 2 ? 30 : 4) - i % 2 * 3, z = yard.z + 16 + i % 2 * 4;
        watch('pointerup', ['mark', 'moves'], { eid, x, z, was: pose(eid) });
        return screen(x, z);
      }, i);
      note('order', await click(to, 'right'));
      await pause();
      await T(() => window.ctx.commandManager.tell('stop'));
      await pause();
    }
    const tile = await page.locator(`#sidebar .tile[data-type="${BUILT}"]`).boundingBox(), button = { x: tile.x + tile.width / 2, y: tile.y + tile.height / 2 };
    for (let i = 0; i < clicks; i++) {
      await T(name => { window.T.watch('click', ['button'], { name, was: document.querySelector(`#sidebar .tile[data-type="${name}"]`).className }); }, BUILT);
      note('build', await click(button));
      await pause(100);
      await page.mouse.click(button.x, button.y, { button: 'right' });
      await page.waitForFunction(name => !window.ctx.productionSystem.getQueue(0, true).length && !document.querySelector(`#sidebar .tile[data-type="${name}"]`).classList.contains('busy'), BUILT);
      await pause(100);
    }
    for (let i = 0; i < clicks / 2; i++) {
      await T(name => window.inRules(({ ctx }, name) => { (ctx.finishedBuildings[0] ??= []).push(name); }, name), HOME);
      await page.waitForFunction(name => window.ctx.finishedBuildings[0]?.includes(name), HOME);
      const at = await T(name => {
        const { buildingPlacement } = window.ctx, { yard, screen, watch } = window.T;
        buildingPlacement.take(name);
        const { sites } = buildingPlacement.hand, site = sites.nearest(yard.x / 2 - 8, yard.z / 2 + 4, Infinity), { x, z } = buildingPlacement.middleOf(site);
        watch('pointerdown', ['stands'], { x, z, old: [...window.ctx.unitRenderer.actors.keys()] });
        return screen(x, z);
      }, HOME);
      note('place', await click(at));
      await pause(100);
      // It makes room for the next one
      await T(name => window.inRules(({ ctx, ecs, game }, name) => { for (const eid of ecs.buildingQuery(game.getWorld())) if (ecs.Owner.playerId[eid] === 0 && ctx.commands.buildingDef(eid)?.name === name) ctx.orders.give({ type: 'sell', eids: [eid] }, 0); }, name), HOME);
      await pause(1500);
    }
  } finally { await browser.close(); }
  if (errors.length) console.log(way, 'ERRORS', errors.slice(0, 3));
  return found;
}

const ways = Object.keys(WAYS), all = await Promise.all(ways.map(measure)), pick = (list, share) => list.toSorted((a, b) => a - b)[Math.floor(share * (list.length - 1))];
console.log(`${units} units, ${hertz} pictures a second`.padEnd(40) + ways.map(way => `rules in the ${way}`.padStart(22)).join(''));
for (const kind of Object.keys(all[0])) console.log(kind.padEnd(40) + all.map(found => (found[kind] ? `${pick(found[kind], 0.5).toFixed(1)} / ${pick(found[kind], 0.95).toFixed(1)}` : '').padStart(22)).join(''));
