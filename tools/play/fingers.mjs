/** Commands an army with fingers on a phone: PORT=8080 VIEW=390x844 node tools/play/fingers.mjs */
import { open, check, shot, finish } from './play.mjs';

const [width, height] = (process.env.VIEW ?? '390x844').split('x').map(Number);
const name = width < height ? 'tall' : 'wide';
const { b, p, errs } = await open({ viewport: { width, height }, touch: true });
const T = (f, a) => p.evaluate(f, a);
// The browser without a window scrolls nothing sideways in full screen, not even on an empty page
await T(() => { document.documentElement.requestFullscreen = undefined; });
const wait = async ms => { await p.waitForTimeout(ms); await T(() => T.step()); };
const cdp = await p.context().newCDPSession(p);
const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
const drag = async (from, to, hold = 0) => {
  // Without a rest the finger moves at once, also on a slow machine
  await Promise.all([send('touchStart', [from]), ...(hold ? [] : [send('touchMove', [[from[0] + (to[0] - from[0]) / 6, from[1] + (to[1] - from[1]) / 6]])])]);
  if (hold) await wait(hold);
  for (let i = 1; i <= 6; i++) { await send('touchMove', [[from[0] + (to[0] - from[0]) * i / 6, from[1] + (to[1] - from[1]) * i / 6]]); await wait(16); }
  await wait(90); await send('touchEnd', []); await wait(60);
};
const two = async (from, to) => {
  await send('touchStart', [from[0]]); await send('touchStart', from);
  for (let i = 1; i <= 8; i++) { await send('touchMove', from.map(([x, y], n) => [x + (to[n][0] - x) * i / 8, y + (to[n][1] - y) * i / 8])); await wait(16); }
  await send('touchEnd', []); await wait(60);
};
/** A busy machine carries a press out some steps later. */
const until = async f => { for (let i = 0; i < 40 && !await f(); i++) await wait(100); return f(); };
const tap = async (x, y) => { await p.touchscreen.tap(x, y); await wait(120); };
const press = async label => { await p.locator(`#selection-info .act:has-text("${label}"), #control-groups button[aria-label="${label}"], #place-bar button:has-text("${label}")`).first().tap(); await wait(80); };
// A model may still be on its way
const spot = async e => { await p.waitForFunction(e => T.at(e), e); return T(e => T.at(e), e); };
const view = () => T(() => ({ ...ctx.scene.getCameraTarget(), zoom: ctx.scene.getZoom(), turn: ctx.scene.getCameraRotation() }));

const army = await T(() => {
  T.alone();
  const c = ctx.scene.getCameraTarget();
  window.HOME = { x: c.x, z: c.z + 17 };
  ctx.scene.snapTo(HOME.x, HOME.z);
  const u = {
    men: [0, 1, 2].map(i => spawnUnit('ATInfantry', 0, HOME.x - 6 + i * 4, HOME.z)),
    tanks: [0, 1].map(i => spawnUnit('ATMongoose', 0, HOME.x - 5 + i * 8, HOME.z + 6)),
    foe: spawnBuilding('HKBarracks', 1, HOME.x - 2, HOME.z + 20),
  };
  _ecsRefs.Health.max[u.foe] = _ecsRefs.Health.current[u.foe] = 1e6;
  T.run(3);
  return u;
});
await wait(1200);
await shot(p, `${name}-start`);
// The list is open at the beginning; the map is wanted now
await p.locator('.tab.on').tap(); await wait(100);
// In the view that a battle begins with, and turned a little: the ground goes where the finger goes
const grip = [Math.round(width * 0.45), Math.round(height * 0.55)];
for (const turn of [0, 0.8]) for (const [way, dx, dy] of [['right', 80, 0], ['left', -80, 0], ['down', 0, 80], ['up', 0, -80]]) {
  const ground = await T(([x, y, turn]) => { ctx.scene.straighten(); ctx.scene.rotateCamera(turn); ctx.scene.snapTo(HOME.x - 20, HOME.z + 10); const g = ctx.scene.screenToWorld(x, y); return { x: g.x, z: g.z }; }, [...grip, turn]);
  await drag(grip, [grip[0] + dx, grip[1] + dy]); await wait(700);
  const q = await T(g => T.ground(g.x, g.z), ground), went = [q.x - grip[0], q.y - grip[1]].map(Math.round);
  check(`the ground goes with the finger to the ${way}${turn ? ', turned' : ''}`, Math.hypot(went[0] - dx, went[1] - dy) < 4, went);
}
await T(() => { ctx.scene.straighten(); ctx.scene.setRotation(0); ctx.scene.setZoom(62); ctx.scene.snapTo(HOME.x, HOME.z); }); await wait(150);
let at = await view();
await drag([190, 330], [130, 230]); await wait(700);
let now = await view();
check('a drag moves the map', now.x > at.x + 2 && now.z > at.z + 3, [at, now].map(v => [v.x.toFixed(1), v.z.toFixed(1)]));
const mid = [width / 2, height / 2];
at = await T(() => { ctx.scene.snapTo(HOME.x, HOME.z); return T.ground(HOME.x, HOME.z); }); await wait(100);
await Promise.all([send('touchStart', [[mid[0] + 40, mid[1] + 60]]), send('touchMove', [[mid[0] + 31, mid[1] + 48]])]);
for (let i = 2; i <= 8; i++) { await send('touchMove', [[mid[0] + 40 - 9 * i, mid[1] + 60 - 12 * i]]); await p.waitForTimeout(18); }
await send('touchEnd', []); await wait(900);
now = await T(() => T.ground(HOME.x, HOME.z));
const went = Math.hypot(now.x - at.x, now.y - at.y);
check('a quick push does not throw the map away', went > 90 && went < 200, { finger: 120, map: Math.round(went) });
at = await view();
await two([[mid[0] - 40, mid[1]], [mid[0] + 40, mid[1]]], [[mid[0] - 90, mid[1]], [mid[0] + 90, mid[1]]]);
now = await view();
check('two fingers apart: nearer, without a turn', now.zoom < at.zoom * 0.6 && now.turn === at.turn, [at.zoom.toFixed(0), now.zoom.toFixed(0)]);
await two([[mid[0] - 60, mid[1]], [mid[0] + 60, mid[1]]], [[mid[0], mid[1] - 60], [mid[0], mid[1] + 60]]);
now = await view();
check('two fingers round: the map turns with them', Math.sin(now.turn - at.turn) > 0.4, now.turn.toFixed(2));
await T(() => { ctx.scene.setRotation(0); ctx.scene.setZoom(50); ctx.scene.snapTo(HOME.x, HOME.z); }); await wait(150);

let q = await spot(army.men[1]);
await tap(q.x + 6, q.y + 6);
check('a tap chooses a man', (await T(() => T.sel())).join() === 'ATInfantry', await T(() => T.sel()));
const free = await T(() => T.ground(HOME.x + 8, HOME.z + 1)); await tap(free.x, free.y);
check('a tap on the ground sends him', await T(e => T.go(e).a === 1 || !!ctx.commands.routeOf(e), army.men[1]));
await press('Stop');
await press('Let go');
check('Let go lets go', (await T(() => T.sel())).length === 0);
q = await spot(army.men[0]);
await p.touchscreen.tap(q.x, q.y); await p.touchscreen.tap(q.x, q.y); await wait(120);
check('two taps take all of the kind', (await T(() => T.sel())).length >= 3 && new Set(await T(() => T.sel())).size === 1, await T(() => T.sel()));
await press('Let go');
// On a low screen the messages reach down to the men
if (width > height) { await T(() => ctx.scene.snapTo(HOME.x, HOME.z - 7)); await wait(150); }
const [a, z] = [await spot(army.men[0]), await spot(army.tanks[1])];
await send('touchStart', [[a.x - 30, a.y - 40]]); await wait(420);
for (let i = 1; i <= 5; i++) { await send('touchMove', [[a.x - 30 + (z.x + 60 - a.x) * i / 5, a.y - 40 + (z.y + 70 - a.y) * i / 5]]); await wait(16); }
await shot(p, `${name}-box`);
await send('touchEnd', []); await wait(100);
const boxed = await T(() => T.sel());
check('hold and drag boxes them in', boxed.length >= 4, boxed);
await shot(p, `${name}-army`);
await T(near => { ctx.scene.snapTo(HOME.x, HOME.z + near); }, width > height ? 24 : 14); await wait(150);
q = await spot(army.foe);
await tap(q.x, q.y); await shot(p, `${name}-attack`);
check('a tap on an enemy attacks', await T(f => ctx.selectionManager.getSelectedEntities().filter(e => T.go(e).t === f).length >= 4, army.foe),
  await T(f => ({ foe: [f, T.name(f), _ecsRefs.Health.current[f]], units: ctx.selectionManager.getSelectedEntities().map(e => T.go(e)) }), army.foe));
// A man of one's own stands before the enemy's wall, a few pixels from where the finger comes down on it
await press('Stop');
const man = await T(f => {
  const r = _ecsRefs, x = r.Position.x[f];
  ctx.selectionManager.getSelectedEntities().forEach((e, i) => { r.Position.x[e] = x - 16 + i * 4; r.Position.z[e] = r.Position.z[f] + 24; });
  let z = r.Position.z[f]; while (ctx.movement.isBlocked(x, z)) z += 0.5;
  return spawnUnit('ATInfantry', 0, x, z);
}, army.foe); await wait(400);
const wall = await T(([e, f]) => { const at = T.at(e); while (at.y > 0 && ctx.picker.at(at.x, at.y, 0, other => other === f) !== f) at.y -= 1; return at; }, [man, army.foe]);
await tap(wall.x, wall.y);
const sent = await T(([e, f]) => { const all = ctx.selectionManager.getSelectedEntities(); return [all.includes(e), all.length, all.filter(one => T.go(one).t === f).length]; }, [man, army.foe]);
check("also when a man of one's own stands beside the finger: the army stays chosen and attacks", !sent[0] && sent[1] >= 4 && sent[2] >= 4, sent);
await press('Let go'); await tap(wall.x, wall.y);
check('with nobody chosen the same tap takes the man', (await T(() => ctx.selectionManager.getSelectedEntities())).join() === String(man));
await T(() => { ctx.selectionManager.selectArmy(); }); await wait(100);
await press('Attack'); await tap(mid[0] - 60, mid[1] + 20);
check('Attack and a tap: attack on the way', await T(() => ctx.selectionManager.getSelectedEntities().filter(e => ctx.combatSystem.isAttackMove(e) || T.go(e).t >= 0).length >= 4));
await wait(400); // the panel takes no press just after the bar with Back has closed
await press('More'); await press('Route');
await tap(mid[0] - 60, mid[1] - 20); await tap(mid[0] + 50, mid[1] + 10); await tap(mid[0], mid[1] - 40);
check('Route and three taps: one place after the other', await T(() => ctx.selectionManager.getSelectedEntities().some(e => (ctx.commands.routeOf(e)?.points.length ?? 0) >= 3)), await T(() => ctx.selectionManager.getSelectedEntities().map(e => ctx.commands.routeOf(e)?.points.length)));
await press('Done');
await press('Let go'); await press('The whole army');
check('Army takes the whole army', (await T(() => T.sel())).length >= 5, (await T(() => T.sel())).length);
const stances = () => T(() => [...new Set(ctx.selectionManager.getSelectedEntities().map(e => ctx.combatSystem.getStance(e)))].join());
const stance = await stances(), many = (await T(() => T.sel())).length;
await press('More'); await p.locator('#selection-info [data-act="stance"]').tap(); await wait(200);
check('a tap on the stance gives all of them the next one', await stances() === String((Number(stance) + 1) % 3) && (await T(() => T.sel())).length === many, [stance, await stances()]);
// The button of the whole army leaves out who is on Hold Position
await T(() => { for (const e of T.mine()) ctx.combatSystem.setStance(e, 1); });
// Beside the small pictures: a tap next to one would count for it
const chosen = await T(() => [...ctx.selectionManager.getSelectedEntities()]), text = await p.locator('#selection-info .sel-line').boundingBox(); await tap(text.x + text.width / 2, text.y + text.height / 2);
// Who has fallen meanwhile does not count
check('a tap on the panel does not reach the map behind it', await T(chosen => chosen.filter(e => _ecsRefs.Health.current[e] > 0).join() === ctx.selectionManager.getSelectedEntities().join(), chosen), await T(() => T.sel()));
// Under way the finger meets a man of one's own, and the army of seventy-nine was let go
await press('Stop');
const all = (await T(() => T.sel())).length, mate = await T(() => { const r = _ecsRefs, army = ctx.selectionManager.getSelectedEntities(); army.forEach((e, i) => { r.Position.x[e] = HOME.x - 16 + i * 4; r.Position.z[e] = HOME.z - 2; }); ctx.scene.snapTo(HOME.x - 8, HOME.z - 2); return army[2]; }); await wait(400);
q = await spot(mate); await tap(q.x, q.y);
const kept = (await T(() => T.sel())).length, goes = await T(() => ctx.selectionManager.getSelectedEntities().some(e => T.go(e).a === 1));
q = await spot(mate); await tap(q.x, q.y);
check("a tap on one of one's own men sends the army there, and a second one chooses him", kept === all && goes && (await T(() => T.sel())).length === 1, [all, kept, goes, await T(() => T.sel())]);
await press('Let go');

// Two fingers anywhere but on the map do nothing: a page that is zoomed has no way back
const scale = () => T(() => visualViewport.scale);
for (const part of ['#sidebar', '#control-groups', '#minimap-container']) {
  const box = await p.locator(part).boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await two([[x - 15, y], [x + 15, y]], [[x - 100, y], [x + 100, y]]);
  check(`two fingers on ${part} do not zoom the page`, await scale() === 1, await scale());
}
await T(() => { ctx.selectionManager.selectArmy(); ctx.selectionManager.setGroup(1); ctx.selectionManager.clear(); ctx.scene.snapTo(HOME.x, HOME.z - 60); }); await wait(250);
q = await p.locator('#control-groups [data-act="group 1"]').boundingBox();
// Both at once: a busy page would answer the first one too late for the second
await Promise.all([0, 1].map(() => p.touchscreen.tap(q.x + q.width / 2, q.y + q.height / 2)));
await wait(1200);
at = await view();
// The army is scattered by now, and the view goes to where most of it is
const gaps = await T(() => { const at = ctx.scene.getCameraTarget(); return ctx.selectionManager.getSelectedEntities().map(e => Math.round(Math.hypot(_ecsRefs.Position.x[e] - at.x, _ecsRefs.Position.z[e] - at.z))).sort((a, b) => a - b); });
check('two taps on a group choose it and go there', gaps.length >= 5 && await T(() => ctx.commandManager.getMode() === null) && gaps[2] < 20, gaps);
await press('Let go');

// --- The list, the messages, and the size of what a finger has to hit ---
const tile = type => p.locator(`#grid .tile[data-type="${type}"]`), tab = name => p.locator(`.tab[data-tab="${name}"]`);
const middle = async what => { const r = await what.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
const isOpen = () => p.locator('#grid').isVisible(), queued = () => T(() => ctx.productionSystem.getQueue(0, true).length);
const scrolled = () => T(() => document.getElementById('grid').scrollTop + document.getElementById('grid').scrollLeft);
const places = () => T(() => [...document.querySelectorAll('.tab')].map(t => { const r = t.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y)]; }));
if (!await isOpen()) await tab('Buildings').tap();
const stood = await places();
let from = await middle(tile('ATRefinery'));
await drag(from, name === 'tall' ? [from[0] - 150, from[1] + 4] : [from[0] + 4, from[1] - 90]); await wait(300);
const swiped = [await scrolled(), await queued(), await p.locator('#tooltip').isVisible()];
check('a swipe moves the list, orders nothing and explains nothing', swiped[0] > 0 && swiped[1] === 0 && !swiped[2], swiped);
check('the tabs stay where they are', JSON.stringify(await places()) === JSON.stringify(stood) && stood.length === 5, stood);
await T(() => document.getElementById('grid').scrollTo(0, 0)); await wait(100);
await tab('Buildings').tap(); await wait(100); const closed = !await isOpen(); await tab('Buildings').tap(); await wait(100);
check('a tap on the tab closes the list, and opens it again', closed && await isOpen());
await T(() => { ctx.scene.snapTo(HOME.x, HOME.z); ctx.selectionPanel.feed.tell({ text: 'Units under attack', weight: 'loss', go: () => ctx.scene.panTo(HOME.x + 40, HOME.z) }); }); await wait(100);
await p.locator('#messages .msg.live', { hasText: 'Units under attack' }).tap(); await wait(900);
check('a tap on a message looks there', Math.abs((await view()).x - await T(() => HOME.x + 40)) < 4, (await view()).x);
await T(() => { ctx.scene.snapTo(HOME.x, HOME.z); ctx.selectionPanel.feed.tell({ text: 'A line over the map', weight: 'loss', go: () => ctx.scene.panTo(HOME.x + 40, HOME.z) }); }); await wait(100);
const words = await p.locator('#messages .msg.live', { hasText: 'A line over the map' }).boundingBox(), start = await view();
await drag([words.x + 20, words.y + 10], [words.x + 80, words.y + 90]); await wait(700);
check('a push that begins on a line moves the map, and the line does nothing', (await view()).x < start.x - 2 && Math.abs((await view()).x - await T(() => HOME.x + 40)) > 10, [start.x, (await view()).x]);
await press('The whole army'); await wait(200);
const small = await T(() => [...document.querySelectorAll('#ui-overlay button')].filter(b => b.checkVisibility() && !b.disabled).map(b => { const r = b.getBoundingClientRect(), a = getComputedStyle(b, '::after'), more = (x, y) => a.position === 'absolute' ? Math.max(0, -parseFloat(a[x])) + Math.max(0, -parseFloat(a[y])) : 0; return [b.getAttribute('aria-label') ?? b.textContent, Math.round(r.width + more('left', 'right')), Math.round(r.height + more('top', 'bottom'))]; }).filter(([, w, h]) => w < 44 || h < 44));
check('every button is as large as a finger', small.length === 0, small);
// Pictures that find no room in the row of the chosen are left out on purpose
const outside = await T(() => [...document.querySelectorAll('#ui-overlay button')].filter(b => b.checkVisibility() && !b.closest('#grid, .kinds'))
  .filter(b => { const r = (b.id === 'compass' ? b.firstElementChild : b).getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight; }).map(b => b.getAttribute('aria-label') ?? b.textContent));
check('nothing lies outside the screen', outside.length === 0, outside);
await shot(p, `${name}-list`);
// In a fight the lines and signs come and go: the weapon of the palace lies under none of them
await T(() => { window.PALACE = spawnBuilding('ATPalace', 0, HOME.x - 40, HOME.z - 40); for (const type of ['attack', 'death', 'worm', 'storm', 'strike']) ctx.pushGameEvent(0, 0, type); for (const text of ['8 units lost to a worm, Devastators and others, west', 'Mongoose under attack, west']) ctx.selectionPanel.feed.tell({ text, weight: 'loss', go: () => {} }); });
await until(() => T(() => !document.getElementById('palace-weapon').hidden)); await wait(200);
const covered = await T(() => { const r = document.getElementById('palace-weapon').getBoundingClientRect(), over = new Set(); for (let x = 3; x < r.width; x += 8) for (let y = 3; y < r.height; y += 8) over.add(document.elementFromPoint(r.x + x, r.y + y)?.closest('button')?.id ?? 'no button'); return [...over]; });
check('the weapon of the palace is free in a fight', covered.join() === 'palace-weapon', covered);
await shot(p, `${name}-palace`);
await T(() => { _ecsRefs.Health.current[PALACE] = 0; const { feed } = ctx.selectionPanel; for (const line of [...feed.lines]) feed.drop(line); });
await press('Let go'); await T(() => { for (let i = ctx.productionSystem.getQueue(0, true).length; i-- > 0;) ctx.orders.give({ type: 'takeBack', name: 'ATBarracks' }); });

await T(() => { T.finish('ATSmWindtrap'); ctx.scene.snapTo(HOME.x, HOME.z); }); await wait(100);
await wait(300); await p.locator('#sidebar .tile.ready').tap(); await wait(200); await shot(p, `${name}-place`);
await tab('Units').tap(); await wait(200);
const opened = [await isOpen(), await T(() => ctx.buildingPlacement.isActive()), await T(() => ctx.buildingPlacement.waiting().join())];
check('a tab puts away what is being placed, and opens its list', opened.join() === 'true,false,ATSmWindtrap', opened);
await tab('Buildings').tap(); await wait(800); await p.locator('#sidebar .tile.ready').tap(); await wait(200);
const site = await T(() => { const d = rules.buildings.get('ATSmWindtrap'); const s = ctx.buildingGrid.findSite(d, HOME.x, HOME.z + 4, 0); ctx.scene.snapTo(s.x, s.z); return s; }); await wait(150);
q = await T(s => T.ground(s.x, s.z), site);
await tap(q.x, q.y);
const before = await T(() => ctx.game.getTickCount());
// The first tap was on it already, or not. Where a line of the fight lies over the place the first press only brings it into view
for (let i = 0; i < 2 && await T(() => ctx.buildingPlacement.isActive()); i++) { await press('Place'); await wait(700); }
await wait(200);
check('the building is placed', await until(() => T(s => [..._ecsRefs.buildingQuery(ctx.game.getWorld())].some(e => T.name(e) === 'ATSmWindtrap' && Math.hypot(_ecsRefs.Position.x[e] - s.x, _ecsRefs.Position.z[e] - s.z) < 6), site)), before);
// What is placed is always in sight, and a hurried second tap orders nothing
const inHand = () => T(() => { const { x, z } = ctx.buildingPlacement.middleOf(ctx.buildingPlacement.at), q = T.ground(x, z); return [Math.round(q.x), Math.round(q.y)]; });
await T(() => { T.finish('ATBarracks'); ctx.selectionManager.selectArmy(); ctx.selectionManager.select(ctx.selectionManager.getSelectedEntities().filter(e => !ctx.combatSystem.fighters.flies[e])); const r = _ecsRefs, yard = [...r.buildingQuery(ctx.game.getWorld())].find(e => r.Owner.playerId[e] === 0 && /ConYard/.test(T.name(e))); ctx.scene.snapTo(r.Position.x[yard], r.Position.z[yard]); }); await wait(500);
if (!await isOpen()) await tab('Buildings').tap(); await wait(300);
await p.locator('#sidebar .tile.ready').tap(); await wait(600);
const began = await inHand();
// To the end of the building ground that lies farthest from it
await T(() => { const hand = ctx.buildingPlacement, from = hand.middleOf(hand.at), far = s => { const { x, z } = hand.middleOf(s); return Math.hypot(x - from.x, z - from.z); }, to = hand.middleOf(hand.hand.sites.all.filter(s => hand.isKnownSite(s)).sort((a, b) => far(b) - far(a))[0]); ctx.scene.setZoom(40); ctx.scene.snapTo(to.x, to.z); });
await wait(900);
const came = await inHand();
check('a building in the hand comes along when the map is moved', came[0] > 0 && came[0] < width && came[1] > 0 && came[1] < height && await T(() => ctx.buildingPlacement.describe()?.problem === ''), [began, came]);
await T(() => { ctx.game.paused = true; }); await T(() => { window.gave = []; const give = ctx.orders.give.bind(ctx.orders); ctx.orders.give = (order, player) => { gave.push(order.type); return give(order, player); }; });
const go = await middle(p.locator('#place-bar .go'));
for (let i = 0; i < 2; i++) { await p.touchscreen.tap(...go); await p.waitForTimeout(150); }
await p.waitForTimeout(600);
const orders = await T(() => window.gave);
check('two taps on Place place it and order nothing else', orders.join() === 'place', orders);
await T(() => { ctx.game.paused = false; }); await wait(300);
// The side bar: a tap is one more wherever it hits, a rest explains and can take back
await T(() => { ctx.game.paused = true; ctx.harvestSystem.addSolaris(0, 9000); ctx.sidebar.openTab('Units'); });
// The list opens where Place was pressed: until one can have seen that a press there does not count, see PressedPlace.ts
await wait(900);
const trike = p.locator('#sidebar .tile[data-type="ATTrike"]'), line = () => T(() => ctx.productionSystem.getQueue(0, false, 'vehicle').length);
const money = () => T(() => Math.round(ctx.harvestSystem.getSolaris(0)));
q = await trike.boundingBox();
const rich = await money();
for (const [x, y] of [[0.5, 0.5], [0.5, 0.5], [0.2, 0.2], [0.2, 0.6], [0.8, 0.8]]) await tap(q.x + q.width * x, q.y + q.height * y);
check('five taps on a button order five', await until(async () => await line() === 5), await line());
await send('touchStart', [[q.x + q.width / 2, q.y + q.height / 2]]); await wait(700); await send('touchEnd', []); await wait(300);
const tip = p.locator('#tooltip');
check('a finger that rests on it orders nothing and reads what it is', await line() === 5 && await tip.isVisible(), await tip.innerText());
await shot(p, `${name}-tip`);
for (let i = 0; i < 5; i++) { await tip.locator('button').tap(); await wait(300); await p.waitForTimeout(300); }
check('there all can be taken back, also the one in the works', await line() === 0 && await money() >= rich && await tip.locator('button').count() === 0, [await line(), await money() - rich]);
await tap(30, height * 0.6);
check('a tap beside the tip closes it', !await tip.isVisible());
check('no errors on the page', errs.length === 0, errs.slice(0, 5));
await finish(b);
