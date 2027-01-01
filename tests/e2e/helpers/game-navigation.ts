/**
 * How a script gets into a battle. A skirmish has an address (src/config/skirmish.ts), so nothing here has to know
 * what the menus look like; tests/e2e/skirmish-flow.spec.ts goes through them once.
 */
import { expect, type Page } from '@playwright/test';

export interface SkirmishOptions {
  house?: 'AT' | 'HK' | 'OR';
  side?: 'FR' | 'IM' | 'GU' | 'IX' | 'TL';
  strength?: 'easy' | 'normal' | 'hard';
  map?: string;
  /** Wait until the battle runs. Default: true */
  waitForReady?: boolean;
  baseUrl?: string;
}

export async function startSkirmish(page: Page, options: SkirmishOptions = {}): Promise<void> {
  const { house = 'AT', side = 'FR', strength = 'easy', map = 'M1', waitForReady = true, baseUrl = '' } = options;
  await page.goto(`${baseUrl}/?skirmish=${house}&side=${side}&map=${map}&strength=${strength}`);
  if (waitForReady) await waitForGameReady(page);
}

/** A new campaign up to the briefing of its first battle. `query` is added to the address of the page. */
export async function startCampaign(
  page: Page, { house = 'AT', strength = 'Easy', query = '' }: { house?: 'AT' | 'HK' | 'OR'; strength?: 'Easy' | 'Normal' | 'Hard'; query?: string } = {},
): Promise<void> {
  await page.goto(`/?ui=2d${query}`);
  await page.getByRole('button', { name: 'New campaign' }).click();
  await page.getByRole('button', { name: `${strength} campaign` }).click();
  await page.locator(`.planet[data-house=${house}]`).click();
  await page.getByRole('button', { name: 'Play this house' }).click();
  await campaignScreen(page, '.words');
}

/** Waits for a screen of the campaign and passes over the films before it. */
export async function campaignScreen(page: Page, selector: string): Promise<void> {
  await expect(async () => {
    if (await page.locator('.film').count()) await page.keyboard.press('Escape');
    await expect(page.locator(`.cg ${selector}`).first()).toBeVisible({ timeout: 100 });
  }).toPass({ timeout: 150_000, intervals: [100] });
}

/** The loading picture has gone and the battle runs. */
export async function waitForGameReady(page: Page): Promise<void> {
  await expect(page.locator('#loading-screen')).toHaveCount(0, { timeout: 120_000 });
  await page.waitForFunction(() => (window as any).game?.getTickCount() > 5, undefined, { timeout: 60_000 });
}

export async function waitForTitleScreen(page: Page): Promise<void> {
  await page.locator('[data-page=home]').waitFor({ timeout: 90_000 });
}
