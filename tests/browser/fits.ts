import { expect, type Page } from '@playwright/test';

/** Nothing on this page may be cut off or reach over the edge. */
export async function fits(page: Page, width: number, where: string) {
  const faults = await page.evaluate(() => {
    const edge = document.documentElement.clientWidth;
    const scrolls = (e: Element | null): boolean =>
      !!e && (/auto|scroll|hidden/.test(getComputedStyle(e).overflowX) || scrolls(e.parentElement));
    return [...document.querySelectorAll('body *')]
      .filter((e) => e.checkVisibility() && !e.closest('.vh, [aria-hidden]') && !scrolls(e.parentElement))
      .filter((e) => {
        const { right, left } = e.getBoundingClientRect();
        return (
          right > edge + 1 ||
          left < -1 ||
          (/^(BUTTON|LABEL|A|TD|P|H1|H2)$/.test(e.tagName) && e.scrollWidth > e.clientWidth + 1 && e.clientWidth)
        );
      })
      .map((e) => `${e.tagName}.${e.className} ${e.textContent?.slice(0, 30)}`);
  });
  expect(faults, `${where} at ${width}`).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), where).toBeLessThanOrEqual(width);
}
