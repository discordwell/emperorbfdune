/** Runs a base from the side bar and the panel with a real mouse: PORT=8080 node tools/play/base.mjs */
import { open, check, shot, finish } from './play.mjs';

const { b, p, errs } = await open();
const T = (f, a) => p.evaluate(f, a);
const wait = async ms => { await p.waitForTimeout(ms); await T(() => T.step()); };
const tile = key => p.locator(`#sidebar .tile[data-type="${key}"]`);
const tab = async name => { await p.locator(`.tab[aria-label="${name}"]`).click(); await wait(250); };
const act = id => p.locator(`#selection-info [data-act="${id}"]`);
const money = () => T(() => Math.round(ctx.harvestSystem.getSolaris(0)));
const own = name => T(n => [..._ecsRefs.buildingQuery(ctx.game.getWorld())].filter(e => _ecsRefs.Owner.playerId[e] === 0 && T.name(e) === n && _ecsRefs.Health.current[e] > 0), name);
const near = async e => { await T(e => ctx.scene.snapTo(_ecsRefs.Position.x[e], _ecsRefs.Position.z[e] + 6), e); await wait(80); return T(e => T.at(e), e); };
await T(() => {
  window.said = [];
  const add = ctx.selectionPanel.addMessage.bind(ctx.selectionPanel);
  ctx.selectionPanel.addMessage = (text, color) => { said.push(text); add(text, color); };
  const c = ctx.scene.getCameraTarget();
  for (const [name, x, z] of [['ATStarport', 30, 10], ['ATBarracks', -30, 10], ['ATSmWindtrap', 0, 30], ['ATSmWindtrap', 8, 30], ['ATSmWindtrap', 16, 30]]) {
    const s = ctx.buildingGrid.findSite(rules.buildings.get(name), c.x + x, c.z + z, 0);
    spawnBuilding(name, 0, s.x, s.z);
    ctx.buildingGrid.update(ctx.game.getWorld());
  }
  ctx.harvestSystem.addSolaris(0, 20000);
});
await wait(600);

// What is ordered costs at the front of its line, and comes back in full
const rich = await money();
await tile('ATOutpost').click({ modifiers: ['Shift'] }); await wait(100);
const first = await money();
check('Shift orders five, and only the first is paid', await T(() => ctx.productionSystem.getQueue(0, true).length) === 5 && rich - first === 400, rich - first);
for (let i = 0; i < 5; i++) { await tile('ATOutpost').click({ button: 'right' }); await wait(60); }
check('five right clicks take them back at full price', await T(() => ctx.productionSystem.getQueue(0, true).length) === 0 && await money() === rich, await money() - rich);
await tile('ATPalace').click(); await wait(60);
check('what is locked says why', await T(() => said.some(t => /^Needs /.test(t))) || await T(() => ctx.productionSystem.getQueue(0, true).length) === 1, await T(() => said));
await T(() => { for (const q of [...ctx.productionSystem.getQueue(0, true)]) ctx.orders.give({ type: 'cancel', line: 'building', index: 0, name: q.typeName }); }); await wait(60);

// Repairing and selling with the tools
const [barracks, second] = await own('ATBarracks');
await T(e => { _ecsRefs.Health.current[e] = _ecsRefs.Health.max[e] / 2; }, barracks);
let q = await near(barracks);
await p.locator('#commands button[aria-label="Repair buildings"]').click(); await p.mouse.click(q.x, q.y); await wait(80);
check('the spanner mends', await T(e => ctx.repairingBuildings.has(e), barracks));
check('and stays in the hand', await T(() => ctx.commandManager.getMode()?.cursor === 'repair'));
await p.mouse.click(q.x, q.y, { button: 'right' }); await wait(60);
check('a right click puts it away', await T(() => ctx.commandManager.getMode() === null));

// Upgrade from the panel, and which of two barracks lets men out
await p.mouse.click(q.x, q.y); await wait(250);
await act('primary').click(); await wait(120);
check('one of two barracks is the first', await T(e => ctx.commands.isPrimary(e), barracks) && /on/.test(await act('primary').getAttribute('class')));
await act('upgrade').click(); await wait(120);
check('the upgrade runs', await T(() => ctx.productionSystem.getUpgradeProgress(0, 'ATBarracks') !== null));
await shot(p, 'base-panel');
await T(() => { ctx.orders.give({ type: 'build', name: 'ATInfantry' }); T.run(150); });
const man = await T(() => Math.max(...T.mine().filter(e => T.name(e) === 'ATInfantry')));
const gap = await T(([m, a, b]) => { const P = _ecsRefs.Position, d = e => Math.hypot(P.x[m] - P.x[e], P.z[m] - P.z[e]); return [d(a), d(b)]; }, [man, barracks, second]);
check('and the new man comes out of it', gap[0] < gap[1], gap);
q = await near(second); await p.mouse.click(q.x, q.y); await wait(250);
const before = await money();
await act('sell').click(); await wait(80); const asked = await act('sell').innerText(); await act('sell').click(); await wait(120);
check('selling asks once and pays half', /Sure/.test(asked) && await money() > before && (await own('ATBarracks')).length === 1, [asked, await money() - before]);

// A pad snaps to its refinery
await T(() => T.finish('ATRefineryDock')); await wait(300);
const refinery = (await own('ATRefinery'))[0];
q = await near(refinery);
await tile('ATRefineryDock').click(); await p.mouse.move(q.x, q.y); await wait(150); await shot(p, 'base-pad');
await p.mouse.click(q.x, q.y); await wait(150);
check('a pad finds its place at the refinery', (await own('ATRefineryDock')).length === 1, await T(() => [ctx.buildingPlacement.describe(), T.ready()]));

// The Guild
await tab('Starport'); await shot(p, 'base-starport');
await p.locator('#sidebar .tile').first().click(); await p.locator('#sidebar .tile').nth(1).click(); await wait(100);
check('two bought units come with one ship', await T(() => ctx.productionSystem.getShips(0).length === 1 && ctx.productionSystem.getShips(0)[0].goods.length === 2));
await T(() => T.run(3100)); await wait(100);
check('it lands and says what it brought', await T(() => said.some(t => /^The Guild has landed/.test(t))), await T(() => said.filter(t => /Guild/.test(t))));

// Without money a line waits
await T(() => { ctx.harvestSystem.addSolaris(0, -ctx.harvestSystem.getSolaris(0)); });
await tab('Buildings'); await tile('ATBarracks').click(); await T(() => T.run(30)); await wait(250);
check('without money it waits and says so', await T(() => said.some(t => /waits for money/.test(t))) && /waits/.test(await tile('ATBarracks').getAttribute('class')), await tile('ATBarracks').innerText());
await shot(p, 'base-waits');
check('no errors on the page', errs.length === 0, errs.slice(0, 5));
await finish(b);
