import { readFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readForms, type Form } from './lib/forms.ts';

/** The six sample forms, read while the page is built, by the same code that reads the files of a visitor. */
export async function readSamples(): Promise<Form[]> {
  const files = [1, 2, 3, 4, 5, 6].map((n) => ({
    name: `grant-0${n}.pdf`,
    arrayBuffer: async () => new Uint8Array(await readFile(`public/samples/grant-0${n}.pdf`)).buffer,
  }));
  const { forms, problems } = await readForms(files, async (data) =>
    getDocument({ data, verbosity: 0, useWasm: false }),
  );
  if (problems.length) throw new Error(JSON.stringify(problems));
  return forms;
}
