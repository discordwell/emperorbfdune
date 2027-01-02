/**
 * Do the pictures come evenly, and does a unit go evenly from picture to picture, however long a step of the rules takes?
 *   PORT=8080 node tools/play/rhythm.mjs [ms] [address] [orders]      ms: what each step takes at least; engine=page in the address: the rules on the page
 * orders: every so many ms somebody else gets an order, for which a step comes before its time
 * A tank drives straight on while the page notes each picture, with the drawing left out: the card is a program here.
 */
import { kind, launch } from './browser.mjs';

const [slow = '30', address = 'skirmish=AT,M29,HK:easy&seed=7', orders = '0'] = process.argv.slice(2);
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
page.on('pageerror', error => console.log(String(error)));
await page.goto(`http://localhost:${process.env.PORT ?? 8080}/?ui=2d&slow=${slow}&${address}`);
await page.waitForFunction(() => window.game?.getTickCount() > 0, undefined, { timeout: 120_000 });
const isOld = address.includes('engine=page');
await page.evaluate(({ isOld, slow }) => {
  const { ctx } = window;
  ctx.scene.renderer.render = () => {};
  if (!isOld) return;
  const { update } = ctx.combatSystem;
  ctx.combatSystem.update = function (...args) { const began = performance.now(); update.apply(this, args); while (performance.now() - began < slow); };
}, { isOld, slow: +slow });
// A tank on the longest straight way near the middle of the map
const spawn = ({ ctx, game, ecs }) => {
  const T = 2, w = ctx.terrain.getMapWidth(), h = ctx.terrain.getMapHeight();
  let best = { length: 0 };
  for (let tz = 20; tz < h - 20; tz++) for (let tx = 10, from = 10; tx < w - 10; tx++) {
    if (ctx.movement.isBlocked(tx * T, tz * T) || ctx.movement.isBlocked(tx * T, tz * T + 4) || ctx.movement.isBlocked(tx * T, tz * T - 4)) from = tx + 1;
    else if (tx - from > best.length) best = { length: tx - from, from, tz };
  }
  const eid = ctx.spawnUnit(game.getWorld(), 'ATMongoose', 0, best.from * T + 4, best.tz * T);
  ctx.movement.orderMove([eid], (best.from + best.length) * T - 4, best.tz * T);
  return eid;
};
const eid = isOld ? await page.evaluate(`(${spawn})({ ctx, game, ecs: null })`) : await page.evaluate(source => window.inRules(new Function(`return ${source}`)()), String(spawn));
// What is still being loaded holds up pictures too
await page.waitForFunction(() => window.later && window.game.getTickCount() > 250, undefined, { timeout: 60_000 });
await page.waitForTimeout(4000);
const seen = await page.evaluate(({ eid, orders }) => new Promise(done => {
  const { ctx } = window, seen = [], box = { min: { set: () => ({ multiplyScalar() {} }) }, max: { set: () => ({ multiplyScalar() {} }) } };
  const { unitQuery, Owner, Position } = window._ecsRefs, other = unitQuery(ctx.game.getWorld()).find(one => one !== eid && Owner.playerId[one] === 0);
  let turn = 0;
  if (orders) setInterval(() => ctx.orders.give({ type: 'move', eids: [other], x: Position.x[other] + (turn++ % 2 ? 9 : -9), z: Position.z[other] }), orders);
  const look = now => {
    // Taken before the picture of this moment is made: where the one before has put it
    const place = ctx.unitRenderer.roomOf(eid, box);
    if (place) seen.push({ now, x: place.elements[12], z: place.elements[14] });
    if (seen.length < 400) requestAnimationFrame(look); else done(seen);
  };
  requestAnimationFrame(look);
}), { eid, orders: +orders });
await browser.close();
const gaps = seen.slice(1).map(({ now }, i) => now - seen[i].now), sorted = gaps.toSorted((a, b) => a - b);
const pick = (list, share) => list[Math.floor(share * (list.length - 1))];
// The place is that of the picture before
const speeds = seen.slice(2).map(({ x, z }, i) => Math.hypot(x - seen[i + 1].x, z - seen[i + 1].z) / (seen[i + 1].now - seen[i].now)).filter(speed => speed >= 0).toSorted((a, b) => a - b);
const usual = pick(speeds, 0.5), off = speeds.map(speed => Math.abs(speed / usual - 1)).toSorted((a, b) => a - b);
console.log(`${kind}, ${isOld ? 'rules on the page' : 'rules in the worker'}, steps of ${slow} ms${+orders ? `, an order every ${orders} ms` : ''}: ${seen.length} pictures`);
console.log(`  between two pictures ${pick(sorted, 0.5).toFixed(1)} ms, 99 of 100 ${pick(sorted, 0.99).toFixed(1)}, longest ${sorted.at(-1).toFixed(1)}`);
console.log(`  the unit goes ${(usual * 1000).toFixed(2)} a second; off by ${(pick(off, 0.5) * 100).toFixed(1)} %, 95 of 100 ${(pick(off, 0.95) * 100).toFixed(1)} %, most ${(off.at(-1) * 100).toFixed(1)} %`);
