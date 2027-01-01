import { expect, test, type Page } from '@playwright/test';

/** Mouse and keys in one battle, as a player uses them: panel, side bar, radar. */
let page: Page;
const inGame = <R>(f: (ctx: any) => R) => page.evaluate(`(${f})(window.ctx)`) as Promise<R>;
const queue = () => inGame(ctx => ctx.productionSystem.getQueue(0, true).map((q: any) => q.typeName));
const money = () => inGame(ctx => ctx.harvestSystem.getSolaris(0));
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
  await page.goto('/?ui=2d&skirmish=AT,M25,HK:easy&seed=7');
  await page.waitForFunction(() => (window as any).game?.getTickCount() > 5, null, { timeout: 250_000 });
  await page.locator('#loading-screen').waitFor({ state: 'hidden' });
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
  await press();
  await expect(sell).toContainText('Sure');
  await press();
  expect(await inGame(ctx => ctx.sold.length)).toBe(1);
  await page.keyboard.press('Escape');
});

test('Esc lets go of the chosen units before it opens the menu, and behind the menu the letters build nothing', async () => {
  await chooseYard();
  await page.keyboard.press('Escape');
  expect([await chosen(), await isStopped()]).toEqual([0, false]);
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
  await inGame(ctx => { (window as any)._eventBus.emit('production:complete', { unitType: 'ATSmWindtrap', owner: 0, buildingId: 0, isBuilding: true }); });
  await expect(tile).toContainText('PLACE');
  const before = await money();
  await tile.click({ button: 'right' });
  await expect(tile).not.toContainText('PLACE');
  await expect.poll(money).toBeGreaterThan(before);
});

test('the dark radar takes no click', async () => {
  const view = () => inGame(ctx => { const { x, z } = ctx.scene.getCameraTarget(); return [x, z]; });
  const before = await view(), radar = (await page.locator('#minimap-canvas').boundingBox())!;
  await page.mouse.click(radar.x + radar.width * 0.35, radar.y + radar.height * 0.35);
  await page.waitForTimeout(800);
  expect(await view()).toEqual(before);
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
