/**
 * Is the twin of a battle on the page (src/twin) what the rules in their worker have?
 *   PORT=8080 node tools/play/twin.mjs [seconds] [address]       address: what follows the ? in the page's address
 * While the battle runs, with orders all the time, it looks now and then at both sides in the same step: every number of every unit,
 * and all small state that the page is told of. And it says what the page has read of the rules that nobody tells it.
 */
import { kind, launch } from './browser.mjs';

const [seconds = '60', address = 'skirmish=AT,M29,HK:hard,OR:hard,AT:hard&seed=7&money=20000'] = process.argv.slice(2);
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const said = new Map();
const note = text => said.set(text, (said.get(text) ?? 0) + 1);
page.on('console', message => { if (message.type() === 'error') note(message.text().slice(0, 500)); });
page.on('pageerror', error => note(String(error.stack ?? error).slice(0, 500)));
await page.goto(`http://localhost:${process.env.PORT ?? 8080}/?ui=2d&${address}`);
await page.waitForFunction(() => window.game?.getTickCount() > 0, undefined, { timeout: 120_000 });

// Every field of a system of the rules that the page is not told of says when somebody reads it
await page.evaluate(() => {
  const { ctx, debug } = window;
  // The card is a program here: without the drawing there is time for many steps
  ctx.scene.renderer.render = () => {};
  ctx.game.setSpeed(3);
  const told = new Set(debug.told()), rows = new Set(debug.rows());
  // Each system is met by its own name; the page's own are no matter
  const seen = new Set([ctx, ...Object.values(ctx)]);
  // The game's data, the same on both sides, and what the page works out by itself
  const KNOWN = /^(buildingGrid|movement\.nav|combatSystem\.(arsenal|nearby|shots\.gun|fighters\.loadouts)|commands\.deps|superweaponSystem\.kinds|productionSystem\.scale|aiPlayers)|\.(rules|types|typeNames|buildingTypeNames)$/;
  const OURS = /^(scene|terrain|audioManager|effects|effectsManager|unitRenderer|minimapRenderer|fogOfWar|remembered|pipRenderer|pictures|input|selectionManager|commandManager|picker|buildingPlacement|selectionPanel|sidebar|report|campaign|buildingGrid|game|gameRules|artMap|typeRegistry|setup|house|opponents|orders)$/;
  const guard = (holder, name) => {
    seen.add(holder);
    for (const key of Object.keys(holder)) {
      const value = holder[key], path = `${name}.${key}`;
      if (typeof value !== 'object' || value === null) continue;
      if (KNOWN.test(path)) seen.add(value);
      if ( told.has(path) || seen.has(value) || rows.has(value)) continue;
      const type = Object.getPrototypeOf(value)?.constructor;
      const isList = value instanceof Map || value instanceof Set || Array.isArray(value) || ArrayBuffer.isView(value) || type === Object;
      if (!isList) { guard(value, path); continue; }
      let now = value;
      Object.defineProperty(holder, key, {
        configurable: true, enumerable: true, set(next) { now = next; },
        get() {
          const from = new Error().stack.split('\n').slice(2, 8).join(' < ').replace(/https?:\S+?(\d+:\d+)\)?/g, '$1');
          if (window.twinReads && !window.twinReads.has(path)) window.twinReads.set(path, from);
          return now;
        },
      });
    }
  };
  for (const key of Object.keys(ctx)) {
    const value = ctx[key];
    if (OURS.test(key) || told.has(key) || typeof value !== 'object' || value === null) continue;
    if (value instanceof Map || value instanceof Set || Array.isArray(value)) continue;
    guard(value, key);
  }
  window.twinReads = new Map();
});

// Somebody plays: chooses, sends, attacks, builds, and opens what shows numbers
await page.evaluate(() => {
  let n = 0;
  window.player = setInterval(() => {
    const { ctx, _ecsRefs: { unitQuery, buildingQuery, Owner, Health, Position } } = window, world = ctx.game.getWorld(), any = list => list[Math.floor(Math.random() * list.length)];
    const mine = unitQuery(world).filter(eid => Owner.playerId[eid] === 0 && Health.current[eid] > 0 && Position.x[eid] >= 0), foes = unitQuery(world).filter(eid => Owner.playerId[eid] !== 0 && Health.current[eid] > 0);
    const give = order => ctx.orders.give(order), some = mine.filter(() => Math.random() < 0.5);
    const place = () => ({ x: Math.random() * ctx.terrain.getMapWidth() * 2, z: Math.random() * ctx.terrain.getMapHeight() * 2 });
    switch (n++ % 12) {
      case 0: ctx.selectionManager.select(some.slice(0, 20)); break;
      case 1: ctx.selectionManager.select([any(mine) ?? 0].filter(eid => eid)); break;
      case 2: if (some.length) give({ type: 'attackMove', eids: some, ...place() }); break;
      case 3: if (some.length && foes.length) give({ type: 'attack', eids: some, target: any(foes) }); break;
      case 4: if (some.length) give({ type: 'patrol', eids: some.slice(0, 5), ...place() }); break;
      case 5: if (some.length > 1) give({ type: 'escort', eids: some.slice(1, 4), target: some[0] }); break;
      case 6: { const mines = buildingQuery(world).filter(eid => Owner.playerId[eid] === 0 && Health.current[eid] > 0); if (mines.length) ctx.selectionManager.select([any(mines)]); break; }
      case 7: if (some.length) give({ type: 'move', eids: some.slice(0, 6), ...place(), queue: true }); break;
      default: {
        const rules = Math.random() < 0.5 ? ctx.gameRules.buildings : ctx.gameRules.units;
        const can = [...rules.keys()].filter(name => ctx.productionSystem.canBuild(0, name, rules === ctx.gameRules.buildings));
        if (can.length) give({ type: 'build', name: any(can) });
        const waits = ctx.finishedBuildings[0]?.[0], home = buildingQuery(world).find(eid => Owner.playerId[eid] === 0);
        if (waits && home !== undefined) {
          const at = ctx.buildingGrid.findSite(ctx.gameRules.buildings.get(waits), Position.x[home], Position.z[home], 0);
          give(at ? { type: 'place', name: waits, ...at } : { type: 'giveBack', name: waits });
        }
      }
    }
    const canvas = document.getElementById('game-canvas');
    canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: 100 + Math.random() * 700, clientY: 100 + Math.random() * 500, bubbles: true, pointerType: 'mouse' }));
  }, 120);
});

let looks = 0;
const until = Date.now() + seconds * 1000;
while (Date.now() < until) {
  await page.waitForTimeout(1500);
  const wrong = await page.evaluate(() => window.debug.compare());
  looks++;
  for (const line of wrong) note(line);
}
const end = await page.evaluate(() => ({ tick: window.game.getTickCount(), units: window._ecsRefs.unitQuery(window.game.getWorld()).length, reads: [...window.twinReads ?? []] }));
console.log(`${kind}: ${looks} looks up to step ${end.tick}, ${end.units} units`);
for (const [path, from] of end.reads) console.log(`READ BUT NOT TOLD ${path}\n    ${from}`);
for (const [text, times] of said) console.log(`${times} x ${text}`);
if (said.size === 0 && end.reads.length === 0) console.log('the twin is the same as the rules');
await browser.close();
process.exit(said.size > 0 || end.reads.length > 0 ? 1 : 0);
