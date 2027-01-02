import { expect, test } from '@playwright/test';
import { boxOf } from './helpers/boxOf';

test('a click on a build button counts although the side bar is drawn anew twice a second', async ({ page }) => {
  await page.goto('/?ui=2d&skirmish=AT,M25,HK:easy&seed=7');
  await page.waitForFunction(() => (window as any).game?.getTickCount() > 5, null, { timeout: 100_000 });
  await page.locator('#loading-screen').waitFor({ state: 'hidden' });
  const box = await boxOf(page.locator('#sidebar button', { hasText: 'Windtrap' }));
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

test('on a phone no line covers the weapon of the palace, a tab opens its list while a building is placed, and a cross closes one hint', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  // The line to press stays for four seconds, and a processor draws the rich look more slowly than that allows
  await page.addInitScript(() => localStorage.setItem('ebfd_look', 'original'));
  await page.goto('/?ui=2d&skirmish=AT,M25,HK:easy&seed=7');
  await page.waitForFunction(() => (window as any).game?.getTickCount() > 5, null, { timeout: 100_000 });
  await page.locator('#loading-screen').waitFor({ state: 'hidden' });
  const hint = page.locator('.step'), words = hint.locator('button').last();
  await expect(hint).toBeVisible();
  const first = (await words.textContent())!;
  await page.getByLabel('Close this hint').click();
  await expect(words).not.toHaveText(first);
  await expect(hint).toBeVisible();
  await page.locator('#messages .msg', { hasText: 'end all hints' }).click();
  await expect(hint).toBeHidden();
  await expect(page.locator('#messages')).toContainText('Options bring them back');

  await page.evaluate(() => {
    const { ctx, spawnBuilding } = window as any, at = ctx.scene.getCameraTarget(), go = () => {};
    spawnBuilding('ATPalace', 0, at.x, at.z);
    for (const text of ['8 units lost to a worm, Devastators and others, west', 'Mongoose under attack, west']) ctx.selectionPanel.feed.tell({ text, weight: 'loss', go });
    for (const type of ['attack', 'death', 'worm', 'storm', 'strike']) ctx.pushGameEvent(0, 0, type);
  });
  await page.locator('#palace-weapon').click(); // refuses a press that something else would get

  await page.evaluate(() => { const { ctx } = window as any; (ctx.finishedBuildings[0] ??= []).push('ATBarracks'); ctx.buildingPlacement.take('ATBarracks'); });
  await expect(page.locator('#grid')).toBeHidden();
  await page.locator('.tab[data-tab="Units"]').click();
  await expect(page.locator('#grid .tile[data-type="ATTrike"]')).toBeVisible();
  expect(await page.evaluate(() => (window as any).ctx.buildingPlacement.waiting())).toEqual(['ATBarracks']);
});
