import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';

type Built = { output: { fileName: string; code?: string }[] };

/** Packs the engine as the page does, so that a test can ask it directly, and serves it from the same address. */
export async function serveEngine(page: Page, baseURL: string) {
  const astro = createRequire(createRequire(import.meta.url).resolve('astro/package.json'));
  const { build } = (await import(`file://${astro.resolve('vite')}`)) as { build: (options: object) => Promise<Built> };
  const built = await build({
    configFile: false,
    base: new URL(baseURL).pathname,
    logLevel: 'error',
    publicDir: false,
    build: {
      write: false,
      rollupOptions: {
        input: ['src/lib/forms.ts', 'src/lib/table.ts', 'src/lib/pdf.ts'],
        preserveEntrySignatures: 'strict',
        output: { entryFileNames: '[name].js', chunkFileNames: '[name].js', dir: 'engine' },
      },
    },
  });
  const { output } = built;
  await page.route('**/engine/*.js', (route) => {
    const file = output.find(({ fileName }) => route.request().url().endsWith(`/${fileName}`));
    return route.fulfill({ contentType: 'text/javascript', body: file?.code ?? '', status: file ? 200 : 404 });
  });
}
