import { expect, test } from '@playwright/test';
import { degrees, rgb } from 'pdf-lib';
import { makeForm } from '../make-form.ts';
import { serveEngine } from './engine.ts';

test('the picture for a question shows the place of the field, also on a turned page, and is given back', async ({
  page,
  baseURL,
}) => {
  await serveEngine(page, baseURL!);
  await page.goto('./');
  const turned = (turn: number) =>
    makeForm(
      { name: 'Ana', total: '7' },
      {
        change: (pdf) => {
          pdf.getPage(0).setRotation(degrees(turn));
          const field = pdf.getForm().createTextField('red');
          field.addToPage(pdf.getPage(0), { x: 90, y: 200, width: 160, height: 30, backgroundColor: rgb(1, 0, 0) });
          pdf.getForm().updateFieldAppearances();
        },
      },
    );
  const files = await Promise.all([0, 90, 180, 270].map(turned));
  const got = await page.evaluate(
    async (files) => {
      const at = (name: string) => import(`${location.href}engine/${name}.js`);
      const [{ readForms }, { toTables }, { drawPage }] = await Promise.all(['forms', 'table', 'pdf'].map(at));
      const stack = files.map(
        (bytes, i) => new File([Uint8Array.from(atob(bytes), (letter) => letter.charCodeAt(0))], `${i}.pdf`),
      );
      const { forms } = await readForms(stack);
      const { gaps } = toTables(forms).tables[0];
      const places = [];
      for (const { form, field } of gaps[0].at) {
        const look = new AbortController();
        const canvas = await drawPage(form.from, field.page, look.signal);
        const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        const [xs, ys] = [[] as number[], [] as number[]];
        for (let i = 0; i < data.length; i += 4)
          if (data[i]! > 200 && data[i + 1]! < 60) (xs.push((i / 4) % width), ys.push(Math.floor(i / 4 / width)));
        const low = (all: number[]) => all.reduce((a, b) => Math.min(a, b));
        const high = (all: number[]) => all.reduce((a, b) => Math.max(a, b));
        const { x, y, w, h } = field.box;
        places.push({
          size: [width, height],
          red: [low(xs) / width, low(ys) / height, high(xs) / width, high(ys) / height],
          box: [x, y, x + w, y + h],
          left: NaN,
        });
        look.abort();
        places.at(-1)!.left = canvas.width * canvas.height;
      }

      // People click on before the picture is there, at any moment.
      const ends = [];
      for (const wait of [-1, 0, 1, 3, 10, 20, 40, 80, 160, 1000]) {
        const look = new AbortController();
        if (wait < 0) look.abort();
        const picture = drawPage(stack[0], 1, look.signal).then(
          () => 'there',
          () => 'stopped',
        );
        await new Promise((done) => setTimeout(done, wait));
        look.abort();
        ends.push(await picture);
      }
      return { places, ends };
    },
    files.map((bytes) => Buffer.from(bytes).toString('base64')),
  );

  expect(got.places.map(({ size: [w, h] }) => w! > h!)).toEqual([false, true, false, true]);
  for (const { size, red, box, left } of got.places) {
    expect(left).toBe(0);
    expect(size[0]).toBeGreaterThanOrEqual(1600);
    red.forEach((edge, i) => expect(Math.abs(edge - box[i]!)).toBeLessThan(0.004));
  }
  expect(got.ends[0]).toBe('stopped');
  expect(got.ends.at(-1)).toBe('there');
});
