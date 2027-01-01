/**
 * How often does one click place a building? A hundred places of the pointer around the yard, a refinery, a factory and a windtrap,
 * with a real mouse: PORT=8080 MAPS=M1,M18,M25 node tools/play/placing.mjs
 */
import { open, enter, shot } from './play.mjs';

const maps = (process.env.MAPS ?? 'M1,M18,M25').split(',');
let { b, p } = await open({ map: maps[0] });
for (const map of maps) {
  if (map !== maps[0]) ({ p } = await enter(b, { map }));
  const T = (f, a) => p.evaluate(f, a);
  const points = await T(() => {
    ctx.game.paused = true;
    ctx.fogOfWar.setEnabled(false);
    const r = _ecsRefs, yard = [...r.buildingQuery(ctx.game.getWorld())].find(e => r.Owner.playerId[e] === 0 && /ConYard/.test(T.name(e)));
    const x = r.Position.x[yard], z = r.Position.z[yard];
    ctx.scene.setZoom(110);
    ctx.scene.snapTo(x + 8, z);
    window.placed = 0;
    // Nothing is put down: every place is tried with the same base
    const give = ctx.orders.give.bind(ctx.orders);
    ctx.orders.give = (order, player) => { if (order.type === 'place') placed++; else give(order, player); };
    window.inHand = name => {
      const h = ctx.buildingPlacement;
      h.layAside();
      ctx.finishedBuildings[0] = [name];
      h.take(name);
    };
    // Rings of twenty, 7 to 23 tiles from the yard
    return Array.from({ length: 100 }, (_, i) => {
      const turn = i % 20 * Math.PI / 10 + Math.floor(i / 20) * 0.1, far = (7 + Math.floor(i / 20) * 4) * 2;
      return { x: x + Math.cos(turn) * far, z: z + Math.sin(turn) * far };
    });
  });
  await p.waitForTimeout(300);
  for (const kind of ['Refinery', 'Factory', 'SmWindtrap']) {
    let clicks = 0, silent = 0;
    for (const at of points) {
      const q = await T(({ at, kind }) => {
        inHand(`AT${kind}`);
        const q = T.ground(at.x, at.z);
        return q.x > 5 && q.x < innerWidth - 205 && q.y > 36 && q.y < innerHeight - 5 && document.elementFromPoint(q.x, q.y)?.id === 'game-canvas' ? q : null;
      }, { at, kind });
      if (!q) continue;
      clicks++;
      // All at once: a quick hand clicks before there is a picture of the building there
      await Promise.all([p.mouse.move(q.x, q.y), p.mouse.down(), p.mouse.up()]);
      // That click counts with the next one, or the pointer says why it does not
      await T(() => new Promise(done => { let n = 3; const wait = () => n-- > 0 ? requestAnimationFrame(wait) : done(); wait(); }));
      silent += await T(() => { const hand = ctx.buildingPlacement.describe(); return hand && !hand.problem && !/again/.test(hand.note) ? 1 : 0; });
    }
    console.log(`${map} ${kind}: ${await T(() => { const n = placed; window.placed = 0; return n; })} of ${clicks} clicks place it, ${silent} do nothing and do not say why`);
  }
  await T(() => {
    const h = ctx.buildingPlacement;
    // The same way of the pointer four times over, each time as if for the first time. What other programs take meanwhile is not ours: the quickest counts
    window.moves = Array.from({ length: 150 }, () => Infinity);
    const real = h.hangOver.bind(h);
    h.hangOver = at => { const t = performance.now(); real(at); if (window.step >= 0) now[step] += performance.now() - t; };
    inHand('ATRefinery');
  });
  for (let round = 0; round < 4; round++) {
    await T(() => { ctx.buildingPlacement.hand?.sites?.shut.clear(); window.now = Array.from({ length: 150 }, () => 0); });
    for (let i = 0; i < 150; i++) {
      await T(i => { window.step = i; }, i);
      await p.mouse.move(250 + i * 4.3, 200 + 150 * Math.sin(i / 9));
    }
    await T(() => { window.step = -1; if (window.moves) moves = moves.map((ms, i) => Math.min(ms, now[i])); });
  }
  const times = await T(() => window.moves?.filter(ms => ms < Infinity).sort((a, b) => a - b));
  if (times) console.log(`${map}: one move of the pointer takes ${times[times.length >> 1].toFixed(2)} ms, 19 of 20 less than ${times[Math.floor(times.length * 0.95)].toFixed(2)} ms, at most ${times.at(-1).toFixed(2)} ms`);
  await shot(p, `placing-${map}`);
}
await b.close();
process.exit(0);
