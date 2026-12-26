import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { readForms, type Form, type FormField, type Joined, type Problem } from '../lib/forms.ts';
import { tableCsv, toRows, toTables, type Choice, type Doubt, type Table } from '../lib/table.ts';
import { xlsx } from '../lib/xlsx.ts';
import { Look } from './Look.tsx';
import { Tick } from './Tick.tsx';

/** `files` are all that were read, also those that did not work. `own` is false for the six samples. */
type Stack = {
  own: boolean;
  files: File[];
  forms: Form[];
  /** Forms that were taken out, for the answers on them that settle something on the others. */
  gone: Form[];
  problems: Problem[];
  joined: Joined[];
  /** What happened with the last files, when somebody has to know. */
  note?: string;
};
/** One step back for everything that one press has changed. */
type Step = { field: FormField; before: FormField['answer'] }[];

/** So many rows are drawn at once. A thousand of them would make every press slow. */
const ROWS = 50;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const noun = { date: 'date', number: 'amount' } as const;

export function Tool({ samples, folder }: { samples: Omit<Form, 'from'>[]; folder: string }) {
  const fresh = (): Stack => ({
    own: false,
    files: [],
    gone: [],
    problems: [],
    joined: [],
    forms: samples.map(({ file, fields }) => ({
      file,
      from: { name: file, arrayBuffer: async () => (await fetch(folder + file)).arrayBuffer() },
      fields: fields.map((field) => ({ ...field })),
    })),
  });
  const [stack, setStack] = useState(fresh);
  const [steps, setSteps] = useState<Step[]>([]);
  const [reading, setReading] = useState<{ done: number; of: number }>();
  // The forms come in one after the other, once for each number here.
  const [run, setRun] = useState(1);
  const [playing, setPlaying] = useState(true);
  const [skipped, setSkipped] = useState(0);
  // Where somebody has turned to. Without it the table shows the place of the question.
  const [turned, setTurned] = useState<{ kind?: number; part?: number }>({});
  const [over, setOver] = useState(false);
  const stop = useRef<AbortController>(undefined);
  const saved = useRef<Step[]>(steps);
  // Files that come while others are read.
  const waiting = useRef<File[]>([]);
  const notes = useRef<HTMLDivElement>(null);
  const found = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  // An answer changes a form in its place, and every answer is a step.
  const { tables, note } = useMemo(() => toTables(stack.forms, stack.gone), [stack, steps]);
  const open = tables.flatMap((table, kind) => table.doubts.map((doubt) => ({ table, kind, doubt })));
  const next = stack.joined[0] ? undefined : open[skipped % Math.max(1, open.length)];
  const kind = turned.kind ?? next?.kind ?? 0;
  const table = tables[kind];
  const asked = next?.kind === kind ? next.doubt : undefined;
  const part = turned.part ?? Math.floor((asked?.row ?? 0) / ROWS);
  const from = part * ROWS;
  const ready = tables.reduce((sum, table) => sum + table.rows.length - waits(table, stack.joined).size, 0);
  const left = open.length + stack.joined.length;
  const blank = new Set(tables.flatMap(({ rows }) => rows.flatMap(({ blank, form }) => (blank ? form : []))));

  // Asked at the moment somebody goes: a download changes `saved`, and draws nothing.
  const unsaved = () => stack.own && steps.length > 0 && steps !== saved.current;

  /** The table and the keyboard go on where the page goes on. */
  const move = () => {
    setTurned({});
    requestAnimationFrame(() =>
      (notes.current?.querySelector<HTMLElement>('[data-next]') ?? found.current)?.focus({ preventScroll: true }),
    );
  };

  function answer(all: { field: FormField; answer: FormField['answer'] }[]) {
    const step = all.map(({ field }) => ({ field, before: field.answer }));
    for (const { field, answer } of all) field.answer = answer;
    setPlaying(false);
    setSteps([...steps, step]);
    move();
  }

  function undo() {
    for (const { field, before } of steps.at(-1)!) field.answer = before;
    setSteps(steps.slice(0, -1));
    move();
  }

  function remove(file: File) {
    const files = stack.files.filter((one) => one !== file);
    const forms = stack.forms.filter(({ from }) => from !== file);
    const gone = [...stack.gone, ...stack.forms.filter(({ from }) => from === file)];
    const asked = () => toTables(forms, gone).tables.flatMap(({ doubts }) => doubts).length;
    // An answer goes with its form, unless a question on another form would open again.
    for (const field of gone.flatMap(({ fields }) => fields.filter(({ answer }) => answer))) {
      const { answer } = field;
      const before = asked();
      field.answer = undefined;
      if (asked() > before) field.answer = answer;
    }
    const lost = new Set(gone.flatMap(({ fields }) => fields.filter(({ answer }) => !answer)));
    const kept = steps.map((step) => step.filter(({ field }) => !lost.has(field))).filter(({ length }) => length);
    if (!unsaved()) saved.current = kept;
    setSteps(kept);
    setStack({
      ...stack,
      files,
      forms,
      gone,
      problems: stack.problems.filter((one) => one.file !== file.name || files.some(({ name }) => name === file.name)),
      joined: stack.joined.filter(({ from }) => from !== file),
      note: `${file.name} is removed.`,
    });
    setSkipped(0);
    move();
  }

  function replay() {
    if (unsaved() && !confirm('Your answers are not in a download yet. Clear them?')) return;
    setStack(fresh());
    setSteps((saved.current = []));
    setSkipped(0);
    setTurned({});
    setPlaying(true);
    setRun(run + 1);
  }

  async function read(files: File[], as?: Joined['as']) {
    if (stop.current) waiting.current.push(...files);
    if (!files.length || stop.current) return;
    const before: Stack = stack.own ? stack : { ...fresh(), own: true, forms: [] };
    const same = (a: File) => (b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
    const news = as ? files : files.filter((file) => !before.files.some(same(file)));
    let done = 0;
    stop.current = new AbortController();
    setPlaying(false);
    setReading({ done, of: news.length });
    const got = await readForms(news, undefined, {
      as,
      signal: stop.current.signal,
      done: (n) => setReading({ done: (done = n), of: news.length }),
    });
    stop.current = undefined;
    setReading(undefined);
    if (as && !got.forms.length) return setStack({ ...stack, note: 'Stopped. Nothing has changed.' });
    const known = files.length - news.length;
    // A form keeps its place when somebody says what its file is. New ones come last.
    const [first] = news;
    const place = before.forms.findIndex((form) => form.from === first);
    const others = before.forms.filter((form) => form.from !== first);
    const forms = as ? others.toSpliced(place, 0, ...got.forms) : [...before.forms, ...got.forms];
    setStack({
      own: true,
      files: as ? before.files : [...before.files, ...news.slice(0, done)],
      forms,
      gone: before.gone,
      // The copy without a password has come, so nobody has to read about the first one any more.
      problems: [
        ...before.problems.filter(({ file }) => !got.forms.some((form) => form.from.name === file)),
        ...got.problems,
      ],
      joined: as ? before.joined.filter((one) => one.from !== first) : [...before.joined, ...got.joined],
      note:
        done < news.length
          ? `Stopped. ${count(done, 'file')} of ${news.length} ${done === 1 ? 'is' : 'are'} read.`
          : known
            ? `${count(known, 'file was', 'files were')} already in the table.`
            : undefined,
    });
    if (!stack.own) setSteps((saved.current = []));
    setSkipped(0);
    move();
  }

  function settle(one: Joined, as: Joined['as']) {
    if (as !== one.as) return void read([one.from as File], as);
    setStack({ ...stack, joined: stack.joined.filter((other) => other !== one) });
    move();
  }

  // The window has listeners that stay, and they need what is true now.
  const now = useRef({ read, answer, next });
  now.current = { read, answer, next };
  useEffect(() => {
    if (!reading) void now.current.read(waiting.current.splice(0));
  }, [reading]);
  useEffect(() => {
    // Files that were chosen, and an answer that was pressed, before this script was there.
    const early = [...(input.current?.files ?? [])];
    if (early.length) void now.current.read(early);
    else if (window.early !== undefined) {
      const { doubt } = now.current.next!;
      now.current.answer([{ field: doubt.field, answer: doubt.choices[Number(window.early)] }]);
    }
    window.started = true;
    // Next to the button a file would open in place of this page, so the whole window takes them.
    const files = (event: DragEvent) => {
      const some = event.dataTransfer?.types.includes('Files');
      if (some) event.preventDefault();
      return some;
    };
    const on = {
      dragover: (event: DragEvent) => files(event) && setOver(true),
      dragleave: (event: DragEvent) => !event.relatedTarget && setOver(false),
      drop: (event: DragEvent) => {
        setOver(false);
        if (files(event)) void now.current.read([...event.dataTransfer!.files]);
      },
    };
    for (const [name, listen] of Object.entries(on)) addEventListener(name as 'drop', listen);
    return () => {
      for (const [name, listen] of Object.entries(on)) removeEventListener(name as 'drop', listen);
    };
  }, []);

  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => unsaved() && event.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [stack, steps]);

  const name = stack.own ? 'forms' : 'grants';
  const sheets = () =>
    tables.map((table, i) => ({ name: tables.length > 1 ? `Table ${i + 1}` : 'Forms', rows: toRows(table) }));
  const save = (file: string, content: BlobPart) => {
    const url = URL.createObjectURL(new Blob([content]));
    Object.assign(document.createElement('a'), { href: url, download: file }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    saved.current = steps;
  };
  const downloads = table && (
    <div className="got" id="got">
      <button className="btn" id="xls" data-next onClick={() => save(`${name}.xlsx`, xlsx(sheets()))}>
        Download Excel
      </button>
      <button
        className="ol"
        id="csv"
        onClick={() => save(`${name}${tables.length > 1 ? `-${kind + 1}` : ''}.csv`, tableCsv(table))}
      >
        {tables.length > 1 ? `Download CSV of table ${kind + 1}` : 'Download CSV'}
      </button>
      {stack.own && open.length > 0 && (
        <p className="free">
          {count(open.length, 'cell')}
          {tables.length > 1 &&
            ` of ${tables.flatMap(({ doubts }, i) => (doubts.length ? `table ${i + 1}` : [])).join(' and ')}`}{' '}
          {open.length === 1 ? 'stays' : 'stay'} empty in the download. Its last column says why.
        </p>
      )}
      {stack.own && steps.length > 0 && (
        <button className="ol" onClick={undo}>
          Undo the last answer
        </button>
      )}
    </div>
  );

  // With my own forms it comes first: on a phone it stands above the table, which can be long.
  const card = (
    <div className="notes" ref={notes}>
      {stack.joined[0] ? (
        <HowMany key={stack.files.indexOf(stack.joined[0].from as File)} one={stack.joined[0]} settle={settle} />
      ) : next ? (
        <Ask
          key={`${next.doubt.form.file} ${next.doubt.column} ${steps.length}`}
          {...next}
          all={open.map(({ doubt }) => doubt)}
          own={stack.own}
          answer={answer}
          skip={open.length > 1 ? () => (setSkipped(skipped + 1), move()) : undefined}
        />
      ) : null}
      {(stack.own || !left) && downloads}
    </div>
  );

  return (
    <section
      className={`first${stack.own ? ' own' : ''}${playing ? ' play' : ''}${run === 1 ? ' begin' : ''}${over ? ' over' : ''}`}
      id="tool"
      // The question comes last. After it the opening is over, also when somebody turns the phone.
      onAnimationEnd={({ animationName }) => animationName === 'pop' && setPlaying(false)}
    >
      <div className="say">
        <h1>Turn a stack of filled forms into one spreadsheet</h1>
        <p className="sub">It shows you what looks wrong before you use it.</p>
      </div>
      <div className="act">
        <label className="btn">
          <input
            ref={input}
            type="file"
            id="file"
            accept="application/pdf,.pdf"
            multiple
            className="vh"
            disabled={!!reading}
            onChange={({ target }) => {
              void read([...(target.files ?? [])]);
              target.value = '';
            }}
          />
          <span className="big">{stack.own ? 'Drop more PDF forms here' : 'Drop your PDF forms here'}</span>
          <span className="small">{stack.own ? 'Choose more PDF forms' : 'Choose your PDF forms'}</span>
        </label>
        <button className="try" id="try" onClick={replay} disabled={!!reading}>
          {!stack.own ? 'Watch the six sample forms go in' : table ? 'Clear the table' : 'Back to the six sample forms'}
        </button>
        <p className="free">
          Free. Your files stay on your device.<span> You don't need Acrobat or an account.</span>
        </p>
      </div>
      {reading ? (
        <div className="reading">
          <p role="status">
            Reading {reading.done} of {count(reading.of, 'file')}
          </p>
          <progress value={reading.done} max={reading.of} aria-label="Files that are read" />
          <button className="ol" onClick={() => stop.current?.abort()}>
            Stop
          </button>
        </div>
      ) : (
        <div className="work" id="work" key={run}>
          {stack.own ? card : <Pile forms={stack.forms} />}
          <div className="tab">
            {tables.length > 1 && (
              <div className="kinds">
                <p>{note}</p>
                {tables.map(({ rows }, i) => (
                  <button key={i} aria-pressed={i === kind} onClick={() => setTurned({ kind: i })}>
                    Table {i + 1}, {count(rows.length, 'form')}
                  </button>
                ))}
              </div>
            )}
            {table && <Sheet table={table} from={from} at={asked} own={stack.own} joined={stack.joined} />}
            {table && table.rows.length > ROWS && (
              <p className="parts">
                Rows {from + 1} to {Math.min(from + ROWS, table.rows.length)} of{' '}
                {table.rows.length.toLocaleString('en')}
                <button className="ol" disabled={!from} onClick={() => setTurned({ kind, part: part - 1 })}>
                  Back
                </button>
                <button
                  className="ol"
                  disabled={from + ROWS >= table.rows.length}
                  onClick={() => setTurned({ kind, part: part + 1 })}
                >
                  Next
                </button>
              </p>
            )}
            <p className="sum" id="sum" role="status">
              <span>{count(stack.forms.length, stack.own ? 'form' : 'sample form')}</span>
              {table && <b id="ready">{count(ready, 'row')} ready</b>}
              {table && (
                <b className={left ? 'a' : ''} id="left">
                  {left ? count(left, 'question') : 'no question left'}
                </b>
              )}
            </p>
            {stack.own && (
              <div className="found" ref={found} tabIndex={-1}>
                <Found stack={stack} table={table} blank={blank} />
                {stack.files.length > 1 && <Remove files={stack.files} remove={remove} />}
              </div>
            )}
          </div>
          {!stack.own && card}
        </div>
      )}
    </section>
  );
}

/** The six sample forms, each beside its row. */
function Pile({ forms }: { forms: Form[] }) {
  const turn = [-2, 1.5, -1.5, 2, -1, 1.5];
  return (
    <div className="pile" aria-hidden="true">
      <b>Six sample forms</b>
      {forms.map(({ file, fields }, n) => {
        const last = fields.at(-1)!;
        return (
          <div className="fm" key={file} style={{ '--n': n, '--r': `${turn[n]}deg` } as CSSProperties}>
            <b>{file}</b>
            <i>
              {last.name} {last.shown[0]!.text}
            </i>
          </div>
        );
      })}
    </div>
  );
}

/** The rows that somebody still has to say something about. */
const waits = ({ rows, doubts }: Table, joined: Joined[]) =>
  new Set([
    ...doubts.map(({ row }) => row),
    ...rows.flatMap(({ form, blank }, r) => (blank || joined.some((one) => one.from === form.from) ? r : [])),
  ]);

/** The column that says whose row it is: the first one with words in it. */
const whose = ({ rows, columns }: Table) =>
  columns.findIndex((_, c) => rows.some(({ cells }) => cells[c]!.is === 'text' && /\p{L}{2}/u.test(cells[c]!.value)));

type SheetProps = { table: Table; from: number; at?: Doubt; own: boolean; joined: Joined[] };

function Sheet({ table, from, at, own, joined }: SheetProps) {
  const box = useRef<HTMLDivElement>(null);
  const cell = useRef<HTMLTableCellElement>(null);
  const open = waits(table, joined);
  const who = whose(table) + 1;
  const numbers = table.columns.map((_, c) => table.rows.some(({ cells }) => cells[c]!.is === 'number'));
  // The cell that is asked about comes into view, and only the table moves for it.
  useEffect(() => {
    const frame = box.current;
    if (!frame || !cell.current) return;
    frame.style.removeProperty('--room');
    const [outer, inner] = [frame.getBoundingClientRect(), cell.current.getBoundingClientRect()];
    frame.scrollTop += inner.top - outer.top - outer.height / 2;
    frame.scrollLeft += inner.left - outer.left - outer.width / 2;
    // The name stays, and the others slide under it. It gets wider, so that no other column is cut in two.
    const heads = [...frame.querySelectorAll('th')];
    const edge = heads.find(({ classList }) => classList.contains('who'))!.getBoundingClientRect().right;
    const ends = heads.map((head) => head.getBoundingClientRect());
    const cut = ends.find(({ left, right }) => left < edge - 1 && right > edge + 1);
    if (!cut || cut.right > cell.current.getBoundingClientRect().left + 1) return;
    frame.style.setProperty('--room', `${cut.right - edge}px`);
    frame.scrollLeft += cut.right - edge;
  }, [at]);
  const place = own ? { tabIndex: 0, role: 'region', 'aria-label': 'The table' } : {};
  return (
    <div className="box" ref={box} {...place}>
      <table className="t">
        <thead>
          <tr>
            <th className="st">
              <span className="vh">Ready</span>
            </th>
            {['File', ...table.columns].map((name, c) => (
              <th key={c} className={`c${c}${numbers[c - 1] ? ' n' : ''}${c === who ? ' who' : ''}`}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.slice(from, from + ROWS).map(({ file, cells }, i) => {
            const row = from + i;
            return (
              <tr key={row} className={open.has(row) ? 'rq' : ''} style={{ '--n': i } as CSSProperties}>
                <td className="st">{!open.has(row) && <Tick />}</td>
                <td className={who ? 'c0' : 'c0 who'}>{file}</td>
                {cells.map(({ value, is }, c) => {
                  const asked = at?.row === row && at.column === table.columns[c];
                  return (
                    <td
                      key={c}
                      ref={asked ? cell : undefined}
                      className={`c${c + 1}${numbers[c] ? ' n' : ''}${is === 'open' ? ' q' : ''}${asked ? ' now' : ''}${c + 1 === who ? ' who' : ''}`}
                    >
                      {is === 'open' ? (
                        // Empty like in the download. A value here would look decided.
                        <span id={asked ? 'cell' : undefined}>
                          ?<i className="vh"> waits for your answer</i>
                        </span>
                      ) : (
                        value
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Names in a row, and the rest of them behind a press: a hundred scans are one line, and all of them can be seen. */
function Names({ all }: { all: string[] }) {
  const [whole, setWhole] = useState(false);
  if (whole || all.length < 5) return all.join(', ');
  return (
    <>
      {all.slice(0, 3).join(', ')} and{' '}
      <button className="ol in" onClick={() => setWhole(true)}>
        {all.length - 3} more
      </button>
    </>
  );
}

/** What somebody has to know about the stack, and nobody has to answer. */
type FoundProps = { stack: Stack; table?: Table; blank: Set<Form> };

function Found({ stack: { problems, forms, note }, table, blank }: FoundProps) {
  const filled = table?.rows.filter(({ blank }) => !blank).length;
  const empty = (table?.gaps ?? [])
    .map(({ column, at }) => ({ column, at: at.filter(({ form }) => !blank.has(form)) }))
    .filter(({ at }) => at.length);
  const nowhere = empty.filter(({ at }) => at.length === filled && at.length > 1);
  const some = empty.filter((gap) => !nowhere.includes(gap));
  const gaps = some.map(({ column, at }) => (
    <li key={column}>
      <b>Empty:</b> {column} in <Names all={at.map(({ form }) => form.file)} />
    </li>
  ));
  return (
    <ul>
      {note && <li>{note}</li>}
      {blank.size > 0 && (
        <li>
          <b>Nothing filled in</b> on <Names all={[...blank].map(({ file }) => file)} />
        </li>
      )}
      {[...Map.groupBy(problems, ({ says }) => says)].map(([says, all]) => (
        <li key={says} className="ex">
          <b>
            <Names all={all.map(({ file }) => file)} />
          </b>
          {says}
        </li>
      ))}
      {!forms.length && problems.length > 0 && (
        <li>
          Your forms are on paper? <a href="#paper">There is another way.</a>
        </li>
      )}
      {gaps.slice(0, 3)}
      {gaps.length > 3 && (
        <li>
          <details>
            <summary>{count(gaps.length - 3, 'more column')} with empty cells</summary>
            <ul>{gaps.slice(3)}</ul>
          </details>
        </li>
      )}
      {nowhere.length > 0 && (
        <li>
          <b>Empty in every form:</b> <Names all={nowhere.map(({ column }) => column)} />
        </li>
      )}
    </ul>
  );
}

/** Takes one file out again: a wrong one, an empty one, or one that can't be read. */
function Remove({ files, remove }: { files: File[]; remove: (file: File) => void }) {
  const [at, setAt] = useState('');
  return (
    <form
      className="remove"
      onSubmit={(event) => {
        event.preventDefault();
        setAt('');
        remove(files[Number(at)]!);
      }}
    >
      <label htmlFor="remove">Take one file out:</label>
      <select id="remove" required value={at} onChange={({ target }) => setAt(target.value)}>
        <option value="">Choose a file</option>
        {files.map(({ name }, i) => (
          <option key={i} value={i}>
            {name}
          </option>
        ))}
      </select>
      <button className="ol">Remove</button>
    </form>
  );
}

/** Whose value it is, as long as that can stand in a sentence. */
function owner(table: Table, { row, form }: Doubt): string {
  const { value = '', is } = table.rows[row]!.cells[whose(table)] ?? {};
  return is === 'text' && /\p{L}{2}/u.test(value) && value.length <= 40 && !value.includes('\n') ? value : form.file;
}

/** "amount" is enough when there is only one column of them. */
function what({ rows, columns }: Table, column: string): string {
  const kinds = columns.map((_, c) =>
    rows.map(({ cells }) => cells[c]!.is).find((is) => is === 'date' || is === 'number'),
  );
  const kind = kinds[columns.indexOf(column)] as keyof typeof noun | undefined;
  // People reached is a number too, and nobody calls it an amount.
  const money = (c: number) => rows.some(({ cells }) => cells[c]!.is === 'number' && /\.\d/.test(cells[c]!.value));
  const alike = columns.filter((_, c) => kinds[c] === kind && (kind === 'date' || money(c)));
  return kind && alike.length === 1 && alike[0] === column ? noun[kind] : `“${column}”`;
}

type AskProps = {
  table: Table;
  doubt: Doubt;
  all: Doubt[];
  own: boolean;
  answer: (all: { field: FormField; answer: FormField['answer'] }[]) => void;
  skip?: () => void;
};

function Ask({ table, doubt, all, own, answer, skip }: AskProps) {
  const { form, field, at, says, choices } = doubt;
  const [look, setLook] = useState(false);
  const [typing, setTyping] = useState(false);
  const [forAll, setForAll] = useState(false);
  const pair = choices.some(({ from }) => from);
  const alike = all.filter(({ choices }) => choices.some(({ from }) => from));
  const pick = (picked: Choice) =>
    answer(
      forAll && picked.from
        ? alike.map(({ field, choices }) => ({ field, answer: choices.find(({ from }) => from === picked.from) }))
        : [{ field, answer: picked }],
    );
  const [file, ...pages] = choices.map(({ value }) => value || 'nothing');
  return (
    <div className="nq" id="ask">
      <h2 className="hand" id="askq" tabIndex={-1} data-next>
        Which {what(table, doubt.column)} goes in the sheet for {owner(table, doubt)}?
      </h2>
      <p className="why">
        {own && <b>{doubt.column}: </b>}
        {pair ? (
          <>
            When you open <span className="nw">{form.file}</span> you see {pages.join(' and ')}. The file also holds{' '}
            {file}, which nobody sees.
          </>
        ) : (
          <>
            {says} <span className="nw">({form.file})</span>
          </>
        )}
      </p>
      {pair && alike.length > 1 && (
        <label className="all">
          <input type="checkbox" checked={forAll} onChange={() => setForAll(!forAll)} />
          Use this answer for {alike.length === 2 ? 'both' : `all ${alike.length}`} questions like this.
        </label>
      )}
      <div className="pick">
        {choices.map((choice, i) => (
          <button key={i} data-answer={i} onClick={() => pick(choice)}>
            <span>
              {choice.from === 'file'
                ? 'Hidden in the file'
                : choice.from
                  ? 'Shown on the form'
                  : choices.length > 1
                    ? ''
                    : 'Keep it as it is'}
            </span>
            <b>{choice.says}</b>
          </button>
        ))}
        {own && choices.length === 1 && (
          <button onClick={() => setTyping(true)}>
            <b>Type it yourself</b>
          </button>
        )}
      </div>
      {typing && (
        <form
          className="type"
          onSubmit={(event) => {
            event.preventDefault();
            const value = String(new FormData(event.currentTarget).get('value')).trim();
            answer([{ field, answer: value ? { value } : { value, is: 'text' } }]);
          }}
        >
          <label>
            Your answer
            <input name="value" autoFocus autoComplete="off" />
          </label>
          <button>Use it</button>
        </form>
      )}
      <p className="ways">
        {at.box && (
          <button className="ol" aria-expanded={look} onClick={() => setLook(!look)}>
            Look at the form
          </button>
        )}
        {own && !typing && choices.length > 1 && (
          <button className="ol" onClick={() => setTyping(true)}>
            Type it yourself
          </button>
        )}
        {skip && (
          <button className="ol" onClick={skip}>
            Later
          </button>
        )}
      </p>
      {look && at.box && <Look file={form.from} page={at.page} box={at.box} />}
    </div>
  );
}

function HowMany({ one, settle }: { one: Joined; settle: (one: Joined, as: Joined['as']) => void }) {
  const { from, pages, forms, as } = one;
  const each = pages / forms;
  const answers = {
    forms: {
      guess: `${forms} forms, ${each > 1 ? `${each} pages each` : 'one on each page'}`,
      label: 'A row for each',
      says: `${forms} forms`,
    },
    pages: { guess: `one form with ${pages} pages`, label: 'One row', says: '1 form' },
  };
  // What it looks like comes first.
  const sides = as === 'forms' ? (['forms', 'pages'] as const) : (['pages', 'forms'] as const);
  return (
    <div className="nq" id="ask">
      <h2 className="hand" id="askq" tabIndex={-1} data-next>
        How many forms are in {from.name}?
      </h2>
      <p className="why">
        The same fields come again on {each > 1 ? `every ${each} pages` : 'every page'}. It looks like{' '}
        {answers[as].guess}.
      </p>
      <div className="pick">
        {sides.map((side) => (
          <button key={side} onClick={() => settle(one, side)}>
            <span>{answers[side].label}</span>
            <b>{answers[side].says}</b>
          </button>
        ))}
      </div>
    </div>
  );
}
