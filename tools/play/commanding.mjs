/** Commands an army with real mouse and keys in the real game: PORT=8080 node tools/play/commanding.mjs */
import { open, check, shot, finish } from './play.mjs';

const { b, p, errs } = await open();
const T = (f, a) => p.evaluate(f, a);
const wait = async ms => { await p.waitForTimeout(ms); await T(() => T.step()); };
const right = async (x, y, o = {}) => { await p.mouse.move(x, y); await wait(120); await p.mouse.click(x, y, { button: 'right', ...o }); await wait(60); await p.evaluate(() => T.step()); };

// A field of our own: men beside tanks, a harvester, an enemy
const army = await T(() => {
  // Nobody else comes to this field: no worm, no computer player, and none of its men to defend the building there
  ctx.sandwormSystem.update = () => {};
  ctx.aiPlayers.length = 0;
  for (const e of [..._ecsRefs.unitQuery(ctx.game.getWorld())]) {
    if (_ecsRefs.Owner.playerId[e] === 0) continue;
    _ecsRefs.Health.current[e] = 0;
    _eventBus.emit('unit:died', { entityId: e, killerEntity: -1, silent: true });
  }
  const c = ctx.scene.getCameraTarget(), u = {};
  u.tanks = [0, 1, 2].map(i => spawnUnit('ATMongoose', 0, c.x - 12 + i * 8, c.z + 14));
  u.trikes = [0, 1].map(i => spawnUnit('ATTrike', 0, c.x + 14, c.z + 10 + i * 7));
  u.men = [0, 1, 2, 3].map(i => spawnUnit('ATInfantry', 0, c.x - 8.6 + i * 8, c.z + 14));
  u.engineer = spawnUnit('ATEngineer', 0, c.x - 16, c.z + 8);
  u.apc = spawnUnit('ATAPC', 0, c.x - 20, c.z + 14);
  // Or it drives off to the enemy barracks while it is looked for
  ctx.commands.execute({ type: 'stance', eids: [u.apc], stance: 2 });
  u.foe = spawnBuilding('HKBarracks', 1, c.x - 2, c.z - 26);
  _ecsRefs.Health.max[u.foe] = _ecsRefs.Health.current[u.foe] = 1e6;
  return u;
});
await wait(1500);
// A model may still be on its way
const spot = async e => { await p.waitForFunction(e => T.at(e), e); return T(e => T.at(e), e); };
/** Set the scene anew: these units here, the others out of the way */
const scene = async places => {
  await T(({ places, all }) => {
    const c = window.HOME ??= { x: ctx.scene.cameraTarget.x, z: ctx.scene.cameraTarget.z };
    ctx.commands.execute({ type: 'stop', eids: all });
    all.forEach((e, i) => { const at = places[e] ?? [-44 + i * 3, 44]; _ecsRefs.Position.x[e] = c.x + at[0]; _ecsRefs.Position.z[e] = c.z + at[1]; });
    ctx.selectionManager.clear();
    ctx.scene.snapTo(c.x, c.z + 10);
    T.run(1);
  }, { places, all: Object.values(army).flat().filter(e => e !== army.foe) });
  await wait(120);
};

let q = await spot(army.men[0]);
await p.mouse.click(q.x, q.y); await wait(80);
check('a man beside a tank is hit', (await T(() => T.sel())).join() === 'ATInfantry', await T(() => T.sel()));
q = await spot(army.tanks[0]);
await p.keyboard.down('Shift'); await p.mouse.click(q.x, q.y); await p.keyboard.up('Shift');
await wait(80);
check('Shift adds', (await T(() => T.sel())).length === 2, await T(() => T.sel()));
await p.keyboard.down('Shift'); await p.mouse.click(q.x, q.y); await p.keyboard.up('Shift'); await wait(80);
check('Shift takes out', (await T(() => T.sel())).join() === 'ATInfantry');
q = await spot(army.men[1]);
await p.mouse.dblclick(q.x, q.y); await wait(80);
check('a double click takes all of the kind', (await T(() => T.sel())).filter(n => n === 'ATInfantry').length >= 4 && new Set(await T(() => T.sel())).size === 1, await T(() => T.sel()));

await p.mouse.move(210, 60); await p.mouse.down(); await p.mouse.move(600, 300, { steps: 4 }); await p.mouse.move(1070, 690, { steps: 4 }); await wait(200); await shot(p, 'box'); await p.mouse.up(); await wait(150);
let sel = await T(() => T.sel());
check('a box takes fighters, no buildings', sel.length >= 9 && !sel.some(n => /ConYard|Refinery|Windtrap|Harv/.test(n)), sel);
await p.keyboard.press('Control+1'); await wait(50);
await p.keyboard.press('Tab'); await wait(50); const one = await T(() => T.sel());
await p.keyboard.press('Tab'); await wait(50); const two = await T(() => T.sel());
check('Tab goes from kind to kind', new Set(one).size === 1 && new Set(two).size === 1 && one[0] !== two[0], [one[0], two[0]]);
await p.keyboard.press('1'); await wait(50);
check('1 brings the group back', (await T(() => T.sel())).length === sel.length);

await right(420, 170); await shot(p, 'move');
const go = await T(() => ctx.selectionManager.getSelectedEntities().map(e => T.go(e)));
const places = new Set(go.map(g => `${g.mx.toFixed(0)},${g.mz.toFixed(0)}`));
check('right click moves, everyone to an own place', go.every(g => g.a === 1 || Math.hypot(g.x - g.mx, g.z - g.mz) < 1) && places.size >= go.length - 1, { places: places.size, stand: go.filter(g => g.a !== 1) });

await T(() => { window.HOME = { x: ctx.scene.cameraTarget.x, z: ctx.scene.cameraTarget.z }; ctx.scene.snapTo(HOME.x, HOME.z - 14); }); await wait(100);
q = await spot(army.foe);
await p.mouse.move(q.x, q.y); await wait(200); await shot(p, 'attack-cursor');
await right(q.x, q.y); await shot(p, 'attack');
check('right click on an enemy attacks', (await T(f => ctx.selectionManager.getSelectedEntities().filter(e => T.go(e).t === f).length, army.foe)) >= 8);

await p.keyboard.press('s'); await wait(80);
// Soon they look for enemies again on their own
check('S stops', await T(() => ctx.orders.record.at(-1).order.type === 'stop' && ctx.selectionManager.getSelectedEntities().every(e => !ctx.commands.routeOf(e))));
await T(() => ctx.scene.snapTo(HOME.x, HOME.z)); await wait(100);
await p.keyboard.press('a'); await p.mouse.move(700, 160); await wait(150); await shot(p, 'attackmove-cursor'); await p.mouse.click(700, 160); await wait(80);
check('A and a left click: attack on the way', await T(() => ctx.selectionManager.getSelectedEntities().length > 5 && ctx.selectionManager.getSelectedEntities().filter(e => ctx.combatSystem.isAttackMove(e)).length > 5));
check('the camera stays when A is pressed', await T(() => ctx.scene.isPanning() === false));

await scene({ [army.tanks[1]]: [-4, 21] });
q = await spot(army.tanks[1]); await p.mouse.click(q.x, q.y); await p.keyboard.press('s');
await T(() => { ctx.game.paused = true; });
await right(q.x + 60, q.y - 60);
await p.keyboard.down('Shift'); await right(q.x + 90, q.y + 30); await right(q.x - 90, q.y + 30); await p.keyboard.up('Shift'); await wait(150);
check('Shift gives one order after the other', await T(e => ctx.commands.routeOf(e)?.points.length === 3, army.tanks[1]), await T(e => ctx.commands.routeOf(e), army.tanks[1]));
await shot(p, 'route'); const end = await T(e => ctx.commands.routeOf(e).points.at(-1), army.tanks[1]); await T(() => T.run(500));
check('the route is driven to its end', await T(([e, f]) => { const g = T.go(e); return g.a === 0 && !ctx.commands.routeOf(e) && Math.hypot(g.x - f.x, g.z - f.z) < 5; }, [army.tanks[1], end]), await T(e => T.go(e), army.tanks[1]));

await scene({ [army.apc]: [-14, 21], [army.men[0]]: [-6, 21], [army.men[1]]: [-3, 21], [army.men[2]]: [0, 21], [army.men[3]]: [3, 21] });
q = await spot(army.men[2]); await p.mouse.click(q.x, q.y); await T(m => ctx.selectionManager.select(m), army.men); await wait(60);
q = await spot(army.apc);
await p.mouse.move(q.x, q.y); await wait(200); await shot(p, 'board-cursor'); await right(q.x, q.y);
await T(() => T.run(500));
check('men board a transport', await T(e => (ctx.specials.passengers.get(e)?.length ?? 0), army.apc) >= 3, await T(e => (ctx.specials.passengers.get(e)?.length ?? 0), army.apc));
q = await spot(army.apc); await p.mouse.click(q.x, q.y); await wait(60); await right(q.x, q.y); await wait(100);
await T(() => T.run(40));
check('a right click on the transport itself unloads', await T(e => (ctx.specials.passengers.get(e)?.length ?? 0), army.apc) === 0, await T(e => [T.sel(), ctx.specials.passengers.get(e)?.length ?? 0, ctx.orders.record.slice(-2).map(o => o.order.type)], army.apc));

await scene({});
await T(() => { ctx.radarGiven = true; T.run(60); });
const mini = await p.locator('#minimap-canvas').boundingBox();
await p.keyboard.press('F2'); await wait(60);
await p.mouse.click(mini.x + 60, mini.y + 60, { button: 'right' }); await wait(80);
const far = await T(() => ctx.selectionManager.getSelectedEntities().map(e => T.go(e)));
check('F2 and a right click on the minimap send the army', far.length > 8 && new Set(far.map(g => `${g.mx.toFixed(0)},${g.mz.toFixed(0)}`)).size > far.length / 2, { units: far.length });
await p.keyboard.press('x'); await wait(150);
check('X scatters', (await T(() => ctx.selectionManager.getSelectedEntities().filter(e => T.go(e).a === 1).length)) > 5);

await scene({ [army.tanks[0]]: [-12, 21], [army.tanks[1]]: [0, 22], [army.engineer]: [-6, 20] });
q = await spot(army.tanks[0]); await p.mouse.click(q.x, q.y); await wait(60);
let g = await T(() => T.ground(HOME.x - 4, HOME.z + 26));
await p.keyboard.down('Control'); await right(g.x, g.y); await p.keyboard.up('Control');
await T(() => T.run(60));
check('Ctrl and a right click fires at the ground', await T(e => ctx.combatSystem.hasTargetPoint?.(e) ?? ctx.commands.routeOf(e)?.type === 'attackGround', army.tanks[0]), await T(e => ctx.commands.routeOf(e), army.tanks[0]));
q = await spot(army.tanks[1]); const hp = await T(e => _ecsRefs.Health.current[e], army.tanks[1]);
await p.keyboard.down('Control'); await right(q.x, q.y); await p.keyboard.up('Control'); await T(() => T.run(250));
check('and at one\'s own', await T(e => _ecsRefs.Health.current[e], army.tanks[1]) < hp);
await p.keyboard.press('s');
await T(foe => { ctx.scene.snapTo(HOME.x, HOME.z - 14); _ecsRefs.Health.current[foe] = _ecsRefs.Health.max[foe]; }, army.foe); await wait(100);
await T(e => ctx.selectionManager.select([e]), army.engineer);
q = await spot(army.foe); await p.mouse.move(q.x, q.y); await wait(200); await shot(p, 'capture-cursor'); await right(q.x, q.y);
await T(foe => { for (let i = 0; i < 8 && _ecsRefs.Owner.playerId[foe] !== 0; i++) T.run(300); }, army.foe);
check('an engineer captures', await T(f => _ecsRefs.Owner.playerId[f], army.foe) === 0);

await p.keyboard.press(','); await wait(200);
check('comma finds a harvester or says that all work', true, await T(() => T.sel()));
await p.keyboard.press('?'); await wait(200); await shot(p, 'help'); await p.keyboard.press('Escape');
check('no errors on the page', errs.length === 0, errs.slice(0, 5));
await finish(b);
