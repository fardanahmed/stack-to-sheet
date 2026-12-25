import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { makeForm } from '../make-form.ts';
import { fits } from './fits.ts';

const states = {
  'first screen': async () => {},
  answered: (page: Page) => page.getByRole('button', { name: /Shown on the form/ }).click(),
  'my own forms': (page: Page) => own(page),
};
async function own(page: Page) {
  const long = 'Community garden and tool library of the upper valley';
  const forms = [
    { name: 'Ana', date: '24/03/2026', 'People reached by the whole project': '1', note: long, total: '1,000.00' },
    { name: 'Ben', date: 'after Easter', 'People reached by the whole project': '', note: '', total: '20.00' },
    { name: 'Cy', date: '25/03/2026', 'People reached by the whole project': '3', note: '-', total: '3.50' },
  ];
  const files = await Promise.all(
    forms.map(async (values, i) => ({
      name: `application-of-spring-${i}.pdf`,
      mimeType: 'application/pdf',
      buffer: Buffer.from(await makeForm(values, { behind: i ? {} : { total: '1,500.00' } })),
    })),
  );
  await page.locator('#file').setInputFiles([
    ...files,
    {
      name: 'a-scan-with-a-very-long-name-from-the-copy-machine.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('x'),
    },
  ]);
  await expect(page.locator('#sum')).toContainText('2 questions');
  await page.getByRole('button', { name: 'Look at the form' }).click();
  await expect(page.locator('.look canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Type it yourself' }).click();
}
async function open(page: Page, state: keyof typeof states) {
  await page.goto('./');
  await page.waitForFunction(() => window.started);
  await states[state](page);
  await page.evaluate(() => document.fonts.ready.then(() => {}));
}

for (const width of [280, 320, 360, 390, 600, 768, 1024, 1100, 1280, 1440, 1920])
  test(`${width} px: nothing is cut off, nothing scrolls sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const state of Object.keys(states) as (keyof typeof states)[]) {
      await open(page, state);
      await fits(page, width, state);
    }
    await page.goto('./404.html');
    await fits(page, width, '404');
  });

test('the first screen shows the question and its row, the headline, and the button', async ({ page }) => {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await open(page, 'first screen');
    for (const place of ['h1', '.act .btn', '#cell', '#askq', '[data-answer="1"]']) {
      const { y, height: h } = (await page.locator(place).boundingBox())!;
      expect(y + h, `${place} at ${width}`).toBeLessThanOrEqual(height);
    }
  }
});

test('on a phone the name stays in view while the table moves under it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'my own forms');
  const box = page.locator('.own .box');
  const start = await box.evaluate((e) => e.scrollLeft);
  await box.evaluate((e) => e.scrollTo({ left: e.scrollWidth, behavior: 'instant' }));
  const [table, name, last] = await Promise.all(
    ['.own .box', '.t tbody tr:first-child .who', '.t tbody tr:first-child td:last-child'].map((place) =>
      page.locator(place).boundingBox(),
    ),
  );
  await expect(page.locator('.t tbody tr:first-child .who')).toHaveText('Ana');
  expect(Math.abs(name!.x - table!.x)).toBeLessThan(2);
  expect(last!.x).toBeGreaterThanOrEqual(name!.x + name!.width - 1);
  await expect(page.locator('.t .c0').first()).toBeHidden();

  await box.evaluate((e, left) => e.scrollTo({ left, behavior: 'instant' }), start);
  // For every question the asked cell is in sight, and no heading is cut in two at the name.
  for (let turn = 0; turn < 2; turn++) {
    const places = await box.evaluate((e) => {
      const at = (one: Element) => one.getBoundingClientRect();
      return {
        edge: at(e.querySelector('th.who')!).right,
        end: at(e).right,
        heads: [...e.querySelectorAll('th:not(.who)')].map((head) => [at(head).left, at(head).right] as const),
        cell: at(e.querySelector('td.now')!),
      };
    });
    expect(places.heads.filter(([left, right]) => left < places.edge - 2 && right > places.edge + 2)).toEqual([]);
    expect(places.cell.left).toBeGreaterThanOrEqual(places.edge - 2);
    expect(places.cell.right).toBeLessThanOrEqual(places.end + 2);
    await page.getByRole('button', { name: 'Later' }).click();
  }
});

test('somebody who wants no motion has the whole table at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'first screen');
  expect(
    await page.evaluate(() => document.getAnimations().filter(({ playState }) => playState === 'running').length),
  ).toBe(0);
  await expect(page.locator('#cell')).toBeVisible();
});

test('the whole way with the keyboard, and it is seen where I am', async ({ page }) => {
  await open(page, 'first screen');
  const at = () => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
  const seen: string[] = [];
  for (let i = 0; i < 12 && !(await at()).startsWith('Shown on the form'); i++) {
    await page.keyboard.press('Tab');
    seen.push(await at());
    const shown = await page.evaluate(() => {
      const now = document.activeElement!;
      const { outlineStyle, outlineWidth } = getComputedStyle(now.closest('label') ?? now);
      return outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2;
    });
    expect(shown, `"${seen.at(-1)}" shows that it has the keyboard`).toBe(true);
  }
  expect(seen.at(-1)).toMatch(/^Shown on the form/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Download Excel' })).toBeFocused();
});

test('no faults that a program can find', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const state of Object.keys(states) as (keyof typeof states)[]) {
    await open(page, state);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(
      violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html.slice(0, 90))]),
      state,
    ).toEqual([]);
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('everything can be read, and it says what is missing', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('.off')).toBeVisible();
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('.t')).toContainText('Lahore Chess Circle');
    await expect(page.locator('.btn').first()).toBeHidden();
    await expect(page.locator('#askq')).toBeVisible();
    await expect(page.locator('.pick')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Send me your form' })).toBeVisible();
  });
});

/** The lowest contrast of any text with the dots that are really behind it: spots, glass and pictures included. */
async function lowest(page: Page, counter: Page) {
  const texts = await page.evaluate(() => {
    const found: { text: string; color: string; large: boolean; box: number[] }[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (walk.nextNode()) {
      const node = walk.currentNode as Text;
      const parent = node.parentElement!;
      if (!node.data.trim() || parent.closest('.vh, noscript, script, option, textarea, [aria-hidden]')) continue;
      if (!parent.checkVisibility()) continue;
      const { color, fontSize, fontWeight } = getComputedStyle(parent);
      const size = parseFloat(fontSize);
      range.selectNodeContents(node);
      // Text that a table hides behind its edge is on no ground at all.
      let edge = innerWidth;
      for (let e: Element | null = parent; e; e = e.parentElement)
        if (getComputedStyle(e).overflowX !== 'visible') edge = Math.min(edge, e.getBoundingClientRect().right);
      for (const { x, y, right, height } of range.getClientRects()) {
        const width = Math.min(right, edge) - x;
        // Only what can be seen now: inside the window, and not under something else.
        const top = document.elementFromPoint(x + width / 2, y + height / 2);
        if (width > 1 && y >= 0 && y + height <= innerHeight && top && (parent.contains(top) || top.contains(parent)))
          found.push({
            text: node.data.trim().slice(0, 40),
            color,
            large: size >= 24 || (size >= 18.66 && Number(fontWeight) >= 700),
            box: [x, y, width, height],
          });
      }
    }
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('* { color: transparent !important; text-decoration-color: transparent !important }');
    document.adoptedStyleSheets = [sheet];
    return found;
  });
  const picture = (await page.screenshot({ animations: 'disabled' })).toString('base64');
  await page.evaluate(() => (document.adoptedStyleSheets = []));
  return counter.evaluate(
    async ({ picture, texts }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${picture}`)).blob());
      const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
      const pen = canvas.getContext('2d', { willReadFrequently: true })!;
      pen.drawImage(bitmap, 0, 0);
      const light = (rgb: ArrayLike<number>) =>
        [0.2126, 0.7152, 0.0722].reduce((sum, part, i) => {
          const c = rgb[i]! / 255;
          return sum + part * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        }, 0);
      const low: string[] = [];
      let least = 21;
      for (const { text, color, large, box } of texts) {
        const [x, y, w, h] = box.map(Math.round) as [number, number, number, number];
        if (x < 0 || y < 0 || x + w > bitmap.width || y + h > bitmap.height) continue;
        const ink = light(color.match(/[\d.]+/g)!.map(Number));
        const dots = pen.getImageData(x, y, w, h).data;
        let worst = 21;
        for (let i = 0; i < dots.length; i += 4) {
          const ground = light(dots.subarray(i, i + 3));
          worst = Math.min(worst, (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05));
        }
        least = Math.min(least, worst);
        if (worst < (large ? 3 : 4.5)) low.push(`${text}: ${worst.toFixed(2)}`);
      }
      return { low, least: Number(least.toFixed(2)), texts: texts.length };
    },
    { picture, texts },
  );
}

test('all text can be read on what is really behind it', async ({ page, context }) => {
  const counter = await context.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const state of Object.keys(states) as (keyof typeof states)[]) {
      await open(page, state);
      const low: string[] = [];
      let [least, texts, more] = [21, 0, true];
      while (more) {
        const part = await lowest(page, counter);
        low.push(...part.low);
        least = Math.min(least, part.least);
        texts += part.texts;
        more = await page.evaluate(() => {
          const before = scrollY;
          scrollBy({ top: innerHeight * 0.6, behavior: 'instant' });
          return scrollY > before;
        });
      }
      test.info().annotations.push({ type: 'contrast', description: `${state} ${width}: ${least} (${texts} texts)` });
      expect(texts, state).toBeGreaterThan(30);
      expect(low, `${state} at ${width}`).toEqual([]);
    }
  }
});
