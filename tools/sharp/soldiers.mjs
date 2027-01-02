/**
 * Each soldier from eight sides, standing, walking, firing, lying and falling, old beside new.
 *
 *   PORT=8080 node tools/sharp/soldiers.mjs OUT [--kinds ATInfantry,HKFlamer] [--moves "Stationary@0,Move@0.3"] [--sides 8] [--far] [--dpr 2]
 *
 * OUT/KIND.png: on the left the original look, on the right the sharp one. Behind each movement stands how much of it is over.
 * The number is how many points of the picture he covers in the sharp look against the original's: 1 is the same outline.
 * The pictures show the game's own things, so they stay at home.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { open } from '../play/play.mjs';

const { PNG } = createRequire(import.meta.url)('pngjs');
const KINDS = 'ATInfantry,ATSniper,ATKindjal,HKLightInf,HKTrooper,HKFlamer,ORChemical,ORAATrooper,ORMortar';
const MOVES = 'Stationary@0,Move@0.3,Fire 0@0.3,Lay Down Fire|CrouchFire@0.3,Shot 1@0.5,Shot 1@1';
const { values, positionals: [out] } = parseArgs({ allowPositionals: true, options: { kinds: { type: 'string', default: KINDS }, moves: { type: 'string', default: MOVES }, sides: { type: 'string', default: '8' }, far: { type: 'boolean', default: false }, dpr: { type: 'string', default: '2' }, map: { type: 'string', default: 'M29' } } });
if (!out) { console.error('PORT=8080 node tools/sharp/soldiers.mjs OUT [--kinds A,B]'); process.exit(1); }
mkdirSync(out, { recursive: true });

const { b, p, errs } = await open({ house: 'AT', map: values.map, foes: 'HK', viewport: { width: 960, height: 640 }, dpr: Number(values.dpr) });
await p.evaluate(() => { ctx.game.paused = true; });

const wear = look => p.evaluate(now => { for (let i = 0; i < 3 && (localStorage.getItem('ebfd_look') ?? 'rich') !== now; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true })); }, look);

/** Puts the figures in rows before the camera, and says which part of the picture they fill. */
const line = (kind, options) => p.evaluate(async ({ kind, moves, sides, far }) => {
  const { scene, game, unitRenderer, terrain, typeRegistry } = ctx, { stage } = scene;
  const home = window.standsAt ??= scene.getCameraTarget();
  if (!typeRegistry.unitTypeNames.includes(kind)) return null;
  const e = ctx.spawnUnit(game.getWorld(), kind, 0, home.x - 30, home.z + 30);
  game.tick();
  for (let i = 0; i < 200 && !unitRenderer.isShown(e); i++) await new Promise(done => setTimeout(done, 50));
  const { model, house, constructor: Figure } = unitRenderer.actors.get(e).figure;
  scene.setRotation(0);
  scene.setZoom(far ? 62 : 34);
  const [wide, deep] = [2.5, 2.9], x0 = home.x - 10, z0 = home.z + 20;
  // The game keeps the middle of what its controls leave free; here it is the middle of the whole picture
  scene.snapTo(x0, z0);
  const middle = T.ground(x0, z0), beside = T.ground(x0 + 1, z0), before = T.ground(x0, z0 + 1);
  scene.snapTo(x0 + (middle.x - innerWidth / 2) / (beside.x - middle.x), z0 + (middle.y - innerHeight / 2) / (before.y - middle.y) - 1);
  // Nobody else stands in the picture
  for (const { figures } of stage.troupes.values()) figures.length = 0;
  const figures = [];
  moves.forEach((move, row) => {
    const [names, share] = move.split('@'), clip = model.clip(...names.split('|')) ?? model.clip('Stationary');
    for (let side = 0; side < sides; side++) {
      const figure = new Figure(model), x = x0 + (side - (sides - 1) / 2) * wide, z = z0 + (row - (moves.length - 1) / 2) * deep;
      figure.frame = figure.nextFrame = Math.round(clip.start + (clip.end - clip.start) * Number(share));
      figure.house.copy(house);
      figure.aboveShroud = true;
      figure.place.makeRotationY(side / sides * 2 * Math.PI).setPosition(x, terrain.getHeightAt(x, z), z);
      stage.add(figure);
      figures.push(figure);
    }
  });
  window.standing = figures;
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => T.ground(x0 + x * sides / 2 * wide, z0 + z * (moves.length / 2 * deep + (z < 0 ? 4 : 0))));
  const xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y), x = Math.max(0, Math.min(...xs)), y = Math.max(0, Math.min(...ys));
  return { x, y, width: Math.min(innerWidth, Math.max(...xs)) - x, height: Math.min(innerHeight, Math.max(...ys)) - y };
}, { kind, ...options });
const shine = glow => p.evaluate(glow => { for (const figure of standing) figure.glow.set(glow, 0, glow); }, glow);
const clear = () => p.evaluate(() => { for (const figure of standing) ctx.scene.stage.remove(figure); });

/** Straight from the canvas: a picture of the page takes half a minute without a graphics card. Nothing is drawn in between. */
const light = async clip => PNG.sync.read(Buffer.from(await p.evaluate(({ x, y, width, height }) => new Promise(done => { T.quick(false); requestAnimationFrame(() => requestAnimationFrame(() => {
  const { domElement: from } = ctx.scene.renderer, by = from.width / innerWidth, to = document.createElement('canvas');
  to.width = Math.round(width * by);
  to.height = Math.round(height * by);
  to.getContext('2d').drawImage(from, -Math.round(x * by), -Math.round(y * by));
  T.quick(true);
  done(to.toDataURL('image/png').split(',')[1]);
})); }), clip), 'base64'));
for (const kind of values.kinds.split(',')) {
  const clip = await line(kind, { moves: values.moves.split(','), sides: Number(values.sides), far: values.far });
  if (!clip) { console.log('there is no', kind); continue; }
  await p.waitForTimeout(600);
  const pictures = [], covers = [];
  for (const look of ['original', 'sharp']) {
    await wear(look);
    pictures.push(await light(clip));
    // In glaring light they stand out from any ground
    await shine(9);
    const { data } = await light(clip);
    await shine(0);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 250 && data[i + 2] > 250) count++;
    covers.push(count);
  }
  const [old, now] = pictures, pair = new PNG({ width: old.width * 2 + 8, height: old.height });
  PNG.bitblt(old, pair, 0, 0, old.width, old.height, 0, 0);
  PNG.bitblt(now, pair, 0, 0, old.width, old.height, old.width + 8, 0);
  writeFileSync(`${out}/${kind}.png`, PNG.sync.write(pair));
  console.log(kind, 'covers', (covers[1] / covers[0]).toFixed(3), `(${covers[0]} points)`);
  await clear();
}
await b.close();
if (errs.length) { console.log('ERRORS', errs); process.exitCode = 1; }
