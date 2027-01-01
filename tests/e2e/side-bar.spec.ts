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
