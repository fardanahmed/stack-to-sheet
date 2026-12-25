// Puts the files that PDF.js loads by itself next to the pages: its worker, the decoders for scans, the character maps.
import { cpSync, mkdirSync } from 'node:fs';
const from = 'node_modules/pdfjs-dist';
const to = 'public/pdfjs';
mkdirSync(to, { recursive: true });
cpSync(`${from}/legacy/build/pdf.worker.min.mjs`, `${to}/pdf.worker.min.mjs`);
cpSync(`${from}/LICENSE`, `${to}/LICENSE-pdfjs.txt`);
for (const file of [
  'jbig2_nowasm_fallback.js',
  'openjpeg_nowasm_fallback.js',
  'LICENSE_JBIG2',
  'LICENSE_OPENJPEG',
  'LICENSE_PDFJS_JBIG2',
  'LICENSE_PDFJS_OPENJPEG',
]) {
  cpSync(`${from}/wasm/${file}`, `${to}/${file}`);
}
cpSync(`${from}/cmaps`, `${to}/cmaps`, { recursive: true });
