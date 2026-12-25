import { PDFCheckBox, PDFDocument, PDFDropdown, PDFHexString, PDFName, PDFString, PDFTextField } from 'pdf-lib';

type Value = string | boolean | { list: string[]; pick?: string };
type Options = {
  /** Written into the field afterwards, as a program does it that doesn't draw the page again. */
  behind?: Record<string, string>;
  /** The script that Adobe Acrobat adds to a field with a format. */
  format?: Record<string, string>;
  hidden?: string[];
  titles?: Record<string, string>;
  /** Tells whoever opens the file to draw every field again. */
  redraw?: boolean;
  change?: (pdf: PDFDocument) => void;
};

/** A filled form, made up. The names in `values` are the fields, from the top of the page down. */
export async function makeForm(values: Record<string, Value>, o: Options = {}): Promise<Uint8Array<ArrayBuffer>> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const form = pdf.getForm();
  Object.entries(values).forEach(([name, value], i) => {
    const at = { x: 200, y: 780 - i * 30, width: 300, height: 20 };
    let field: PDFTextField | PDFCheckBox | PDFDropdown;
    if (typeof value === 'boolean') {
      field = form.createCheckBox(name);
      field.addToPage(page, { ...at, width: 14 });
      if (value) field.check();
    } else if (typeof value === 'string') {
      field = form.createTextField(name);
      field.setText(value);
      field.addToPage(page, at);
    } else {
      field = form.createDropdown(name);
      field.addOptions(value.list);
      if (value.pick) field.select(value.pick);
      field.addToPage(page, at);
    }
    const { dict } = field.acroField;
    if (o.titles?.[name]) dict.set(PDFName.of('TU'), PDFHexString.fromText(o.titles[name]));
    if (o.format?.[name])
      dict.set(PDFName.of('AA'), pdf.context.obj({ F: { S: 'JavaScript', JS: PDFString.of(o.format[name]) } }));
    if (o.hidden?.includes(name)) for (const widget of field.acroField.getWidgets()) widget.setFlagTo(2, true);
  });
  form.updateFieldAppearances();
  for (const [name, value] of Object.entries(o.behind ?? {}))
    form.getField(name).acroField.dict.set(PDFName.of('V'), PDFHexString.fromText(value));
  if (o.redraw) form.acroForm.dict.set(PDFName.of('NeedAppearances'), pdf.context.obj(true));
  o.change?.(pdf);
  return new Uint8Array(await pdf.save({ updateFieldAppearances: false }));
}
