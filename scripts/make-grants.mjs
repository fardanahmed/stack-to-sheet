// Makes the six sample forms, small grant applications. Everything in them is made up: node scripts/make-grants.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { PDFDocument, PDFHexString, PDFName, StandardFonts, rgb } from 'pdf-lib';

const names = ['Applicant', 'Start date', 'People reached', 'Amount asked'];
const forms = [
  ['Kumasi Reading Club', '03/04/2026', '120', '900.00'],
  // 24/03 says how all of them write a date.
  ['Porto Repair Workshop', '24/03/2026', '45', '2,400.00'],
  ['Cusco Seed Library', '07/04/2026', '300', '750.00'],
  // The field was changed after the page was drawn.
  ['Lahore Chess Circle', '09/04/2026', '60', '1,050.00', { 'Amount asked': '1,500.00' }],
  ['Tartu Kite Makers', '10/04/2026', '80', '1,200.00'],
  ['Cebu Swim Lessons', '14/04/2026', '150', '600.00'],
];
const folder = 'public/samples';
mkdirSync(folder, { recursive: true });

for (const [i, [...values]] of forms.entries()) {
  const behind = typeof values.at(-1) === 'object' ? values.pop() : {};
  const pdf = await PDFDocument.create();
  // The same file every time.
  for (const set of ['setCreationDate', 'setModificationDate']) pdf[set](new Date('2026-12-25T00:00:00Z'));
  pdf.setTitle('Small grant application (made up)');
  const [font, bold] = [await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold)];
  const page = pdf.addPage([420, 420]);
  const form = pdf.getForm();
  page.drawText('Small grant application', { x: 40, y: 360, size: 20, font: bold });
  page.drawText('A made-up example', { x: 40, y: 340, size: 10, font });
  names.forEach((name, n) => {
    const y = 270 - n * 65;
    page.drawText(name, { x: 40, y: y + 36, size: 11, font: bold });
    const field = form.createTextField(name);
    field.setText(values[n] || undefined);
    field.addToPage(page, {
      x: 40,
      y,
      width: 340,
      height: 28,
      borderWidth: 1,
      borderColor: rgb(0.45, 0.5, 0.56),
      font,
    });
    field.setFontSize(13);
  });
  form.updateFieldAppearances(font);
  for (const [name, value] of Object.entries(behind))
    form.getTextField(name).acroField.dict.set(PDFName.of('V'), PDFHexString.fromText(value));
  const file = `${folder}/grant-0${i + 1}.pdf`;
  writeFileSync(file, await pdf.save({ updateFieldAppearances: false }));
  console.log(file);
}
