import { expect, test } from '@playwright/test';
import { startSkirmish, waitForGameReady } from './helpers/game-navigation.js';

// Some of these tests put work into the worker of the rules, which the page's rules for programs forbid
test.use({ bypassCSP: true });

test('two clicks from the title to the battle, set up as the last time', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Skirmish' }).click();
  await page.getByRole('button', { name: 'Harkonnen' }).first().click();
  await page.getByRole('button', { name: /Canyon Channel/ }).click();
  await page.getByRole('button', { name: '+ Enemy' }).click();
  await page.getByRole('button', { name: 'Start at 3' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await waitForGameReady(page);
  const battle = await page.evaluate(() => {
    const { ctx } = window as any;
    return { house: ctx.house.prefix, map: ctx.activeMapId, enemies: ctx.opponents.length };
  });
  expect(battle).toEqual({ house: 'HK', map: 'M22', enemies: 2 });

  await page.goto('/');
  await page.getByRole('button', { name: 'Skirmish' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForURL(/skirmish=HK.*map=M22/);
});

test('a battle is saved under a name and goes on from there', async ({ page }) => {
  await startSkirmish(page, { strength: 'normal' });
  await page.keyboard.press('Escape');
  // It stands still now, and goes on as soon as it is saved
  const tick = await page.evaluate(() => (window as any).game.getTickCount());
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Before the attack');
  await page.getByRole('textbox', { name: 'Name' }).press('Enter');
  // Back in the battle at once, without a press on Back and on Resume
  await expect(page.getByText('Game saved')).toBeVisible({ timeout: 40_000 });
  await expect(page.locator('[data-page=pause], [data-page=saves]')).toHaveCount(0);

  await page.goto('/');
  await page.evaluate(() => { (window as any).isSamePage = true; });
  await page.getByRole('button', { name: 'Load game' }).click();
  await page.locator('.save-card', { hasText: 'Before the attack' }).getByRole('button', { name: 'Load', exact: true }).click();
  await page.waitForURL(/skirmish=AT/);
  await waitForGameReady(page);
  expect(await page.evaluate(() => (window as any).game.getTickCount())).toBeGreaterThanOrEqual(tick);
  // Whoever loads a battle first looks where he stands
  expect(await page.evaluate(() => (window as any).game.isPaused())).toBe(true);
  await page.getByRole('button', { name: 'Paused' }).click();
  await page.waitForFunction(from => (window as any).game.getTickCount() > from + 5, tick);
  // Loading the page anew broke off the copying of the player's discs
  expect(await page.evaluate(() => (window as any).isSamePage)).toBe(true);
});

// The picture was not waited for, and each save showed the place of the one before it
test('each save has the picture of its own moment', async ({ page }) => {
  // In the better looks the ground gets its form some seconds after the beginning, and the same place is another picture then
  await page.addInitScript(() => localStorage.setItem('ebfd_look', 'original'));
  await startSkirmish(page, { strength: 'easy' });
  await page.evaluate(() => { const { game, ctx } = window as any; game.paused = true; ctx.fogOfWar.setEnabled(false); ctx.scene.straighten(); });
  const pictureAt = async (x: number, z: number, name: string) => {
    await page.evaluate(([px, pz]) => (window as any).ctx.scene.snapTo(px, pz), [x, z]);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill(name);
    await page.getByRole('textbox', { name: 'Name' }).press('Enter');
    await expect(page.locator('[data-page=pause], [data-page=saves]')).toHaveCount(0, { timeout: 40_000 });
    // On a slow machine the picture comes some seconds later
    let picture: string | null = null;
    await expect(async () => {
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      const card = page.locator('.save-card', { hasText: name });
      await expect(card).toBeVisible();
      picture = await card.locator('img').count() ? await card.locator('img').getAttribute('src') : null;
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-page=pause], [data-page=saves]')).toHaveCount(0);
      expect(picture).not.toBeNull();
    }).toPass();
    return picture;
  };
  // The same place twice, with another between: a picture that is one save late would show it
  const [first, , third] = [await pictureAt(60, 60, 'One'), await pictureAt(150, 200, 'Two'), await pictureAt(60, 60, 'Three')];
  const light = (src: string | null) => page.evaluate(async url => { const img = new Image(); img.src = url!; await img.decode(); const c = document.createElement('canvas'); c.width = 24; c.height = 14; const pen = c.getContext('2d')!; pen.drawImage(img, 0, 0, 24, 14); return [...pen.getImageData(0, 0, 24, 14).data]; }, src);
  const [a, b] = [await light(first), await light(third)];
  expect(a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length).toBeLessThan(6);
});

test('a battle that is won shows its result, and can be fought again', async ({ page }) => {
  test.setTimeout(500_000);
  await startSkirmish(page);
  await page.evaluate(() => (window as any).inRules(({ game, ecs: { buildingQuery, unitQuery, Health, Owner } }: any) => {
    const world = game.getWorld();
    for (const eid of [...buildingQuery(world), ...unitQuery(world)]) if (Owner.playerId[eid] === 1) Health.current[eid] = 0;
  }));
  await expect(page.getByRole('heading', { name: 'Victory' })).toBeVisible({ timeout: 150_000 });
  const address = page.url();
  await page.getByRole('button', { name: 'Play Again' }).click({ timeout: 150_000 });
  await waitForGameReady(page);
  expect(page.url()).toBe(address);
});
