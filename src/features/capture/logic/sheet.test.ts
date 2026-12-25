import { describe, expect, it } from 'vitest';
import { parseQuickText, type FillContext } from '../../../core';
import { countSheet, gapOf, partsOf } from './count';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION } from './grid';
import { repeatName, repeatedRows } from './repeat';
import { batchInput, readyRows, withCheck } from './send';
import { COL_ACCOUNT, COL_KIND, aboutAll, commonOf, readLine, readRow, rowsOf, spread, splitRoute, tidyAmount, usualFor, writeCell, writeKind, type LineContext, type ListField, type SheetContext, type SheetRow } from './sheet';

const TODAY = '2026-12-24';
const list = (id: string, label: string, role: string, options: Array<[string, string, ('in' | 'out')?]>): ListField =>
  ({
    id, workspaceId: 'w', key: null, label, role, type: 'list', active: true, appliesTo: 'both', sortOrder: 0,
    options: options.map(([oid, l, side], i) => ({ id: oid, fieldId: id, key: null, label: l, color: null, active: true, mergedIntoId: null, appliesTo: side ?? 'both', sortOrder: i })),
  }) as unknown as ListField;
const category = list('cat', 'Categoría', 'category', [['ventas', 'Ventas', 'in'], ['fiados', 'Cobros de crédito', 'in'], ['otros-in', 'Otros', 'in'], ['mercancia', 'Mercancía', 'out'], ['suministros', 'Suministros', 'out'], ['otros-out', 'Otros', 'out']]);
const person = list('per', 'Persona', 'contact', [['alm', 'Almacenes del Norte']]);
const fields = [category, person];
const accounts = [
  { id: 'caja', name: 'Caja', type: 'cash' as const, archivedAt: null },
  { id: 'banco', name: 'Banco', type: 'bank' as const, archivedAt: null },
];
const shared = { accountId: 'caja', date: '2026-12-23', values: {} };
const ctx: SheetContext = {
  today: TODAY, locale: 'es-DO', minorDigits: 2, required: [], accounts, fields, shared,
  kindWord: (k) => (k === 'income' ? 'Entrada' : 'Salida'), transferWord: (a, b) => `De ${a} a ${b}`,
};
const habits = [
  { description: 'Hielo para la nevera', uses: 9, kind: 'expense', accountId: 'banco', lastValues: { cat: { type: 'list', optionId: 'suministros' } }, last: '2026-12-20' },
  { description: 'Ventas de la tarde', uses: 9, kind: 'income', accountId: 'caja', lastValues: { cat: { type: 'list', optionId: 'ventas' } }, last: '2026-12-20' },
] satisfies FillContext['habits'];
const money = (minor: number) => (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });
const line: LineContext = { today: TODAY, currency: { code: 'DOP', minorDigits: 2 }, accounts, fields, fill: { habits, fields, accounts }, accountId: 'caja', kind: 'expense', money, yes: 'sí', no: 'no' };

let seq = 0;
const row = (cells: Record<string, string>, more: Partial<SheetRow> = {}): SheetRow => ({ id: `r${(seq += 1)}`, cells, ...more });
const written = (text: string, more: Partial<LineContext> = {}): SheetRow[] => readLine(text, { ...line, ...more }).map((c) => row({}, c));
const closing = (rice: string): SheetRow[] =>
  ['+ventas de la mañana 8450', 'ventas de la tarde 11200', '+cobro de fiados 1300', `arroz y habichuelas almacenes del norte ${rice}`, 'hielo 350', 'depósito 12000 a banco'].flatMap((t) => written(t));

describe('un renglón escrito a mano', () => {
  it('pone cada cosa en su celda y toma de la costumbre la categoría, no la cuenta', () => {
    const [r] = written('hielo 350');
    expect(r?.cells).toEqual({ [COL_KIND]: 'expense', [COL_DESCRIPTION]: 'Hielo', [COL_AMOUNT]: '350.00', cat: 'Suministros' });
    expect(r?.usual).toEqual(['cat']);
    // «Hielo para la nevera» se pagó con Banco: aquí manda la cuenta de todas, que está a la vista.
    expect(readRow(written('hielo para la nevera 350')[0]!, ctx).accountId).toBe('caja');
  });
  it('lo que ya se sabe que entra, entra; salvo que la persona acabe de decir lo contrario', () => {
    expect(written('ventas de la tarde 11200')[0]?.cells[COL_KIND]).toBe('income');
    expect(written('hielo 350', { kind: 'income', kindSaid: true })[0]?.cells[COL_KIND]).toBe('income');
  });
  it('+ y − delante dicen si entra o sale', () => {
    expect(written('+propina 200')[0]?.cells).toMatchObject({ [COL_KIND]: 'income', [COL_DESCRIPTION]: 'Propina' });
    expect(written('- propina 200', { kind: 'income' })[0]?.cells[COL_KIND]).toBe('expense');
  });
  it('un depósito a otra cuenta es una transferencia desde la de todas', () => {
    const [r] = written('depósito 12000 a banco');
    expect(r?.cells).toMatchObject({ [COL_KIND]: 'transfer', [COL_ACCOUNT]: '→ Banco', [COL_AMOUNT]: '12,000.00' });
    expect(readRow(r!, ctx).draft).toEqual({ kind: 'transfer', fromAccountId: 'caja', toAccountId: 'banco', amountMinor: 1_200_000, date: '2026-12-23', description: 'Depósito' });
  });
  it('varias cosas en un renglón son varias filas; un número suelto entre comas, no', () => {
    expect(written('pan 100, leche 200').map((r) => r.cells[COL_AMOUNT])).toEqual(['100.00', '200.00']);
    expect(written('gasolina 1,500')).toHaveLength(1);
  });
  it('solo el monto también vale: se llama como su tipo', () => {
    expect(readRow(written('350')[0]!, ctx)).toMatchObject({ state: 'ok', description: 'Salida', minor: 35_000 });
  });
});

describe('una fila', () => {
  it('hereda la cuenta, la fecha y lo que se diga para todas; lo suyo manda', () => {
    const all = { ...ctx, shared: { ...shared, values: { per: 'Almacenes del Norte' } } };
    expect(readRow(row({ [COL_KIND]: 'expense', [COL_AMOUNT]: '100' }), all)).toMatchObject({ accountId: 'caja', date: '2026-12-23', values: { per: { optionId: 'alm' } }, own: { date: false, account: false } });
    expect(readRow(row({ [COL_KIND]: 'expense', [COL_AMOUNT]: '100', [COL_ACCOUNT]: 'Banco', [COL_DATE]: 'hoy' }), all)).toMatchObject({ accountId: 'banco', date: TODAY, own: { date: true, account: true } });
  });
  it('lo de todas que no vale para su tipo se queda fuera sin marcar la fila', () => {
    const all = { ...ctx, shared: { ...shared, values: { cat: 'Mercancía' } } };
    expect(readRow(row({ [COL_KIND]: 'income', [COL_AMOUNT]: '100' }), all)).toMatchObject({ state: 'ok', values: {} });
  });
  it('dos categorías con el mismo nombre: la de su tipo', () => {
    expect(readRow(row({ [COL_KIND]: 'expense', [COL_AMOUNT]: '1', cat: 'Otros' }), ctx).values).toEqual({ cat: { type: 'list', optionId: 'otros-out' } });
    expect(readRow(row({ [COL_KIND]: 'income', [COL_AMOUNT]: '1', cat: 'Otros' }), ctx).values).toEqual({ cat: { type: 'list', optionId: 'otros-in' } });
  });
  it('distingue lo que falta de lo que no vale, y la propuesta de lo confirmado', () => {
    expect(readRow(row({ [COL_KIND]: 'expense', [COL_DESCRIPTION]: 'Luz' }), ctx).state).toBe('lacks');
    expect(readRow(row({ [COL_KIND]: 'expense', [COL_AMOUNT]: 'dos mil' }), ctx).state).toBe('bad');
    expect(readRow(row({ [COL_KIND]: 'transfer', [COL_AMOUNT]: '5' }), ctx)).toMatchObject({ state: 'lacks', issues: [{ col: COL_ACCOUNT, issue: 'to' }] });
    expect(readRow(row({ [COL_KIND]: 'expense', [COL_AMOUNT]: '5' }, { ask: true }), ctx)).toMatchObject({ state: 'ask', draft: null });
    expect(readRow(row({ [COL_KIND]: 'expense' }), ctx).state).toBe('blank');
  });
  it('las cuentas de una transferencia se escriben juntas', () => {
    expect(splitRoute('Caja → Banco')).toEqual({ from: 'Caja', to: 'Banco' });
    expect(splitRoute('> ban')).toEqual({ from: '', to: 'ban' });
    expect(splitRoute('Banco')).toEqual({ from: 'Banco', to: null });
    expect(readRow(row({ [COL_AMOUNT]: '5', [COL_ACCOUNT]: 'Banco > caja' }), ctx)).toMatchObject({ kind: 'transfer', accountId: 'banco', toId: 'caja' });
    expect(readRow(row({ [COL_AMOUNT]: '5', [COL_ACCOUNT]: '→ Caja' }), ctx).issues).toEqual([{ col: COL_ACCOUNT, issue: 'same' }]);
  });
});

describe('cambiar una fila', () => {
  it('escribir un dato lo hace de la persona; escribir el monto confirma la propuesta', () => {
    const r = row({ [COL_AMOUNT]: '5', cat: 'Suministros' }, { usual: ['cat'], ask: true });
    expect(writeCell(r, 'cat', 'Mercancía')).toMatchObject({ ask: true });
    expect(writeCell(r, 'cat', 'Mercancía').usual).toBeUndefined();
    expect(writeCell(r, COL_AMOUNT, '6').ask).toBeUndefined();
  });
  it('cambiar el tipo quita lo que ya no vale', () => {
    const r = row({ [COL_KIND]: 'expense', [COL_AMOUNT]: '5', cat: 'Suministros', per: 'Almacenes del Norte' });
    expect(writeKind(r, 'income', fields, ctx).cells).toEqual({ [COL_KIND]: 'income', [COL_AMOUNT]: '5', per: 'Almacenes del Norte' });
    const moved = writeKind(r, 'transfer', fields, ctx).cells;
    expect(moved).toEqual({ [COL_KIND]: 'transfer', [COL_AMOUNT]: '5', [COL_ACCOUNT]: '' });
    expect(writeKind(row({ [COL_KIND]: 'transfer', [COL_ACCOUNT]: 'Banco → Caja' }), 'income', fields, ctx).cells[COL_ACCOUNT]).toBe('Banco');
  });
  it('lo escrito en el concepto se reparte, sin tocar lo que ya estaba puesto', () => {
    expect(spread(row({ [COL_DESCRIPTION]: 'hielo 350' }), line).cells).toMatchObject({ [COL_DESCRIPTION]: 'Hielo', [COL_AMOUNT]: '350.00', cat: 'Suministros' });
    const kept = spread(row({ [COL_DESCRIPTION]: 'Factura 1234', [COL_AMOUNT]: '90', cat: 'Mercancía' }), line);
    expect(kept.cells).toMatchObject({ [COL_DESCRIPTION]: 'Factura 1234', [COL_AMOUNT]: '90', cat: 'Mercancía' });
  });
  it('el monto queda como se lee', () => {
    expect(tidyAmount('1500+350', 'es-DO', 2, money)).toBe('1,850.00');
    expect(tidyAmount('dos mil', 'es-DO', 2, money)).toBe('dos mil');
  });
});

describe('lo que se propone en la hoja, igual que al traer', () => {
  const rule = { id: 'itbis', kind: 'vat' as const, appliesTo: 'both' as const, active: true, from: null, to: null, sortOrder: 0 };
  const taxes = { rules: new Map([['itbis', rule]]), own: new Map([['out|suministros|', ['itbis']]]), last: new Map() } as unknown as FillContext['taxes'];
  const taxed: SheetContext = { ...ctx, taxes };
  const typed = (concept: string, cells: Record<string, string> = {}) => spread(row({ [COL_KIND]: 'expense', [COL_DESCRIPTION]: concept, [COL_AMOUNT]: '350', ...cells }), line);

  it('el concepto que cambia se lleva lo que proponía y trae lo del nuevo', () => {
    const first = typed('hielo para la nevera');
    expect(first).toMatchObject({ cells: { cat: 'Suministros' }, usual: ['cat'] });
    const next = spread({ ...first, cells: { ...first.cells, [COL_DESCRIPTION]: 'otra cosa' } }, line);
    expect(next.cells.cat).toBeUndefined();
    expect(next.usual ?? []).toEqual([]);
  });
  it('lo que la persona quitó no vuelve en esa fila', () => {
    const gone = writeCell(typed('hielo para la nevera'), 'cat', '');
    expect(gone.declined).toEqual(['cat']);
    expect(spread(gone, line).cells.cat).toBe('');
    expect(usualFor(gone, line).cells.cat).toBe('');
  });
  it('a una fila de una tabla le llega lo habitual de su concepto, sin pisar lo que trae ni lo de todas', () => {
    const pasted = row({ [COL_KIND]: 'expense', [COL_DESCRIPTION]: 'Hielo para la nevera', [COL_AMOUNT]: '90' });
    expect(usualFor(pasted, line)).toMatchObject({ cells: { cat: 'Suministros' }, usual: ['cat'] });
    expect(usualFor({ ...pasted, cells: { ...pasted.cells, cat: 'Mercancía' } }, line).cells.cat).toBe('Mercancía');
    expect(usualFor(pasted, { ...line, shared: { cat: 'Mercancía' } }).cells.cat).toBeUndefined();
  });
  it('la fila lleva el impuesto de su categoría; quitada la categoría, se va con ella', () => {
    const r = typed('hielo para la nevera');
    expect(readRow(r, taxed).taxes).toEqual([{ taxId: 'itbis' }]);
    expect(readRow(writeCell(r, 'cat', ''), taxed).taxes ?? []).toEqual([]);
    expect(readRow(r, ctx).taxes ?? []).toEqual([]);
  });
});

describe('el cierre de caja contra su papel', () => {
  const read = (rows: SheetRow[]) => rows.map((r) => readRow(r, ctx));
  it('entradas menos salidas menos lo que se pasó a otra cuenta', () => {
    const count = countSheet(read(closing('4600')), 'caja');
    expect(count).toMatchObject({ inMinor: 2_095_000, outMinor: 495_000, movedMinor: -1_200_000, sumMinor: 400_000, ready: 6, oneSide: false });
    expect(gapOf(count, 220_000)).toEqual({ state: 'over', minor: 180_000 });
    expect(gapOf(countSheet(read(closing('6400')), 'caja'), 220_000).state).toBe('square');
  });
  it('no cuadra mientras quede una fila sin terminar, aunque la suma dé', () => {
    const rows = [...closing('6400'), row({ [COL_KIND]: 'expense', [COL_DESCRIPTION]: 'Funda' })];
    expect(gapOf(countSheet(read(rows), 'caja'), 220_000).state).toBe('pending');
  });
  it('las que tienen algo escrito y no monto se cuentan aparte', () => {
    const rows = [row({ [COL_KIND]: 'expense', [COL_DESCRIPTION]: 'Funda' }), row({ [COL_KIND]: 'expense', [COL_AMOUNT]: '10', [COL_DATE]: 'mañana no' })];
    expect(countSheet(read(rows), 'caja')).toMatchObject({ noAmount: 1, lacks: 0, bad: 1, ready: 0 });
  });
  it('completando un lote, lo ya guardado también suma y se compara con su total', () => {
    const rows = read(written('hielo 350'));
    const saved = [{ kind: 'expense' as const, accountId: 'caja', amountMinor: 15_000 }];
    const count = countSheet(rows, 'caja', 'net', saved);
    expect(count).toMatchObject({ sumMinor: 50_000, outMinor: 35_000, ready: 1, counted: 2 });
    expect(gapOf(count, 50_000).state).toBe('square');
  });
  it('solo entradas o solo salidas van sin signo; un papel sin filas no dice nada', () => {
    expect(countSheet(read([...written('pan 100, leche 200')]), 'caja')).toMatchObject({ sumMinor: 30_000, oneSide: true });
    expect(countSheet(read(closing('6400')), 'caja', 'in').sumMinor).toBe(2_095_000);
    // Lo que salió de la cuenta, también lo que se pasó a otra: es la regla del papel del núcleo.
    expect(countSheet(read(closing('6400')), 'caja', 'out').sumMinor).toBe(1_875_000);
    expect(gapOf(countSheet([], 'caja'), 0).state).toBe('none');
  });
  it('de qué es lo que va: el depósito aparte, con las filas de cada parte', () => {
    const parts = partsOf(read(closing('6400')), 'caja', 'cat');
    expect(parts.map((p) => [p.side, p.optionId ?? p.toId, p.minor, p.rowIds.length])).toEqual([
      ['in', 'ventas', 1_965_000, 2], ['in', null, 130_000, 1], ['out', null, -640_000, 1], ['out', 'suministros', -35_000, 1], ['moved', 'banco', -1_200_000, 1],
    ]);
  });
});

describe('lo que se repite', () => {
  const list = (id: string, role: string | null) => ({ id, role, type: 'list', options: [] }) as unknown as ListField;
  const row = (id: string, cells: Record<string, string>): SheetRow => ({ id, cells });
  it('se dice una vez si todas las que lo llevan dicen lo mismo; la categoría y la persona, nunca', () => {
    const fields = [list('cat', 'category'), list('per', 'contact'), list('pago', 'payment_method')];
    const rows = [row('1', { cat: 'Ventas', per: 'Ana', pago: 'Efectivo' }), row('2', { cat: 'Ventas', per: 'Ana', pago: 'Efectivo' }), row('3', {})];
    expect(commonOf(rows, fields)).toEqual([{ fieldId: 'pago', text: 'Efectivo', rowIds: ['1', '2'] }]);
    expect(commonOf([...rows, row('4', { pago: 'Tarjeta' })], fields)).toEqual([]);
    expect(commonOf(rows.slice(1), fields)).toEqual([]);
  });
});

describe('lo que se le manda al núcleo', () => {
  const rows = [...written('hielo 350'), ...written('depósito 12000 a banco'), row({ [COL_KIND]: 'expense', [COL_DESCRIPTION]: 'Funda' })];
  const results = rows.map((r) => readRow(r, ctx));
  const ready = readyRows(rows, results);
  it('solo las filas terminadas, con lo dicho en cada una, y cuántas se quedan', () => {
    const input = batchInput({ workspaceId: 'w', batchId: undefined, accountId: 'caja', date: '2026-12-23', label: 'Cierre', paperMinor: 1_235_000, mode: 'net', ready, leftOut: 1, required: [], taxLabel: '{rate} %' });
    expect(input).toMatchObject({
      accountId: 'caja', controlTotalMinor: 1_235_000, leftOut: 1,
      rows: [
        { kind: 'expense', amount: 35_000, accountId: 'caja', description: 'Hielo', values: { cat: { optionId: 'suministros' } } },
        { kind: 'transfer', amount: 1_200_000, accountId: 'caja', toAccountId: 'banco' },
      ],
    });
    expect(input).not.toHaveProperty('batchId');
  });
  it('lo que el libro no admite deja de estar listo; la misma respuesta no cambia el objeto', () => {
    const refused = withCheck(results[0]!, { refused: 'period_closed' });
    expect(refused).toMatchObject({ state: 'bad', draft: null, refused: 'period_closed' });
    expect(withCheck(results[0]!, { refused: 'period_closed' })).toBe(refused);
    expect(withCheck(results[0]!, {})).toBe(results[0]);
    expect(withCheck(results[0]!, undefined)).toBe(results[0]);
  });
  it('repetir: el monto es una propuesta y el nombre va sin la fecha de aquella vez', () => {
    const again = repeatedRows(
      [
        { kind: 'expense', amount: 35_000, proposed: true, description: 'Hielo', values: { cat: { type: 'list', optionId: 'suministros' } }, issues: [] },
        { kind: 'transfer', amount: 100, proposed: true, description: 'Depósito', toAccountId: 'banco', issues: [] },
      ],
      { accounts, fields, accountId: 'caja', money, yes: 'sí', no: 'no', makeId: () => `p${(seq += 1)}` },
    );
    expect(again.map((r) => readRow(r, ctx))).toMatchObject([{ state: 'ask', minor: 35_000, values: { cat: { optionId: 'suministros' } } }, { state: 'ask', toId: 'banco' }]);
    expect(['Ventas del 01/10', 'Nómina 15 nov', 'Cierre de caja', 'Compras de diciembre', '2026'].map(repeatName)).toEqual(['Ventas', 'Nómina', 'Cierre de caja', 'Compras', '2026']);
  });
});

describe('un papel entero en texto', () => {
  const read = (text: string) => ({ result: parseQuickText(text, { today: TODAY, currency: { code: 'DOP', minorDigits: 2 }, accounts, fields, suggestions: [] }), fields });
  it('su total es lo que suma el papel y su título pone la fecha: ninguno de los dos es una fila', () => {
    const all = aboutAll(read('Cierre 23 dic\nventas 18450\nhielo 350\nluz 4,200\nTotal RD$ 7,500.00'), ctx);
    expect(all).toMatchObject({ totalMinor: 750_000, date: '2026-12-23' });
    expect(all.drafts.map((d) => d.amountMinor?.value)).toEqual([1_845_000, 35_000, 420_000]);
  });
  it('con dos totales, o sin título, no se adivina', () => {
    expect(aboutAll(read('pan 100\nleche 200\nTotal 300\nluz 50\ngas 70\nTotal 120'), ctx).totalMinor).toBeNull();
    const all = aboutAll(read('pan 100\nleche\nluz 50'), ctx);
    expect([all.date, all.drafts.length]).toEqual([null, 3]);
  });
});

describe('lo que no vale en una fila', () => {
  const extra = [
    ...fields,
    { ...person, id: 'paga', label: 'Pagado', role: null, type: 'bool', options: [] }, { ...person, id: 'kilos', label: 'Kilos', role: null, type: 'number', options: [] }, { ...person, id: 'vence', label: 'Vence', role: null, type: 'date', options: [] },
  ] as unknown as ListField[];
  const all = { ...ctx, fields: extra };
  const issues = (cells: Record<string, string>, c: SheetContext = all) => readRow(row({ [COL_KIND]: 'expense', [COL_AMOUNT]: '100', ...cells }), c);
  it('señala la columna y no deja guardar la fila', () => {
    for (const [cells, col, issue] of [
      [{ cat: 'Ventas' }, 'cat', 'applies'], [{ cat: 'Nada' }, 'cat', 'option'], [{ [COL_ACCOUNT]: 'Cooperativa' }, COL_ACCOUNT, 'account'], [{ [COL_DATE]: '45/80' }, COL_DATE, 'date'],
      [{ paga: 'quizá' }, 'paga', 'bool'], [{ kilos: 'muchos' }, 'kilos', 'number'], [{ vence: 'pronto' }, 'vence', 'date'], [{ [COL_ACCOUNT]: '→ Caja' }, COL_ACCOUNT, 'same'],
    ] as const) expect(issues(cells as Record<string, string>)).toMatchObject({ state: 'bad', draft: null, issues: [{ col, issue }] });
  });
  it('un sí o no, un número y una fecha se guardan como tales', () => {
    expect(issues({ paga: 'sí', kilos: '12.5', vence: '30/12/2026' })).toMatchObject({ state: 'ok', values: { paga: { type: 'bool', value: true }, vence: { type: 'date', value: '2026-12-30' } } });
  });
  it('lo que el espacio exige falta en un gasto y no en una transferencia', () => {
    const must = { ...all, required: ['cat'] };
    expect(issues({}, must)).toMatchObject({ state: 'lacks', draft: null, issues: [{ col: 'cat', issue: 'required' }] });
    expect(issues({ [COL_KIND]: 'transfer', [COL_ACCOUNT]: '→ Banco' }, must).state).toBe('ok');
  });
  it('escribir en una celda dudosa le quita la duda y deja las demás', () => {
    expect(writeCell(row({ cat: 'Mercancía' }, { check: ['cat', COL_DATE] }), 'cat', 'Suministros').check).toEqual([COL_DATE]);
  });
  it('cada fila de un texto sabe de qué renglón y de qué papel salió', () => {
    const reading = { result: parseQuickText('pan 100\n\nleche 200', { today: TODAY, currency: { code: 'DOP', minorDigits: 2 }, accounts, fields, suggestions: [] }), fields };
    expect(rowsOf(reading, line, () => 'x', 'papel').map((r) => [r.line, r.paper])).toEqual([[0, 'papel'], [2, 'papel']]);
  });
});

it('en una lista, lo que no dice si entra o sale se avisa hasta que se elige el tipo', () => {
  const reading = { result: parseQuickText('pagué 1,200 de internet\nzunchos 45', { today: TODAY, currency: { code: 'DOP', minorDigits: 2 }, accounts, fields, suggestions: [] }), fields };
  const [paid, unsaid] = rowsOf(reading, line, () => 'x');
  expect(paid?.check).toBeUndefined();
  expect(unsaid?.check).toEqual([COL_KIND]);
  expect(writeKind(unsaid!, 'expense', fields, ctx).check).toBeUndefined();
});
