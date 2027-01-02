import { expect, test, type Page } from '@playwright/test';
import { boxOf } from './helpers/boxOf';

// Some of these tests put work into the worker of the rules, which the page's rules for programs forbid
test.use({ bypassCSP: true });

/** Mouse and keys in one battle, as a player uses them: panel, side bar, radar. */
let page: Page;
const inGame = <R>(f: (ctx: any) => R) => page.evaluate(`(${f})(window.ctx)`) as Promise<R>;
/** Runs where the rules are. What it changes there the page hears with the next step. */
const inRules = <R>(f: (rules: any) => R) => page.evaluate(`window.inRules(${f})`) as Promise<R>;
const queue = () => inGame(ctx => ctx.productionSystem.getQueue(0, true).map((q: any) => q.typeName));
const money = () => inGame(ctx => ctx.harvestSystem.getSolaris(0));
/** ms in which Esc opens no menu after something was let go */
const LET_GO = 1600;
const chosen = () => inGame(ctx => ctx.selectionManager.getSelectedEntities().length);
const isStopped = () => inGame(ctx => ctx.game.isPaused());
const chooseYard = () => inGame(ctx => {
  const { buildingQuery, Owner } = (window as any)._ecsRefs;
  const yard = [...buildingQuery(ctx.game.getWorld())].find(e => Owner.playerId[e] === 0 && ctx.commands.isYard(e));
  ctx.selectionManager.select([yard]);
});

test.describe.configure({ mode: 'serial' });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  // Messages go after four seconds, and a processor draws the rich look more slowly than that allows
  await page.addInitScript(() => localStorage.setItem('ebfd_look', 'original'));
  await page.goto('/?ui=2d&skirmish=AT,M25,HK:easy&seed=7');
  await page.waitForFunction(() => (window as any).game?.getTickCount() > 5, null, { timeout: 250_000 });
  await page.locator('#loading-screen').waitFor({ state: 'hidden' });
  // The view comes down from above first, and on a busy machine it takes its time
  await page.waitForFunction(() => !(window as any).ctx.scene.swoop);
});
test.afterAll(() => page.close());

test('Sell and Sure count however long the button is held', async () => {
  await chooseYard();
  await inGame(ctx => { ctx.sold = []; const give = ctx.orders.give.bind(ctx.orders); ctx.orders.give = (order: any, player: any) => { if (order.type === 'sell') ctx.sold.push(order.eids); else give(order, player); }; });
  const sell = page.locator('#selection-info [data-act="sell"]');
  const press = async () => {
    const box = (await sell.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 8);
    await page.mouse.down();
    // The panel looks five times a second whether something has changed
    await page.waitForTimeout(450);
    await page.mouse.up();
  };
  // "Sure?" waits three seconds, in which a busy machine may not get round to the second press
  await expect(async () => {
    await press();
    await expect(sell).toContainText('Sure', { timeout: 1000 });
    await press();
    expect(await inGame(ctx => ctx.sold.length)).toBe(1);
  }).toPass({ timeout: 60_000 });
  await page.keyboard.press('Escape');
});

test('Esc lets go of the chosen units before it opens the menu, and behind the menu the letters build nothing', async () => {
  await chooseYard();
  await page.keyboard.press('Escape');
  expect([await chosen(), await isStopped()]).toEqual([0, false]);
  // Meant for units that fell the moment before
  await page.keyboard.press('Escape');
  expect(await isStopped()).toBe(false);
  await page.waitForTimeout(LET_GO);
  await page.keyboard.press('Escape');
  await expect.poll(isStopped).toBe(true);
  await page.keyboard.press('q');
  await page.keyboard.press('Escape');
  await expect.poll(isStopped).toBe(false);
  await page.keyboard.press('q');
  await expect.poll(queue).toHaveLength(1);
});

test('a right click on the side bar takes back what is being built, then what is finished, for its money', async () => {
  const tile = page.locator('#sidebar .tile[data-type="ATSmWindtrap"]');
  await tile.click({ button: 'right' });
  await expect.poll(queue).toHaveLength(0);
  await page.evaluate(() => (window as any).inRules(({ events }: any) => { events.emit('production:complete', { unitType: 'ATSmWindtrap', owner: 0, buildingId: 0, isBuilding: true }); }));
  await expect(tile).toContainText('PLACE');
  const before = await money();
  await tile.click({ button: 'right' });
  await expect(tile).not.toContainText('PLACE');
  await expect.poll(money).toBeGreaterThan(before);
});

// The building hung in the middle of the screen until the mouse moved, and the name of what the pointer had rested on stayed on the picture
test('a building that is taken with its key hangs under the pointer at once, and no name stays there', async () => {
  const yard = await inGame(ctx => {
    ctx.game.pause();
    const { buildingQuery, Owner, Position } = (window as any)._ecsRefs, c = ctx.scene, at = c.cameraTarget.clone();
    const eid = [...buildingQuery(ctx.game.getWorld())].find(e => Owner.playerId[e] === 0 && ctx.commands.isYard(e));
    c.snapTo(Position.x[eid] + 8, Position.z[eid]);
    at.set(Position.x[eid], ctx.terrain.getHeightAt(Position.x[eid], Position.z[eid]), Position.z[eid]).project(c.camera);
    return { x: (at.x + 1) / 2 * innerWidth, y: (1 - at.y) / 2 * innerHeight, wx: Position.x[eid], wz: Position.z[eid] };
  });
  const tip = page.locator('#tooltip .line b', { hasText: 'Con. Yard' });
  // A busy machine draws a picture in seconds, and a pointer must rest before it is told a name
  await expect(async () => { await page.mouse.move(yard.x + 1, yard.y); await page.mouse.move(yard.x, yard.y); await expect(tip).toBeVisible({ timeout: 6000 }); }).toPass({ timeout: 40_000 });
  await inGame(ctx => { ctx.finishedBuildings[0].push('ATBarracks'); });
  await page.keyboard.press('b');
  const { x, z } = await inGame(ctx => ctx.buildingPlacement.held);
  expect(Math.hypot(x - yard.wx, z - yard.wz)).toBeLessThan(3);
  await expect(tip).toBeHidden({ timeout: 20_000 });
  await page.keyboard.press('Escape');
  await inGame(ctx => { ctx.finishedBuildings[0].length = 0; ctx.game.pause(); });
});

test('a click that comes with the jump of the mouse places the building as soon as it is seen there', async () => {
  await page.mouse.move(640, 200);
  await inRules(({ ctx }) => { (ctx.finishedBuildings[0] ??= []).push('ATBarracks'); });
  await expect.poll(() => inGame(ctx => ctx.finishedBuildings[0]?.length)).toBe(1);
  await inGame(ctx => {
    const { buildingQuery, Owner, Position } = (window as any)._ecsRefs;
    const yard = [...buildingQuery(ctx.game.getWorld())].find(e => Owner.playerId[e] === 0 && ctx.commands.isYard(e));
    ctx.game.pause();
    ctx.scene.snapTo(Position.x[yard], Position.z[yard]);
  });
  // A point of the window means another place once the view has been drawn there
  const drawn = () => page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await drawn();
  const spot = await inGame(ctx => {
    const { buildingPlacement: hand } = ctx;
    hand.take('ATBarracks');
    // Not quite where it has room, but beside it
    let found = null;
    for (let y = 120; y < 600 && !found; y += 7) for (let x = 250; x < 850 && !found; x += 7) { hand.point({ x, y }); if (hand.at.fits && !hand.isWanted && !hand.isAside) found = { x, y }; }
    hand.point({ x: 640, y: 200 });
    return found;
  });
  expect(spot).not.toBeNull();
  await drawn();
  await Promise.all([page.mouse.move(spot!.x, spot!.y), page.mouse.down(), page.mouse.up()]);
  await expect.poll(() => inGame(ctx => ctx.buildingPlacement.isActive()), { timeout: 40_000 }).toBe(false);
  await inGame(ctx => ctx.game.pause());
  await expect.poll(() => inGame(ctx => ctx.finishedBuildings[0].length), { timeout: 40_000 }).toBe(0);
});

test('the dark radar leads home and nowhere else', async () => {
  const view = () => inGame(ctx => { const { x, z } = ctx.scene.getCameraTarget(); return [x, z]; });
  await page.keyboard.press('h');
  // On a busy machine the view takes its time to get there
  for (let last = [0, 0], now = await view(); Math.hypot(now[0] - last[0], now[1] - last[1]) > 0.5; now = await view()) { last = now; await page.waitForTimeout(1200); }
  const before = await view(), radar = (await page.locator('#minimap-canvas').boundingBox())!;
  await page.mouse.click(radar.x + radar.width * 0.35, radar.y + radar.height * 0.35);
  await page.waitForTimeout(1200);
  const after = await view();
  expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeLessThan(3);
});

test('the hint of a button goes with the pointer, also when the side bar was drawn anew meanwhile', async () => {
  const box = (await page.locator('#sidebar [data-type="ATBarracks"]').boundingBox())!, hint = page.locator('#tooltip', { hasText: 'Barracks' });
  await page.mouse.move(box.x + 20, box.y + 20);
  await expect(hint).toBeVisible();
  const at = (await hint.boundingBox())!;
  expect(at.x + at.width).toBeLessThanOrEqual((await page.locator('#sidebar').boundingBox())!.x + 1);
  await page.mouse.move(640, 400);
  await expect(hint).toBeHidden();
});

// With the view diagonal to the map it went off at a right angle
test('the ground goes with the mouse that drags it, and stays under the one that zooms', async () => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await inGame(ctx => { ctx.scene.setRotation(Math.PI * 0.25); ctx.scene.snapTo(120, 120); ctx.scene.updateCameraPosition(); });
  const under = ([x, y]: number[]) => page.evaluate(([px, py]) => { const at = (window as any).ctx.scene.screenToWorld(px, py); return [at.x, at.z]; }, [x, y]);
  const far = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const held = await under([500, 300]);
  await page.mouse.move(500, 300);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(640, 300, { steps: 5 });
  await page.mouse.move(640, 400, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  // The view rises and falls with the ground, so not to the hair; at a right angle it was 40 off
  expect(far(held, await under([640, 400]))).toBeLessThan(8);
  const before = await under([640, 400]);
  await page.mouse.wheel(0, 300);
  await expect.poll(async () => far(before, await under([640, 400]))).toBeLessThan(4);
  await inGame(ctx => ctx.scene.straighten());
});

// Two players drew a box over their army and nothing was chosen: it had begun on a line of the news
test('a box that begins on a message chooses the units in it', async () => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await inGame(ctx => {
    const { unitQuery, Owner, Position } = (window as any)._ecsRefs, [man] = [...unitQuery(ctx.game.getWorld())].filter(e => Owner.playerId[e] === 0 && Position.x[e] >= 0);
    ctx.scene.snapTo(Position.x[man], Position.z[man]);
    ctx.selectionManager.clear();
    ctx.selectionPanel.feed.tell({ text: 'A long enough message to begin on', go() {} });
  });
  const line = (await page.locator('#messages .msg', { hasText: 'begin on' }).boundingBox())!;
  await page.mouse.move(line.x + 60, line.y + 8);
  await page.mouse.down();
  await page.mouse.move(600, 400, { steps: 4 });
  await page.mouse.move(930, 680, { steps: 4 });
  await page.mouse.up();
  expect(await chosen()).toBeGreaterThan(0);
  await inGame(ctx => ctx.selectionManager.clear());
});

test('a box takes no buildings, and says whom it left out of an army', async () => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const at = await inGame(ctx => {
    const { buildingQuery, Owner, Position } = (window as any)._ecsRefs;
    const trap = [...buildingQuery(ctx.game.getWorld())].find(e => Owner.playerId[e] === 0 && ctx.commands.buildingDef(e).powerGenerated > 0);
    ctx.selectionManager.clear();
    ctx.scene.snapTo(Position.x[trap], Position.z[trap]);
    return ctx.picker.toScreen(trap);
  });
  const box = async () => {
    await page.mouse.move(at.x - 45, at.y - 45);
    await page.mouse.down();
    await page.mouse.move(at.x + 45, at.y + 45, { steps: 5 });
    await page.mouse.up();
  };
  await box();
  const kinds = () => inGame(ctx => ctx.selectionManager.getSelectedEntities().map((e: number) => ctx.commands.buildingDef(e)?.name ?? ctx.commands.unitDef(e)?.name));
  expect((await kinds()).filter((name: string) => /Windtrap/.test(name))).toEqual([]);
  const men: number[] = await inRules(({ ctx }) => ['ATInfantry', 'ATEngineer', 'ATEngineer'].map(name => ctx.spawnUnit(ctx.game.getWorld(), name, 0, 40, 40)));
  await expect.poll(() => page.evaluate(men => men.every(eid => (window as any)._ecsRefs.Health.current[eid] > 0), men)).toBe(true);
  const told = await page.evaluate(([taken, ...left]) => {
    const { ctx } = window as any, lines: string[] = [], say = ctx.selectionPanel.addMessage.bind(ctx.selectionPanel);
    ctx.selectionPanel.addMessage = (text: string, color?: string) => { lines.push(text); say(text, color); };
    ctx.selectionManager.selectBox({ army: [taken], others: left });
    return lines;
  }, men);
  expect(told).toEqual(['Without 2 Engineers: click them to take them']);
  await inGame(ctx => ctx.selectionManager.clear());
});

test('a Shift box adds the engineer who is not chosen yet to the tank and the engineers who are', async () => {
  const units: number[] = await inRules(({ ctx }) => ['ATMongoose', 'ATEngineer', 'ATEngineer', 'ATEngineer'].map(name => ctx.spawnUnit(ctx.game.getWorld(), name, 0, 40, 40)));
  await expect.poll(() => page.evaluate(units => units.every(eid => (window as any)._ecsRefs.Health.current[eid] > 0), units)).toBe(true);
  const sizes = await page.evaluate(([tank, ...others]) => {
    const { ctx } = window as any, { selectionManager: selection } = ctx, size = () => selection.getSelectedEntities().length;
    const army = [tank], lines: string[] = [], say = ctx.selectionPanel.addMessage.bind(ctx.selectionPanel);
    ctx.selectionPanel.addMessage = (text: string, color?: string) => { lines.push(text); say(text, color); };
    selection.select([...army, ...others.slice(0, 2)]);
    selection.selectBox({ army, others }, true);
    const added = size();
    selection.selectBox({ army, others }, true); // all of them are chosen: they go out
    return [added, size(), ...lines];
  }, units);
  expect(sizes).toEqual([4, 0]);
});

test('a place where a building cannot stand is refused with the reason among the messages', async () => {
  const told = await inGame(ctx => {
    const lines: string[] = [], say = ctx.selectionPanel.addMessage.bind(ctx.selectionPanel), { buildingPlacement: hand, scene } = ctx, real = scene.screenToWorld.bind(scene);
    ctx.selectionPanel.addMessage = (text: string, color?: string) => { lines.push(text); say(text, color); };
    (ctx.finishedBuildings[0] ??= []).push('ATBarracks');
    hand.takeNext();
    scene.screenToWorld = () => ({ x: ctx.terrain.getMapWidth() * 2 - 6, y: 0, z: ctx.terrain.getMapHeight() * 2 - 6 });
    hand.press(5, 5);
    scene.screenToWorld = real;
    const isHeld = hand.isActive();
    hand.layAside();
    ctx.finishedBuildings[0].splice(ctx.finishedBuildings[0].indexOf('ATBarracks'), 1);
    return [isHeld, ...lines];
  });
  expect(told).toEqual([true, 'Barracks: too far from your base']);
});

// For half a second after a message had gone the whole corner swallowed the mouse, also where no line had been
test('beside the messages the ground takes the mouse, also when one of them has just gone', async () => {
  const hit = await inGame(ctx => {
    const { feed } = ctx.selectionPanel;
    feed.hold('long', { text: 'A line that is much longer than the one below it, as some are', go() {} });
    feed.hold('short', { text: 'Short', go() {} });
    const [long, short] = [...document.querySelectorAll('#states .msg')].slice(-2).map(line => line.getBoundingClientRect());
    feed.hold('long', null);
    const at = [[long.left + 5, short.top + 5], [long.right - 5, short.top + 5]].map(([x, y]) => document.elementFromPoint(x, y)?.id);
    feed.hold('short', null);
    return at;
  });
  expect(hit[0]).not.toBe('game-canvas');
  expect(hit[1]).toBe('game-canvas');
});

// A message that came or went moved the signs by one to three lines. The tap at one hit the ground, and the whole army marched there
for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test(`what one presses at the top left does not send the army away, ${size.width} x ${size.height}`, async () => {
    await page.setViewportSize(size);
    const press = async ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => page.mouse.click(x + width / 2, y + height / 2, { button: 'right' });
    await inGame(ctx => {
      ctx.pushGameEvent(40, 60, 'death');
      ctx.selectionManager.selectArmy();
      ctx.given = [];
      ctx.orders.give = (order: any) => ctx.given.push(order.type);
    });
    const sign = page.locator('#alerts .jump').first(), at = (await sign.boundingBox())!;
    await inGame(ctx => {
      const { feed } = ctx.selectionPanel;
      feed.hold('a', { text: 'Stands above' });
      feed.hold('b', { text: 'Stands as long as it is so' });
      feed.tell({ text: 'Happened', go() {} });
      for (const [x, type] of [[90, 'attack'], [140, 'worm'], [190, 'storm'], [240, 'attack']]) ctx.pushGameEvent(x, 60, type);
    });
    expect(await sign.boundingBox()).toEqual(at);
    await press(at);
    // The line goes up when the one above it is over, just as one presses
    const line = (await page.locator('#messages .msg', { hasText: 'Happened' }).boundingBox())!;
    const hit = await page.evaluate(({ x, y }) => {
      (window as any).ctx.selectionPanel.feed.hold('a', null);
      return document.elementFromPoint(x, y)?.id;
    }, { x: line.x + 5, y: line.y + line.height - 2 });
    expect(hit).not.toBe('game-canvas');
    await inGame(ctx => ctx.selectionPanel.feed.hold('b', null));
    expect(await inGame(ctx => ctx.given)).toEqual([]);
  });
}
