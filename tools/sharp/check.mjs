/**
 * Old beside new: the same moment of a battle in the original look and in the sharp one, and in numbers how much they differ.
 *
 *   PORT=8080 node tools/sharp/check.mjs OUT [--map M29] [--kinds ATMinotaurus,HKAssault] [--near] [--dpr 1] [--at home,spice,80:120] [--size 1600x900] [--wait 4] [--look rich]
 *
 * --size: a dense screen (--dpr 2) costs four times as much, so take a smaller window. --wait: seconds until the pictures are taken; a
 * browser that has to make the larger skins itself needs about 20 the first time.
 * --at: places to look at, one after the other: home (beside the yard, where the kinds stand), home:-20:8 (so far from the yard), or the spot of the map with the most
 * sand, rock, spice, cliff, edge (sand beside rock), dunes, or a place in world units.
 * OUT/NAME-original.png, NAME-sharp.png and NAME-pair.png; NAME is that of the map, and of the place if it is not home. Contrast is how much brightness changes from point to point; 1 is as in
 * the original, and more than 1.15 from the usual distance is harsh. The pictures show the game's own things, so they stay at home.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { open } from '../play/play.mjs';

const { PNG } = createRequire(import.meta.url)('pngjs');
const ALL = 'ATMinotaurus,ATMongoose,ATTrike,ATInfantry,ATSniper,ATKindjal,HKAssault,HKBuzzsaw,HKFlame,HKLightInf,HKTrooper,HKFlamer,ORLaserTank,ORKobra,ORDustScout,ORChemical,ORAATrooper,ORMortar,Harvester,MCV';
const { values, positionals: [out] } = parseArgs({ allowPositionals: true, options: { map: { type: 'string', default: 'M29' }, kinds: { type: 'string', default: ALL }, near: { type: 'boolean', default: false }, dpr: { type: 'string', default: '1' }, at: { type: 'string', default: 'home' }, size: { type: 'string', default: '1600x900' }, wait: { type: 'string', default: '4' }, look: { type: 'string', default: 'rich' }, name: { type: 'string' }, house: { type: 'string', default: 'AT' } } });
if (!out) { console.error('PORT=8080 node tools/sharp/check.mjs OUT [--map M29] [--kinds A,B] [--near] [--dpr 1] [--at home,spice]'); process.exit(1); }
mkdirSync(out, { recursive: true });

const [across, down] = values.size.split('x').map(Number);
const { b, p, errs } = await open({ house: values.house, map: values.map, foes: 'HK', viewport: { width: across, height: down }, dpr: Number(values.dpr) });
const missing = await p.evaluate(async ({ kinds, near }) => {
  const { scene, game, unitRenderer } = ctx, names = ctx.typeRegistry.unitTypeNames, home = scene.getCameraTarget();
  game.paused = true;
  const absent = [];
  // In rows before the yard, each turned a little further, so that one sees them from all sides
  kinds.forEach((kind, i) => {
    const type = names.indexOf(kind);
    if (type < 0) { absent.push(kind); return; }
    for (let k = 0; k < 2; k++) {
      const x = home.x - 34 + (i % 7) * 8 + k * 3.6, z = home.z + 12 + Math.floor(i / 7) * 8, e = ctx.spawnUnit(game.getWorld(), kind, i % 3, x, z);
      if (e >= 0) _ecsRefs.Rotation.y[e] = i * 0.9 + k * 2.2;
    }
  });
  for (let i = 0; i < 3; i++) game.tick();
  ctx.terrain.flushSpiceVisuals();
  scene.straighten();
  if (near) scene.setZoom(30);
  window.goTo = place => {
    if (place.startsWith('home')) { const [, dx = -10, dz = 22] = place.split(':').map(Number); scene.snapTo(home.x + dx, home.z + dz); return; }
    ctx.fogOfWar.setEnabled(false);
    const [x, z] = place.split(':').map(Number);
    if (z >= 0) { scene.snapTo(x, z); return; }
    // The kinds of ground as the rules number them
    const is = { sand: [0], rock: [1], spice: [2, 3], cliff: [5], dunes: [4] }, { terrain } = ctx, width = terrain.getMapWidth(), height = terrain.getMapHeight(), reach = 7;
    const count = (kinds, x, z) => { let sum = 0; for (let dz = -reach; dz <= reach; dz++) for (let dx = -reach; dx <= reach; dx++) sum += kinds.includes(terrain.getTerrainType(x + dx, z + dz)); return sum; };
    let best = { score: -1 };
    for (let z = 14; z < height - 14; z += 2) for (let x = 14; x < width - 14; x += 2) {
      const score = place === 'edge' ? Math.min(count(is.sand, x, z), count(is.rock, x, z)) : count(is[place], x, z);
      if (score > best.score) best = { score, x, z };
    }
    scene.snapTo(best.x * 2 + 1, best.z * 2 + 1);
  };
  T.quick(false);
  return absent;
}, { kinds: values.kinds.split(','), near: values.near });
if (missing.length) console.log('there is no', missing.join(', '));
await p.waitForTimeout(Number(values.wait) * 1000);

const light = ({ data }, i) => 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2];
function numbers(picture) {
  const { width, height } = picture;
  let steps = 0, sum = 0;
  for (let y = 1; y < height; y++) for (let x = 1; x < width; x++) { const i = y * width + x, here = light(picture, i); sum += here; steps += Math.abs(here - light(picture, i - 1)) + Math.abs(here - light(picture, i - width)); }
  return { contrast: steps, brightness: sum };
}

for (const place of values.at.split(',')) {
  await p.evaluate(to => goTo(to), place);
  const name = (values.name ?? values.map) + (values.near ? '-near' : '') + (place === 'home' ? '' : `-${place.replace(':', '_')}`), pictures = {};
  for (const look of ['original', values.look]) {
    await p.evaluate(now => new Promise(done => {
      for (let i = 0; i < 3 && (localStorage.getItem('ebfd_look') ?? 'rich') !== now; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true }));
      setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), 400);
    }), look);
    // What the better looks have to make of the ground comes in pieces, one before each picture
    await p.waitForFunction(look => { const { known, isFormed } = ctx.scene.scene.getObjectByName('ground').material.uniforms; return look === 'original' || !known || known.value === 1 && (look !== 'rich' || isFormed.value === 1); }, look, { timeout: 90_000 }).catch(() => errs.push(`${name}: the ground was not ready`));
    const path = `${out}/${name}-${look}.png`;
    await p.screenshot({ path, style: '#hud, #sidebar, #pause-sign, #ui-overlay, .message-feed, #loading-screen { visibility: hidden !important }' });
    pictures[look] = PNG.sync.read(readFileSync(path));
  }
  const original = pictures.original, sharp = pictures[values.look], { width, height } = original, was = numbers(original), is = numbers(sharp);
  if (Math.min(was.brightness, is.brightness) / width / height < 2) errs.push(`${name} is black: nothing was drawn`);
  console.log(`${name}: contrast ${(is.contrast / was.contrast).toFixed(3)}, brightness ${(is.brightness / was.brightness).toFixed(3)} of the original's`);
  const pair = new PNG({ width: width * 2 + 8, height });
  PNG.bitblt(original, pair, 0, 0, width, height, 0, 0);
  PNG.bitblt(sharp, pair, 0, 0, width, height, width + 8, 0);
  writeFileSync(`${out}/${name}-pair.png`, PNG.sync.write(pair));
}
// A build for players says nothing of a shader that does not work, and its things are just not there
const broken = await p.evaluate(() => {
  // All of them, also those that paint no thing of the scene: shadows, the view from above, the form of the ground
  const { renderer } = ctx.scene, gl = renderer.getContext();
  return renderer.info.programs.filter(({ program }) => !gl.getProgramParameter(program, gl.LINK_STATUS))
    .map(({ name, program }) => `${name}: ${gl.getProgramInfoLog(program)} ${gl.getAttachedShaders(program).map(each => gl.getShaderInfoLog(each)).join(' ')}`);
});
errs.push(...broken);
if (await p.evaluate(() => ctx.scene.renderer.getContext().isContextLost())) errs.push('The browser has lost the graphics card, so these pictures say nothing');
await b.close();
if (errs.length) { console.log('ERRORS', errs); process.exitCode = 1; }
