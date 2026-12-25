import type { PDFPageProxy, PDFWorker } from 'pdfjs-dist';
import { CannotRead } from './shape.ts';

let worker: PDFWorker | undefined;

/** The library is loaded only when somebody opens a PDF. */
async function load(files: string) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = `${files}pdf.worker.min.mjs`;
  // One worker for all files: to start one takes longer than to read a form.
  worker ??= new pdfjs.PDFWorker();
  await worker.promise;
  return pdfjs;
}

export async function openPdf(bytes: ArrayBuffer) {
  const files = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/pdfjs/`;
  const pdfjs = await load(files).catch(() => {
    // PDF.js remembers that its worker didn't come, so a second try needs a new page.
    throw new CannotRead(
      'The part of this page that reads PDFs did not load. Reload the page and add the files again.',
    );
  });
  // The decoders for fax and JPEG 2000 scans as plain scripts: our pages do not allow WebAssembly.
  return pdfjs.getDocument({ data: bytes, worker, useWasm: false, wasmUrl: files, cMapUrl: `${files}cmaps/` });
}

/** Sharp enough to read, and small enough for the canvas of a phone. */
async function draw(page: PDFPageProxy): Promise<HTMLCanvasElement> {
  const one = page.getViewport({ scale: 1 });
  const view = page.getViewport({ scale: Math.min(1600 / one.width, Math.sqrt(12e6 / (one.width * one.height))) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(view.width);
  canvas.height = Math.ceil(view.height);
  await page.render({ canvas, viewport: view }).promise;
  return canvas;
}

/**
 * One page, for somebody who looks at a question: `drawPage(doubt.form.from, doubt.at.page, signal)`, and `doubt.at.box`
 * is the place on it. Stop the signal when they go on: that ends the drawing, or empties the canvas. It is a canvas and
 * no image, because the browser keeps hundreds of MB of images that nobody sees any more.
 */
export async function drawPage(
  file: Pick<File, 'arrayBuffer'>,
  page: number,
  signal: AbortSignal,
): Promise<HTMLCanvasElement> {
  const task = await openPdf(await file.arrayBuffer());
  try {
    signal.throwIfAborted();
    // A file that is closed while it opens never answers, so the stop has to be an answer itself.
    const stopped = new Promise<never>((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
    const canvas = await Promise.race([task.promise.then((pdf) => pdf.getPage(page)).then(draw), stopped]);
    signal.addEventListener('abort', () => (canvas.width = canvas.height = 0));
    return canvas;
  } finally {
    await task.destroy();
  }
}
