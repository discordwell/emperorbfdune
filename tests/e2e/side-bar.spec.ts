import { expect, test } from '@playwright/test';

test('a click on a build button counts although the side bar is drawn anew twice a second', async ({ page }) => {
  await page.goto('/?ui=2d&skirmish=AT,M25,HK:easy&seed=7');
  await page.waitForFunction(() => (window as any).game?.getTickCount() > 5, null, { timeout: 100_000 });
  await page.locator('#loading-screen').waitFor({ state: 'hidden' });
  const box = (await page.locator('#sidebar button', { hasText: 'Windtrap' }).boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window as any).ctx.productionSystem.getQueue(0, true).length)).toBe(1);
});

test('the tabs stay where they are when a starport comes and goes', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/?ui=2d&skirmish=AT,M25,HK:easy&seed=7');
  await page.waitForFunction(() => (window as any).game?.getTickCount() > 5, null, { timeout: 100_000 });
  await page.locator('#loading-screen').waitFor({ state: 'hidden' });
  const tab = page.locator('.tab[data-tab="Starport"]');
  const places = () => page.evaluate(() => [...document.querySelectorAll('.tab')].map(node => { const { x, y } = node.getBoundingClientRect(); return [x, y]; }));
  const before = await places();
  expect(before).toHaveLength(5);
  await expect(tab).toHaveClass(/off/);
  const starport = await page.evaluate(() => { const at = (window as any).ctx.scene.getCameraTarget(); return (window as any).spawnBuilding('ATStarport', 0, at.x, at.z); });
  await expect(tab).not.toHaveClass(/off/);
  expect(await places()).toEqual(before);
  await page.evaluate(eid => (window as any).ctx.orders.give({ type: 'sell', eids: [eid] }), starport);
  await expect(tab).toHaveClass(/off/);
  expect(await places()).toEqual(before);
});
