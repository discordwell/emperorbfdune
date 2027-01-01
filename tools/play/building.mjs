/** Places buildings and walls and sets a gathering point with a real mouse: PORT=8080 node tools/play/building.mjs */
import { open, check, shot, finish } from './play.mjs';

const { b, p, errs } = await open();
const T = (f, a) => p.evaluate(f, a);
const wait = async ms => { await p.waitForTimeout(ms); await T(() => T.step()); };
const count = name => T(n => [..._ecsRefs.buildingQuery(ctx.game.getWorld())].filter(e => T.name(e) === n && _ecsRefs.Health.current[e] > 0).length, name);
const shelf = () => T(() => window.T.ready());
const tile = name => p.locator(`#sidebar .tile[data-type="${name}"]`);

const queued = () => T(() => ctx.productionSystem.getQueue(0, true).length);
await p.keyboard.press('q'); await wait(60);
check('the keys of the side bar build', await queued() === 1, await queued());
// Else it is ready in the middle of what follows
await T(() => ctx.orders.give({ type: 'cancel', line: 'building', index: 0, name: ctx.productionSystem.getQueue(0, true)[0].typeName }));
const had = await count('ATBarracks');
await T(() => T.finish('ATBarracks')); await wait(60);
await wait(300);
check('a finished building waits on its button', (await shelf()).length === 1 && /ready/.test(await tile('ATBarracks').getAttribute('class')), await tile('ATBarracks').innerText());
await p.keyboard.press('b'); await wait(50);
const inHand = () => T(() => ctx.buildingPlacement.describe()?.typeName ?? '');
const label = () => p.locator('#command-mode').textContent();
const middle = await T(() => T.ground(ctx.scene.cameraTarget.x, ctx.scene.cameraTarget.z - 6));
await p.mouse.move(middle.x, middle.y); await wait(150); await shot(p, 'place-snaps');
check('over another building it shows the nearest free place', await T(() => ctx.buildingPlacement.describe().problem === ''), await label());
await p.mouse.click(middle.x, middle.y, { button: 'right' }); await wait(60);
check('right click lays it aside, it is not lost', (await shelf()).length === 1 && await inHand() === '');
await p.keyboard.press('b'); await wait(50);
await T(() => ctx.scene.snapTo(ctx.scene.cameraTarget.x - 70, ctx.scene.cameraTarget.z)); await wait(80);
await p.mouse.move(500, 300); await wait(150); await p.mouse.click(500, 300); await wait(60); await shot(p, 'place-far');
check('too far away it says so and stays in the hand', /too far from your base/i.test(await T(() => document.getElementById('tooltip').textContent)) && await inHand() === 'ATBarracks' && await count('ATBarracks') === had, await T(() => document.getElementById('tooltip').textContent));
await T(() => ctx.scene.snapTo(ctx.scene.cameraTarget.x + 70, ctx.scene.cameraTarget.z)); await wait(80);

// Where it cannot stand a click leaves it in the hand, also on an own unit
const home = await T(() => ({ x: ctx.scene.cameraTarget.x, z: ctx.scene.cameraTarget.z }));
await T(() => { const c = ctx.scene.cameraTarget; window.MAN = spawnUnit('ATMongoose', 0, c.x - 70, c.z); ctx.scene.snapTo(c.x - 70, c.z - 4); T.run(3); });
// A model may still be on its way
await p.waitForFunction(() => T.at(MAN)); await wait(300); const man = await T(() => T.at(MAN));
await p.mouse.move(man.x, man.y); await wait(150); await shot(p, 'place-over-unit');
await p.mouse.click(man.x, man.y); await wait(80);
check('a click on an own unit where it cannot stand leaves it in the hand and says why', await inHand() === 'ATBarracks' && /too far from your base/i.test(await T(() => document.getElementById('tooltip').textContent)) && await count('ATBarracks') === had, [await inHand(), await T(() => T.sel())]);
await T(() => ctx.selectionManager.select([MAN])); await p.keyboard.press('a'); await wait(150);
check('another order lays it aside', await inHand() === '' && await T(() => ctx.commandManager.getMode()?.kind === 'attackMove'), await label());
await p.mouse.move(man.x + 130, man.y + 60); await p.mouse.click(man.x + 130, man.y + 60); await wait(80);
check('and the click that follows gives the order', await T(() => T.go(MAN).a === 1 || ctx.combatSystem.isAttackMove(MAN)) && await count('ATBarracks') === had);
// Where it can stand he makes room
await T(({ x, z }) => { ctx.selectionManager.clear(); const s = ctx.buildingGrid.findSite(rules.buildings.get('ATBarracks'), x, z + 20, 0); window.MAN2 = spawnUnit('ATMongoose', 0, s.x, s.z); ctx.scene.snapTo(s.x, s.z - 4); T.run(3); }, home);
await p.waitForFunction(() => T.at(MAN2)); await wait(300); await p.keyboard.press('b'); await wait(50);
const second = await T(() => T.at(MAN2)), stood = () => T(() => [_ecsRefs.Position.x[MAN2], _ecsRefs.Position.z[MAN2]].map(Math.round).join()), from = await stood();
await p.mouse.move(second.x, second.y); await wait(150); await shot(p, 'place-on-unit'); await p.mouse.click(second.x, second.y); await wait(80); await T(() => T.run(60));
check('on good ground the building is placed, and the unit there makes room', await count('ATBarracks') === had + 1 && await inHand() === '' && await stood() !== from, [from, await stood()]);
await T(({ x, z }) => { ctx.scene.snapTo(x, z); T.finish('ATBarracks'); T.run(60); }, home);

await T(() => { T.finish('ATSmWindtrap'); T.finish('ATPillbox'); }); await wait(60);
const turn = []; for (let i = 0; i < 4; i++) { await p.keyboard.press('b'); await wait(50); turn.push(await inHand()); }
check('B goes on to the next', turn.join() === 'ATBarracks,ATSmWindtrap,ATPillbox,ATBarracks' && (await shelf()).length === 2, turn);
await p.keyboard.press('b'); await p.keyboard.press('b'); await wait(50);
await p.mouse.move(middle.x + 120, middle.y); await wait(150); await shot(p, 'place-turret');
check('a turret shows how far it shoots', await T(() => ctx.buildingPlacement.reach.mesh.visible && ctx.buildingPlacement.reach.shown.radius > 10), await T(() => ctx.buildingPlacement.reach.shown));
await p.keyboard.press('Escape'); await wait(300);
check('Esc lays it aside, and all three wait', await inHand() === '' && (await shelf()).length === 3, await shelf());
await tile('ATBarracks').dblclick(); await wait(300);
check('a double click on PLACE takes it in the hand and orders no second one', await inHand() === 'ATBarracks' && !await T(() => ctx.productionSystem.getQueue(0, true).some(q => q.typeName === 'ATBarracks')), [await inHand(), await queued()]);
check('its button shows it still', /held/.test(await tile('ATBarracks').getAttribute('class')), await tile('ATBarracks').innerText());
await shot(p, 'place-in-hand');
await wait(600); await tile('ATBarracks').click(); await wait(300);
check('one more click ends the placing, and it waits again', await inHand() === '' && (await shelf()).includes('ATBarracks'));
await tile('ATBarracks').click(); await wait(60);
const site = await T(() => { const s = ctx.buildingGrid.findSite(rules.buildings.get('ATBarracks'), ctx.scene.cameraTarget.x, ctx.scene.cameraTarget.z + 16, 0); ctx.scene.snapTo(s.x, s.z - 6); return s; }); await wait(80);
let at = await T(s => T.ground(s.x, s.z), site);
await p.mouse.move(at.x, at.y); await wait(80); await shot(p, 'place-good'); await p.mouse.click(at.x, at.y); await wait(120);
check('a left click places it', await count('ATBarracks') === had + 2, [await count('ATBarracks'), had]);
check('the others still wait', (await shelf()).slice(0, 2).join() === 'ATSmWindtrap,ATPillbox', await shelf());
await T(() => T.run(400));

const yard = await T(() => Math.max(...[..._ecsRefs.buildingQuery(ctx.game.getWorld())].filter(e => T.name(e) === 'ATBarracks')));
await T(e => { ctx.scene.snapTo(_ecsRefs.Position.x[e], _ecsRefs.Position.z[e]); }, yard); await wait(100);
at = await T(e => T.at(e), yard); await p.mouse.click(at.x, at.y); await wait(80);
const goal = await T(e => { const P = _ecsRefs.Position; const g = T.ground(P.x[e] - 6, P.z[e] + 14); return { ...g, wx: P.x[e] - 6, wz: P.z[e] + 14 }; }, yard);
await p.mouse.move(goal.x, goal.y); await wait(100); await p.mouse.click(goal.x, goal.y, { button: 'right' }); await wait(100); await shot(p, 'rally');
check('right click sets the gathering point', await T(e => ctx.commands.rallyOf(e) !== null, yard), await T(e => ctx.commands.rallyOf(e), yard));
await T(() => { ctx.harvestSystem.addSolaris(0, 5000); ctx.productionSystem.startProduction(0, 'ATInfantry', false); });
await T(() => T.run(900));
const near = await T(g => T.mine().filter(e => T.name(e) === 'ATInfantry' && Math.hypot(_ecsRefs.Position.x[e] - g.wx, _ecsRefs.Position.z[e] - g.wz) < 6).length, goal);
check('new men gather there', near >= 1, near);

await T(() => T.finish('ATWall')); await wait(60);
await wait(300); await tile('ATWall').click(); await wait(60);
const [w1, w2] = await T(e => { const P = _ecsRefs.Position; return [T.ground(P.x[e] - 18, P.z[e] - 2), T.ground(P.x[e] - 12, P.z[e] + 8)]; }, yard);
await p.mouse.move(w1.x, w1.y); await p.mouse.down(); await p.mouse.move(w2.x, w2.y, { steps: 5 }); await wait(60); await shot(p, 'wall'); await p.mouse.up(); await wait(100);
check('press and drag lays a line of walls', await count('ATWall') >= 6, await count('ATWall'));
await p.mouse.click(w1.x, w1.y, { button: 'right' }); await wait(60);
check('right click puts the wall away', await T(() => !ctx.buildingPlacement.isActive()) && !(await shelf()).some(t => /Wall/.test(t)));
// Whoever takes a building in the hand during a fight far away is taken home, and back again
const looksAt = () => T(() => { const { x, z } = ctx.scene.cameraTarget; return [Math.round(x), Math.round(z)]; }), off = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
await T(({ x, z }) => {
  const at = { x: x + (x > ctx.terrain.getMapWidth() ? -110 : 110), z }, tank = spawnUnit('ATMongoose', 0, at.x, at.z), foe = spawnUnit('HKAssault', 1, at.x + 12, at.z);
  for (const e of [tank, foe]) _ecsRefs.Health.max[e] = _ecsRefs.Health.current[e] = 90000;
  ctx.scene.snapTo(at.x, at.z); T.finish('ATSmWindtrap'); T.run(30);
}, home); await wait(200);
const fight = await looksAt(), windtraps = await count('ATSmWindtrap');
await p.keyboard.press('b'); await wait(900); const taken = await looksAt();
await p.mouse.move(640, 380); await wait(200);
const spot = await T(() => { const { at } = ctx.buildingPlacement, { x, z } = ctx.buildingPlacement.middleOf(at); return T.ground(x, z); });
await p.mouse.move(spot.x, spot.y); await wait(300); await p.mouse.click(spot.x, spot.y); await wait(1200);
check('a building taken in the hand during a fight far away: the view goes home, and back to the fight when it is placed',
  off(fight, taken) > 40 && await count('ATSmWindtrap') === windtraps + 1 && off(fight, await looksAt()) < 6, [fight, taken, await looksAt(), windtraps, await count('ATSmWindtrap')]);

check('no errors on the page', errs.length === 0, errs.slice(0, 5));
await finish(b);
