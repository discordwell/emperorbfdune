import { expect, test, type Page } from '@playwright/test';
import { campaignScreen, startCampaign, waitForGameReady, waitForTitleScreen } from './helpers/game-navigation.js';

test('from the title to the first battle, its end, the results and the map', async ({ page }) => {
  test.setTimeout(700_000);
  await startCampaign(page);
  await page.getByRole('button', { name: 'Accept' }).click();
  await waitForGameReady(page);
  expect(await page.evaluate(() => (window as any).ctx.setup.battle.script)).toBe('ATStart');
  await page.evaluate(() => { const { ctx } = window as any; ctx.mission.end.win(ctx); ctx.game.setSpeed(3); });
  await campaignScreen(page, '.verdict.won');
  await page.getByRole('button', { name: 'Continue' }).click();
  await campaignScreen(page, '.land.open');

  // The menu and the way back into the campaign
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Continue campaign' }).click();
  await campaignScreen(page, '.land.open');
});

test('the lesson ends with a page of its own, which leads to the title, and leaves a campaign as it was', async ({ page }) => {
  test.setTimeout(500_000);
  await page.goto('/?ui=2d');
  await page.getByRole('button', { name: 'Training' }).click();
  await waitForGameReady(page);
  // In the middle of a scene, where the page once stayed hidden
  await page.evaluate(() => { const { ctx } = window as any; ctx.report.setFilm(true); ctx.mission.end.win(ctx); ctx.game.setSpeed(3); });
  await page.locator('[data-page=result]').getByRole('button', { name: 'Main menu' }).click({ timeout: 150_000 });
  await waitForTitleScreen(page);
  await expect(page.getByRole('button', { name: 'Continue campaign' })).toHaveCount(0);
});

// The opening of a mission hides all pages as a scene does: the battle stood still behind a menu that nobody saw
test('Esc in the first moment of a mission opens the menu', async ({ page }) => {
  test.setTimeout(200_000);
  await page.goto('/?mission=ATP1M1FR');
  await page.waitForFunction(() => document.body.classList.contains('mission-opens') && !document.getElementById('loading-screen')?.checkVisibility());
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).ctx.game.getTickCount())).toBeLessThan(80);
});

// Two attack orders in the last battle ended on an arrow: the view flew away, and the order went on waiting
test('an order that waits for its place goes to the ground also where an arrow stands', async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => localStorage.setItem('ebfd_look', 'original'));
  await page.goto('/?mission=ATP1M1FR&seed=7');
  await page.waitForFunction(() => (window as any).game?.getTickCount() > 60 && !document.body.classList.contains('mission-film') && !document.getElementById('loading-screen')?.checkVisibility() && !(window as any).ctx.scene.isPanning());
  await page.keyboard.press('F2');
  const arrow = page.locator('.place-mark:not([hidden]):not(.here)').first();
  await arrow.waitFor();
  const { x, y, width, height } = (await arrow.boundingBox())!, at = [x + width / 2, y + height / 2] as const;
  const seen = () => page.evaluate(() => { const { scene, orders } = (window as any).ctx, { x, z } = scene.getCameraTarget(); return { view: [x, z].map(Math.round), last: orders.record.at(-1)?.order.type }; });
  const { view } = await seen();
  await page.keyboard.press('a');
  await page.waitForFunction(() => document.body.classList.contains('aiming'));
  await page.mouse.click(...at);
  // Six browsers at once on a machine without a graphics card: seven steps took eleven seconds
  await expect.poll(async () => (await seen()).last, { timeout: 60_000 }).toBe('attackMove');
  expect((await seen()).view).toEqual(view);
  // Nothing waits any more: now it leads there
  await page.waitForFunction(() => !document.body.classList.contains('aiming'));
  // It makes room when somebody begins to speak, and then one presses once more. The view may take seconds to set out here, and then the arrow is gone from the edge
  await expect(async () => {
    if (`${(await seen()).view}` === `${view}` && await arrow.isVisible()) {
      const now = (await arrow.boundingBox())!;
      await page.mouse.click(now.x + now.width / 2, now.y + now.height / 2);
      await page.waitForTimeout(3000);
    }
    expect((await seen()).view).not.toEqual(view);
  }).toPass({ timeout: 120_000 });
});

/** Whole campaigns through all screens between the battles. The battles themselves are only asked for (?fakebattle=1). */
const SCREENS = { desktop: { width: 1280, height: 720 }, 'tall phone': { width: 390, height: 844 }, 'phone on its side': { width: 844, height: 390 } };
const CAMPAIGNS = [['AT', 'desktop'], ['OR', 'tall phone'], ['HK', 'phone on its side']] as const;

/** Answers the screen that stands there and returns what it pressed: 'nothing' when the next screen came meanwhile, as after a battle among the enemies. */
async function answer(page: Page): Promise<string> {
  await campaignScreen(page, '.panels > section');
  const panel = page.locator('.cg .panels > section');
  const quick = { timeout: 3000 };
  for (const name of ['Won', 'Accept', 'Continue', 'Defend', 'Attack', 'Skip', 'Copec', 'Main menu']) {
    const button = panel.getByRole('button', { name, exact: name !== 'Copec' }).last();
    if (await button.isVisible()) return button.click(quick).then(() => name, () => 'nothing');
  }
  const capital = page.locator('.cg .land.open:is([data-id="1"], [data-id="31"], [data-id="33"])');
  const target = (await capital.count() ? capital : page.locator('.cg .land.open')).first();
  return target.dispatchEvent('click', undefined, quick).then(() => 'target', () => 'nothing');
}

for (const [house, screen] of CAMPAIGNS) {
  test(`${house} wins the campaign on a ${screen}`, async ({ page }) => {
    test.setTimeout(1_200_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize(SCREENS[screen]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await startCampaign(page, { house, strength: 'Normal', query: '&fakebattle=1' });

    const answers: string[] = [];
    while (answers.at(-1) !== 'Main menu' && answers.length < 1500) answers.push(await answer(page));
    expect(answers.at(-1)).toBe('Main menu');
    expect(answers.filter(a => a === 'Won').length).toBeGreaterThanOrEqual(11);
    expect(answers.includes('Copec')).toBe(house === 'HK');
    await waitForTitleScreen(page);
    expect(await page.evaluate(() => localStorage.getItem('ebfd_campaign'))).toBeNull();
    expect(errors).toEqual([]);
  });
}
