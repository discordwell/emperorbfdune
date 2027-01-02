/**
 * The same moment of a moving battle in two looks: sixty units of two sides that fight, an army of thirty that marches over sand, and a base
 * that works while half of it burns.
 *
 *   PORT=8080 node tools/sharp/fight.mjs OUT [--map M29,T22] [--scenes fight,march,base] [--look rich] [--against original] [--seconds 7] [--near]
 *     [--size 1920x1080] [--dpr 1] [--at 120:80] [--fine 2] [--browser firefox|webkit] [--seen]
 *
 * Maps with sand: M29, T6 and M43 by day, T22 and T8 by night; M50 is Draconis, A1 Caladan. Each look plays the battle from its beginning, for
 * dust and smoke begin only when they are drawn; the rules and the chance of the effects are the same in both. --at: the place of the map,
 * else the widest plain of sand, for the base of rock. --seen: how much of each unit's own contrast is left under dust and smoke.
 * Firefox draws only on a display: xvfb-run -a env PORT=8080 node tools/sharp/fight.mjs ... --browser firefox
 * OUT/MAP-SCENE-LOOK.png, and MAP-SCENE-pair.png with both. In numbers: what steps and pictures of all effects cost in script, in
 * ms, how many flat pictures there are, and how many times over they cover the screen. The pictures show the game's own things, so they stay at home.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { enter, open } from '../play/play.mjs';

const require = createRequire(import.meta.url), { PNG } = require('pngjs'), browsers = require('@playwright/test');
const text = value => ({ type: 'string', default: value }), flag = { type: 'boolean', default: false };
const { values, positionals: [out] } = parseArgs({ allowPositionals: true, options: {
  map: text('M29'), scenes: text('fight,march'), look: text('rich'), against: text('original'), seconds: text('7'), near: flag, size: text('1920x1080'), dpr: text('1'), at: { type: 'string' }, fine: text('2'), browser: text('chromium'), seen: flag, name: text(''),
} });
if (!out) { console.error('PORT=8080 node tools/sharp/fight.mjs OUT [--map M29,T22] [--scenes fight,march] [--size 1920x1080]'); process.exit(1); }
mkdirSync(out, { recursive: true });

const [width, height] = values.size.split('x').map(Number), setup = { viewport: { width, height }, dpr: Number(values.dpr), house: 'AT', foes: 'HK' };
const HIDDEN = '#hud, #sidebar, #pause-sign, #ui-overlay, .message-feed, #loading-screen { visibility: hidden !important }';
const errs = [];
/** Points to each side of the middle of a unit */
const REACH = 13;
let browser = null;

/** A battle from its beginning in this look, up to the moment of the picture. */
async function play(map, scene, look) {
  if (!browser && values.browser === 'chromium') { const first = await open({ ...setup, map }); browser = first.b; await first.p.context().close(); }
  browser ??= await browsers[values.browser].launch({ headless: !process.env.DISPLAY });
  const { p, errs: wrong } = await enter(browser, { ...setup, map });
  await p.evaluate(async ({ scene, look, seconds, near, at, fine }) => {
    const { scene: view, game, typeRegistry, terrain, unitRenderer, effects, effectsManager, commands } = ctx, { Position, Health } = _ecsRefs;
    game.paused = true;
    for (let i = 0; i < 3 && (localStorage.getItem('ebfd_look') ?? 'rich') !== look; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true }));
    // The same chance for the effects of both looks
    let state = 7;
    Math.random = () => { state = state + 0x6d2b79f5 | 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    while (game.getTickCount() < 200) game.tick();
    ctx.fogOfWar.setEnabled(false);
    view.quality.set('best');
    effects.sprites.mesh.material.uniforms.fine.value = fine;
    view.straighten();
    if (near) view.setZoom(34);

    // The widest plain, as far from all edges and heights as it goes
    const across = terrain.getMapWidth(), down = terrain.getMapHeight(), reach = 13, ROCK = 1;
    const isFloor = (x, z) => scene === 'base' ? terrain.getTerrainType(x, z) === ROCK : terrain.isSand(x, z);
    let best = { score: -1e9, x: across >> 1, z: down >> 1 };
    for (let z = reach + 5; z < down - reach - 5; z += 3) for (let x = reach + 5; x < across - reach - 5; x += 3) {
      let score = 0;
      const level = terrain.getHeightAt(x * 2, z * 2);
      for (let dz = -reach; dz <= reach; dz += 2) for (let dx = -reach; dx <= reach; dx += 2) score += Number(isFloor(x + dx, z + dz)) - Math.abs(terrain.getHeightAt((x + dx) * 2, (z + dz) * 2) - level) * 0.3;
      score -= Math.hypot(x - across / 2, z - down / 2) * 0.05;
      if (score > best.score) best = { score, x, z };
    }
    const [cx, cz] = at ? at.split(':').map(Number) : [best.x * 2, best.z * 2];
    const army = [];
    const line = (kinds, owner, x0, z0, dx, dz, inRow, count) => Array.from({ length: count }, (_, i) => {
      const e = ctx.spawnUnit(game.getWorld(), kinds[i % kinds.length], owner, x0 + (i % inRow) * dx, z0 + Math.floor(i / inRow) * dz);
      if (e >= 0) army.push(e);
      return e;
    }).filter(e => e >= 0);
    const go = (eids, x, z, type) => commands.execute({ type, eids, x, z });
    if (scene === 'fight') {
      const ours = line(['ATMongoose', 'ATMinotaurus', 'ATTrike', 'ATInfantry', 'ATMongoose', 'ATKindjal'], 0, cx - 14, cz + 7, 3.1, 3.1, 10, 30);
      const theirs = line(['HKAssault', 'HKBuzzsaw', 'HKMissile', 'HKTrooper', 'HKAssault', 'HKFlame'], 1, cx - 14, cz - 13, 3.1, -3.1, 10, 30);
      go(ours, cx, cz - 14, 'attackMove');
      go(theirs, cx, cz + 10, 'attackMove');
    } else if (scene === 'base') {
      const kinds = [['ATRefinery', 1], ['HKFactory', 0.25], ['ATFactory', 0.3], ['HKBarracks', 1], ['HKRefinery', 0.45], ['ATConYard', 0.2], ['HKHanger', 1], ['ATBarracks', 0.3], ['HKSmWindtrap', 1], ['ATOutpost', 0.3], ['ATSmWindtrap', 0.2], ['HKFactory', 1]];
      kinds.forEach(([kind, health], i) => {
        const e = ctx.spawnBuilding(game.getWorld(), kind, kind.startsWith('HK') ? 1 : 0, cx - 27 + (i % 4) * 16, cz - 20 + Math.floor(i / 4) * 17);
        if (e < 0) return;
        Health.current[e] = Health.max[e] * health;
        army.push(e);
      });
    } else {
      // Two columns of machines and men beside them, across the picture
      const machines = line(['ATMongoose', 'ATMinotaurus', 'ATMongoose', 'ATTrike', 'ATSonicTank', 'ATAPC'], 0, cx - 34, cz - 5, 4.2, 5, 6, 20), men = line(['ATInfantry', 'ATInfantry', 'ATKindjal', 'ATSniper'], 0, cx - 26, cz + 14, 2.2, 2.2, 5, 10);
      go(machines, cx + 60, cz - 2, 'move');
      go(men, cx + 60, cz + 15, 'move');
    }

    // What the effects cost in script
    const spent = window.spent = { steps: [], pictures: [] };
    const timed = (owner, name, list) => { const run = owner[name].bind(owner); let sum = 0; owner[name] = (...given) => { const began = performance.now(), back = run(...given); sum += performance.now() - began; return back; }; return () => { list.push(sum); sum = 0; }; };
    const steps = { a: [], b: [] }, pictures = [], ends = [timed(effects, 'tick', steps.a), timed(effectsManager, 'tick', steps.b), timed(effects, 'frame', pictures)];

    const middle = { x: cx, z: cz }, { known, isFormed, lookRelief, better } = view.scene.getObjectByName('ground').material.uniforms;
    const draw = alpha => { view.snapTo(middle.x, middle.z); view.render(alpha, 0.04, 0.04, 0); };
    // Until all models are there
    // and the ground has all that the look makes of it, a piece before each picture
    const isGround = () => !better.value || known.value === 1 && (!lookRelief.value || isFormed.value === 1);
    for (let i = 0; i < 400 && (i < 3 || !isGround() || army.some(e => Health.current[e] > 0 && !unitRenderer.isShown(e))); i++) { unitRenderer.update(game.getWorld()); draw(1); await new Promise(done => setTimeout(done, 60)); }
    const total = Math.round(seconds * 25);
    for (let i = 0; i < total; i++) {
      game.tick();
      if (scene === 'march') {
        const alive = army.filter(e => Health.current[e] > 0);
        middle.x = alive.reduce((sum, e) => sum + Position.x[e], 0) / alive.length - 5;
        middle.z = alive.reduce((sum, e) => sum + Position.z[e], 0) / alive.length;
      }
      draw(0.5);
      for (const end of ends) end();
      // Pictures and models come between the steps
      if (i % 4 === 0) await new Promise(done => setTimeout(done, i < 30 ? 25 : 0));
    }
    // On average in the second half, without the slowest tenth: this clock counts in tenths of a ms, and other programs interrupt
    const late = list => { const last = list.slice(list.length >> 1).sort((a, b) => a - b), most = last.slice(0, Math.ceil(last.length * 0.9)); return most.reduce((sum, each) => sum + each, 0) / most.length; };
    spent.step = late(steps.a.map((each, i) => each + steps.b[i]));
    spent.picture = late(pictures);
    window.army = army;
    // From here nothing moves, and the loop of the game only draws
    T.quick(false);
  }, { scene, look, seconds: Number(values.seconds), near: values.near, at: values.at, fine: Number(values.fine) });
  errs.push(...wrong);
  return p;
}

const shoot = async (p, path) => {
  await p.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await p.screenshot({ path, style: HIDDEN, timeout: 120000 });
  const picture = PNG.sync.read(readFileSync(path));
  let light = 0;
  for (let i = 0; i < picture.data.length; i += 404) light += picture.data[i] + picture.data[i + 1];
  if (light === 0) errs.push(`${path} is black: nothing was drawn`);
  return picture;
};

/** How many flat pictures there are, and how many times over they cover the screen. */
const count = p => p.evaluate(() => {
  const { sprites } = ctx.effects, { camera } = ctx.scene, d = sprites.data, at = camera.position.clone(), tall = innerHeight / 2 / Math.tan(camera.fov * Math.PI / 360);
  const { puffs } = ctx.effectsManager, covers = (d, from, size) => (2 * size * tall / at.distanceTo(camera.position.clone().set(d[from], d[from + 1], d[from + 2]))) ** 2 / innerWidth / innerHeight;
  let over = 0, clouds = 0, cloudsOver = 0;
  for (let i = 0; i < sprites.count; i++) over += covers(d, i * 20, d[i * 20 + 3]);
  // Clouds of the rich look, which the card moves: half-way between their first and their last size
  puffs?.ends.forEach((end, i) => { const { data } = puffs, from = i * 20; if (end > puffs.now.value) { clouds++; cloudsOver += covers(data, from, (data[from + 8] + data[from + 9] * 2) / 3); } });
  return { sprites: sprites.count, over: +over.toFixed(2), clouds, cloudsOver: +cloudsOver.toFixed(2), particles: ctx.effects.particles.count, lights: sprites.mesh.material.uniforms.lightCount.value, step_ms: +spent.step.toFixed(2), picture_ms: +spent.picture.toFixed(2) };
});

/** What dust and smoke leave of each unit: its contrast with them, as a share of that without. */
async function seen(p, whole, path) {
  const spots = await p.evaluate(() => {
    ctx.scene.scene.traverse(({ name, material }) => { if (name === 'air') material.visible = false; });
    return army.filter(e => _ecsRefs.Health.current[e] > 0).map(e => ({ name: T.name(e), ...ctx.picker.toScreen(e) }));
  });
  const clear = await shoot(p, path), { width, height } = whole, ratio = width / Number(values.size.split('x')[0]);
  const contrast = ({ data }, x, y) => {
    let count = 0, sum = 0, square = 0;
    for (let py = y - REACH; py <= y + REACH; py++) for (let px = x - REACH; px <= x + REACH; px++) {
      if (px < 0 || py < 0 || px >= width || py >= height) return null;
      const at = (py * width + px) * 4, light = data[at] * 0.3 + data[at + 1] * 0.59 + data[at + 2] * 0.11;
      count++; sum += light; square += light * light;
    }
    return Math.sqrt(square / count - (sum / count) ** 2);
  };
  const left = spots.flatMap(({ name, x, y }) => {
    const spot = [Math.round(x * ratio), Math.round(y * ratio)], under = contrast(whole, ...spot), without = contrast(clear, ...spot);
    return under && without ? [{ name, contrast: under / without }] : [];
  }).sort((a, b) => a.contrast - b.contrast);
  return { units: left.length, least: left.slice(0, 4).map(({ name, contrast }) => `${name} ${contrast.toFixed(2)}`), middle: +left[left.length >> 1]?.contrast.toFixed(2) };
}

for (const map of values.map.split(',')) for (const scene of values.scenes.split(',')) {
  const name = `${values.name || map}${values.near ? '-near' : ''}-${scene}`, pictures = [];
  for (const look of values.against ? [values.against, values.look] : [values.look]) {
    const p = await play(map, scene, look), path = `${out}/${name}-${look}.png`, picture = await shoot(p, path);
    pictures.push(picture);
    console.log(`${name} ${look}`, JSON.stringify(await count(p)));
    if (values.seen) console.log(`${name} ${look} is left of`, JSON.stringify(await seen(p, picture, `${out}/${name}-${look}-clear.png`)));
    // A build for players says nothing of a shader that does not work, and its things are just not there
    errs.push(...await p.evaluate(() => {
      const { renderer, scene } = ctx.scene, gl = renderer.getContext(), said = gl.isContextLost() ? ['The browser has lost the graphics card, so these pictures say nothing'] : [];
      scene.traverse(({ name, material }) => {
        const program = material && renderer.properties.get(material).currentProgram?.program;
        if (program && !gl.getProgramParameter(program, gl.LINK_STATUS)) said.push(`${name}: ${gl.getProgramInfoLog(program)} ${gl.getAttachedShaders(program).map(each => gl.getShaderInfoLog(each)).join(' ')}`);
      });
      return said;
    }));
    await p.context().close();
  }
  if (pictures.length < 2) continue;
  const [a, b] = pictures, pair = new PNG({ width: a.width * 2 + 8, height: a.height });
  PNG.bitblt(a, pair, 0, 0, a.width, a.height, 0, 0);
  PNG.bitblt(b, pair, 0, 0, b.width, b.height, a.width + 8, 0);
  writeFileSync(`${out}/${name}-pair.png`, PNG.sync.write(pair));
}
await browser.close();
if (errs.length) { console.log('ERRORS', errs); process.exitCode = 1; }
