/**
 * Is a battle that was saved, loaded, left and gone back to still the same game? It is played in a page with orders all the time, and
 * between them comes what players do: F5 and F8, a reload, orders in a pause and a page that is left in it, the way over the main menu. At the end Node plays all orders again from the
 * beginning: each check number has to be the same.
 *   PORT=8080 node tools/play/keeping.mjs [address]       address: what follows the ? in the page's address
 */
import { launch } from './browser.mjs';
import { resolve } from 'node:path';
import { loadBattleCode, root } from '../battle/bundle.mjs';

const [address = 'skirmish=AT,M29,HK:hard,OR:normal&seed=7&money=20000'] = process.argv.slice(2);
const print = console.log.bind(console), base = `http://localhost:${process.env.PORT ?? 8080}/`;
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
// The opening film has been seen
await page.addInitScript(() => { localStorage.setItem('ebfd_films_seen', '["intro","houseChosen:AT","houseChosen:HK","houseChosen:OR"]'); });
const errors = [];
page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 400)); });
page.on('pageerror', error => errors.push(String(error.stack ?? error).slice(0, 400)));
let bad = 0;
const check = (what, isRight, more = '') => { if (!isRight) bad++; print(`${isRight ? 'ok  ' : 'BAD '} ${what} ${more}`); };

/** A loaded battle stands still until somebody has looked where he is. */
const standsStill = () => page.waitForFunction(() => window.game?.getTickCount() > 0 && !document.getElementById('loading-screen') && window.game.isPaused(), undefined, { timeout: 120_000 });
/** Waits until the battle is there, and lets somebody play. */
async function begin(isLoaded = true) {
  if (isLoaded) await standsStill();
  else await page.waitForFunction(() => window.game?.getTickCount() > 0 && !document.getElementById('loading-screen'), undefined, { timeout: 120_000 });
  return page.evaluate(() => {
    const { ctx, game, _ecsRefs: { unitQuery, buildingQuery, Owner, Health, Position } } = window, first = game.getTickCount(), any = list => list[Math.floor(Math.random() * list.length)];
    ctx.scene.renderer.render = () => {};
    game.setSpeed(3);
    if (game.isPaused()) game.pause();
    setInterval(() => {
      if (game.isPaused()) return;
      const world = game.getWorld(), isMine = eid => Owner.playerId[eid] === 0 && Health.current[eid] > 0 && Position.x[eid] >= 0;
      const some = unitQuery(world).filter(eid => isMine(eid) && Math.random() < 0.5), place = () => ({ x: Math.random() * ctx.terrain.getMapWidth() * 2, z: Math.random() * ctx.terrain.getMapHeight() * 2 });
      if (some.length) ctx.orders.give({ type: any(['move', 'attackMove', 'patrol']), eids: some, ...place() });
      const isBuilding = Math.random() < 0.5, rules = isBuilding ? ctx.gameRules.buildings : ctx.gameRules.units, can = [...rules.keys()].filter(name => ctx.productionSystem.canBuild(0, name, isBuilding));
      if (can.length) ctx.orders.give({ type: 'build', name: any(can) });
      const waits = ctx.finishedBuildings[0]?.[0], home = buildingQuery(world).find(isMine);
      if (!waits || home === undefined) return;
      const at = ctx.buildingGrid.findSite(ctx.gameRules.buildings.get(waits), Position.x[home], Position.z[home], 0);
      ctx.orders.give(at ? { type: 'place', name: waits, ...at } : { type: 'giveBack', name: waits });
    }, 150);
    return first;
  });
}
const tick = () => page.evaluate(() => window.game.getTickCount());
const playTo = step => page.waitForFunction(step => window.game.getTickCount() >= step, step, { timeout: 300_000, polling: 100 });

await page.goto(`${base}?ui=2d&${address}`);
await begin(false);
await playTo(900);
await page.keyboard.press('F5');
const saved = await tick();
await page.waitForFunction(() => document.body.innerText.includes('Game saved'), undefined, { timeout: 20_000 });
await playTo(1500);
// Not waited for: who loads leaves a page
await page.evaluate(() => { window.isOld = true; });
await page.keyboard.press('F8');
await page.waitForFunction(() => !window.isOld && window.game?.getTickCount() > 0, undefined, { timeout: 120_000 });
let first = await begin();
check('F8 goes back to where F5 was pressed', Math.abs(first - saved) < 60, `${saved} ${first}`);

for (const stay of [300, 800]) {
  await playTo(first + stay);
  await page.evaluate(() => { window.addEventListener('pagehide', () => sessionStorage.setItem('left', String(window.game.getTickCount()))); });
  await page.reload();
  first = await begin();
  const left = Number(await page.evaluate(() => sessionStorage.getItem('left')));
  check('a reload goes on where the page was left', first >= left && first < left + 60, `${left} ${first}`);
}

await playTo(first + 200);
/** What is being built or waits for it */
const queue = () => page.evaluate(() => window.ctx.productionSystem.getQueue(0, true).map(({ typeName }) => typeName).join());
const paused = await page.evaluate(async () => {
  const { ctx, game } = window;
  game.pause();
  // The picture comes to rest at the last step that is done
  await new Promise(done => setTimeout(done, 500));
  const length = () => ctx.productionSystem.getQueue(0, true).length, before = length(), step = game.getTickCount(), began = performance.now();
  // The player above has filled the line: the last three are not wanted any more. In a mission without a yard there is none
  const record = ctx.orders.record.length, many = Math.min(3, before), own = window._ecsRefs.unitQuery(game.getWorld()).filter(eid => window._ecsRefs.Owner.playerId[eid] === 0);
  for (let i = 1; i <= many; i++) ctx.orders.give({ type: 'takeBack', index: before - i, name: ctx.productionSystem.getQueue(0, true)[before - i].typeName });
  for (let i = many; i < 3; i++) ctx.orders.give({ type: 'stop', eids: own });
  while (ctx.orders.record.length < record + 3 && performance.now() - began < 5000) await new Promise(done => setTimeout(done, 5));
  const took = performance.now() - began;
  await new Promise(done => setTimeout(done, 500));
  return { orders: ctx.orders.record.length - record, many, fewer: before - length(), took, steps: game.getTickCount() - step, waiting: ctx.orders.pending.length };
});
check('orders in a pause are carried out at once, and no step goes by', paused.orders === 3 && paused.fewer === paused.many && paused.steps === 1 && paused.waiting === 0, JSON.stringify(paused));
const waited = await queue();
await page.evaluate(() => { window.isOld = true; });
await page.reload();
await page.waitForFunction(() => !window.isOld, undefined, { timeout: 120_000 });
await standsStill();
// What was on its way when the page went is ordered again in the first moment
await page.waitForTimeout(500);
check('they are kept when the page is left in the pause', await queue() === waited, waited);
first = await begin();
await playTo(first + 200);
await page.keyboard.press('Escape');
await page.getByRole('button', { name: 'Main menu' }).click();
await page.locator('[data-page=home]').waitFor({ timeout: 90_000 });
const before = first;
await page.getByRole('button', { name: 'Back to the battle' }).first().click();
first = await begin();
check('the main menu leads back to the battle', first >= before + 200, `${first}`);
await playTo(first + 400);

const replay = await page.evaluate(async () => JSON.parse(await window.debug.replay()));
await browser.close();
const { startBattle, step, loadGameTexts } = await loadBattleCode(resolve(root, 'tools/battle/person.ts'));
if (replay.setup.battle) await loadGameTexts?.();
const ctx = await startBattle(root, { ...replay.setup, savedGame: null });
ctx.orders.play(replay.orders);
while (ctx.game.getTickCount() < replay.steps) step(ctx);
const seen = new Map(ctx.checks), differs = replay.checks.find(([step, hash]) => seen.get(step) !== hash);
check('all of it was one game', !differs, `${replay.checks.length} checks, ${replay.orders.length} orders${differs ? `, other from step ${differs[0]} on` : ''}`);
check('nothing failed', errors.length === 0, [...new Set(errors)].join('\n'));
process.exit(bad ? 1 : 0);
