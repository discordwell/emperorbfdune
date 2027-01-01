import { expect, test } from '@playwright/test';
import { startSkirmish, waitForGameReady } from './helpers/game-navigation.js';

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
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Before the attack');
  await page.getByRole('textbox', { name: 'Name' }).press('Enter');
  await expect(page.getByText('Before the attack')).toBeVisible();
  const tick = await page.evaluate(() => (window as any).game.getTickCount());

  await page.goto('/');
  await page.evaluate(() => { (window as any).isSamePage = true; });
  await page.getByRole('button', { name: 'Load game' }).click();
  await page.locator('.save-card', { hasText: 'Before the attack' }).getByRole('button', { name: 'Load', exact: true }).click();
  await page.waitForURL(/skirmish=AT/);
  await waitForGameReady(page);
  expect(await page.evaluate(() => (window as any).game.getTickCount())).toBeGreaterThanOrEqual(tick);
  // Loading the page anew broke off the copying of the player's discs
  expect(await page.evaluate(() => (window as any).isSamePage)).toBe(true);
});

test('a battle that is won shows its result, and can be fought again', async ({ page }) => {
  test.setTimeout(500_000);
  await startSkirmish(page);
  await page.evaluate(() => {
    const { ctx, _ecsRefs: { buildingQuery, unitQuery, Health, Owner } } = window as any;
    const world = ctx.game.getWorld();
    for (const eid of [...buildingQuery(world), ...unitQuery(world)]) if (Owner.playerId[eid] === 1) Health.current[eid] = 0;
  });
  await expect(page.getByRole('heading', { name: 'Victory' })).toBeVisible({ timeout: 150_000 });
  const address = page.url();
  await page.getByRole('button', { name: 'Play Again' }).click({ timeout: 150_000 });
  await waitForGameReady(page);
  expect(page.url()).toBe(address);
});
