import { expect, test } from '@playwright/test';

// While the player's discs were copied, the buttons at the left of the menu were made anew at every percent: they blinked, and a click now and then was lost
test('the buttons of the menu stay where they are while files are copied', async ({ page }) => {
  await page.goto('/');
  await page.waitForSelector('[data-page=home]');
  const tell = (news: string, data: Record<string, string>): Promise<void> => page.evaluate(([event, entries]) => {
    Object.assign(document.documentElement.dataset, entries);
    window.dispatchEvent(new Event(event as string));
  }, [news, data] as const);
  await tell('own-files:arrived', { ownCopy: '', copying: '5' });
  const files = page.locator('.corner-left button', { hasText: 'Game files' });
  await expect(files).toContainText('Copying, 5 %');
  const before = await files.elementHandle();
  await tell('own-files:news', { copying: '6' });
  await expect(files).toContainText('Copying, 6 %');
  expect(await before!.evaluate(button => button.isConnected)).toBe(true);
});
