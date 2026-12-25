import { expect, test } from '@playwright/test';
import { fits } from './fits.ts';

// A browser whose own letters are set to twice the size, as people do who need it.
test.use({ launchOptions: { args: ['--blink-settings=defaultFontSize=32'] } });

for (const width of [320, 390, 1440]) {
  test(`letters at 200 %, ${width} px: nothing is cut off, nothing scrolls sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('./');
    await page.waitForFunction(() => window.started);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('32px');
    await fits(page, width, 'the question');
    await page.getByRole('button', { name: /Shown on the form/ }).click();
    await fits(page, width, 'answered');
    await page.goto('./404.html');
    await fits(page, width, '404');
  });
}
