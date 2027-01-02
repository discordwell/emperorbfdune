/**
 * How easily one finds soldiers and small vehicles on the ground, in two looks: on rock and on sand, in the colour of each house.
 *
 *   PORT=8080 node tools/sharp/find.mjs OUT [--map M29,T22] [--look rich] [--places home:-16:16,edge]
 *
 * Each unit is drawn and then left away while its shadow stays, so one knows which points are its own. clear: how far its mean colour is from that
 * of the ground close around it, divided by how much the ground there differs from patch to patch of the unit's size, plus a little. 1 would
 * be a unit that looks like one more patch of ground. Above all the ratio of the two looks counts. The pictures stay at home.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { open } from '../play/play.mjs';

const { PNG } = createRequire(import.meta.url)('pngjs');
const text = value => ({ type: 'string', default: value });
const { values, positionals: [out] } = parseArgs({ allowPositionals: true, options: { map: text('M29'), look: text('rich'), at: text('-16:16'), name: text('find') } });
if (!out) { console.error('PORT=8080 node tools/sharp/find.mjs OUT [--map M29] [--look rich] [--at=-16:16]'); process.exit(1); }
mkdirSync(out, { recursive: true });
const KINDS = ['ATInfantry', 'HKLightInf', 'ORChemical', 'ATSniper', 'HKTrooper', 'ORAATrooper', 'ATTrike', 'ORDustScout'];
const { b, p, errs } = await open({ house: 'AT', map: values.map, foes: 'HK,OR', viewport: { width: 800, height: 450 } });
await p.evaluate(({ kinds, at }) => {
  const { scene, game } = ctx, home = scene.getCameraTarget(), [dx, dz] = at.split(':').map(Number);
  game.paused = true;
  ctx.fogOfWar.setEnabled(false);
  window.placed = kinds.flatMap((kind, i) => [0, 1, 2].map(owner => ({ kind, owner, e: ctx.spawnUnit(game.getWorld(), kind, owner, home.x + dx - 12 + owner * 8 + (i % 2) * 4, home.z + dz - 7 + (i >> 1) * 4.5) }))).filter(({ e }) => e >= 0);
  // Who stands at a building would be measured with it
  const { Position, buildingQuery } = _ecsRefs, houses = [...buildingQuery(game.getWorld())];
  window.placed = window.placed.filter(({ e }) => houses.every(house => Math.hypot(Position.x[house] - Position.x[e], Position.z[house] - Position.z[e]) > 10));
  for (let i = 0; i < 3; i++) game.tick();
  scene.straighten(); scene.snapTo(home.x + dx, home.z + dz);
  // The middle of a picture of 1,920 by 1,080, so that a soldier is as large as one sees him there
  scene.camera.setViewOffset(1920, 1080, 560, 315, 800, 450);
  T.quick(false);
}, { kinds: KINDS, at: values.at });
await p.waitForTimeout(6000);
const style = '#hud, #sidebar, #pause-sign, #ui-overlay, .message-feed, #loading-screen { visibility: hidden !important }';
const frames = () => p.evaluate(() => new Promise(done => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), 300)));
const shot = async () => { await frames(); return PNG.sync.read(await p.screenshot({ style })); };
const clear = {};
for (const look of ['original', values.look]) {
  await p.evaluate(now => { for (let i = 0; i < 3 && (localStorage.getItem('ebfd_look') ?? 'rich') !== now; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true })); }, look);
  const there = await shot();
  await p.evaluate(() => { ctx.scene.stage.root.visible = false; });
  const bare = await shot();
  await p.evaluate(() => { ctx.scene.stage.root.visible = true; });
  const spots = await p.evaluate(() => window.placed.map(({ kind, owner, e }) => ({ kind, owner, at: T.at(e) })));
  const { width, height } = there, at = (picture, x, y) => { const i = (y * width + x) * 4; return [picture.data[i], picture.data[i + 1], picture.data[i + 2]]; };
  const far = (a, c) => Math.hypot((a[0] - c[0]) * 0.55, (a[1] - c[1]) * 0.77, (a[2] - c[2]) * 0.33), mean = list => [0, 1, 2].map(k => list.reduce((sum, each) => sum + each[k], 0) / list.length);
  clear[look] = spots.flatMap(({ kind, owner, at: spot }) => {
    if (!spot || spot.x < 50 || spot.y < 50 || spot.x > width - 50 || spot.y > height - 50) return [];
    const own = [], under = [], x0 = Math.round(spot.x), y0 = Math.round(spot.y), R = 20;
    for (let y = y0 - R; y <= y0 + R; y++) for (let x = x0 - R; x <= x0 + R; x++) if (far(at(there, x, y), at(bare, x, y)) > 5) { own.push(at(there, x, y)); under.push([x, y]); }
    if (own.length < 25) return [];
    // The ground around it, in patches as large as the unit
    const size = Math.max(4, Math.round(Math.sqrt(own.length))), patches = [];
    for (let y = y0 - 42; y + size <= y0 + 42; y += size) for (let x = x0 - 42; x + size <= x0 + 42; x += size) { const list = []; for (let v = 0; v < size; v++) for (let u = 0; u < size; u++) list.push(at(bare, x + u, y + v)); patches.push(mean(list)); }
    const ground = mean(patches), restless = Math.sqrt(patches.reduce((sum, each) => sum + far(each, ground) ** 2, 0) / patches.length);
    const off = far(mean(own), ground), points = own.reduce((sum, each) => sum + far(each, ground), 0) / own.length;
    return [{ kind, owner, clear: (off * 0.5 + points * 0.5) / (restless + 4), restless }];
  });
  writeFileSync(`${out}/${values.name}-${look}.png`, PNG.sync.write(there));
}
// A build for players says nothing of a shader that does not work, and its things are just not there
errs.push(...await p.evaluate(() => { const { renderer, scene } = ctx.scene, gl = renderer.getContext(), said = []; scene.traverse(({ name, material }) => { for (const each of [material].flat()) { const program = each && renderer.properties.get(each).currentProgram?.program; if (program && !gl.getProgramParameter(program, gl.LINK_STATUS)) said.push(`${name}: broken shader`); } }); return said; }));
await b.close();
const mid = list => [...list].sort((a, c) => a - c)[list.length >> 1] ?? 0, was = clear.original, is = clear[values.look];
// Each unit beside itself: the middle of a few units may be another one in each look
const before = new Map(was.map(x => [`${x.kind} ${x.owner}`, x.clear])), both = is.filter(x => before.has(`${x.kind} ${x.owner}`)).map(x => ({ ...x, was: before.get(`${x.kind} ${x.owner}`), times: x.clear / before.get(`${x.kind} ${x.owner}`) }));
const row = (label, of) => { const some = both.filter(of); console.log(`  ${label.padEnd(12)} ${mid(some.map(x => x.was)).toFixed(2)} -> ${mid(some.map(x => x.clear)).toFixed(2)}  x ${mid(some.map(x => x.times)).toFixed(2)}`); };
if (mid(was.map(x => x.restless)) < 0.5) errs.push('The ground is black or missing, so these numbers say nothing');
if (is.length < 8) errs.push(`Only ${is.length} units stand free here: take another place with --at`);
console.log(`${values.map} ${values.at}: ${is.length} units; ground restless ${mid(was.map(x => x.restless)).toFixed(1)} -> ${mid(is.map(x => x.restless)).toFixed(1)}`);
row('all', () => true);
['blue', 'second', 'third'].forEach((label, owner) => row(`side ${label}`, x => x.owner === owner));
row('soldiers', x => !/Trike|Scout/.test(x.kind)); row('vehicles', x => /Trike|Scout/.test(x.kind));
console.log('  hardest     ', [...both].sort((a, c) => a.times - c.times).slice(0, 5).map(x => `${x.kind} ${x.owner} x ${x.times.toFixed(2)} (${x.clear.toFixed(1)})`).join(', '));
if (errs.length) { console.log('ERRORS', errs); process.exitCode = 1; }
