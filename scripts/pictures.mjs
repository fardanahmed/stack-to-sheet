// Makes public/og.png, the first screen as a chat or a search engine shows it, and public/icon.png from the SVG.
// Needs the build: pnpm build && node scripts/pictures.mjs
import { chromium } from '@playwright/test';
import { preview } from 'astro';
import { readFileSync } from 'node:fs';

const server = await preview({ root: '.', server: { port: 4190 }, logLevel: 'error' });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: 'reduce' });
await page.goto(`http://localhost:${server.port}/stack-to-sheet/`);
await page.waitForFunction(() => window.started);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: 'public/og.png' });

await page.setViewportSize({ width: 192, height: 192 });
await page.goto('about:blank');
await page.setContent(`<style>body{margin:0}svg{display:block}</style>${readFileSync('public/icon.svg', 'utf8')}`);
await page.screenshot({ path: 'public/icon.png', omitBackground: true });
await browser.close();
await server.stop();
