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
