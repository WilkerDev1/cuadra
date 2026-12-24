import { describe, expect, it } from 'vitest';
import type { CategoryType, FiscalDocument, FiscalIssue, FiscalMonth, It1Sheet, MonthObligation, SheetBox } from '../../core';
import { accountOf, boxText, correctable, currentFix, dueGroups, firstFixes, fixesOf, fixKey, ir17Total, isBalance, it1Ids, it1Parts, looksLikeEcf, monthIn, proposals, rangeNumber, sequenceTone, sinceMonths, subjectOf, whyBlocked, withheldLabel, without } from './model';

const obligation = (o: Partial<MonthObligation>): MonthObligation =>
  ({ key: '606', period: '2026-11', dueDate: '2026-12-15', confirmed: true, whenEmpty: 'file_zero', installment: null, note: null, state: 'pending', filing: null, deliverable: true, figures: null, changes: [], ...o }) as MonthObligation;
const issue = (o: Partial<FiscalIssue>): FiscalIssue =>
  ({ code: 'missing', fix: { do: 'add_voucher' }, ref: { type: 'movement', id: 'm1' }, target: null, voucherId: null, others: [], date: '2026-11-10', contact: null, description: '', totalMinor: 0, data: {}, ...o }) as FiscalIssue;
const box = (b: Partial<SheetBox> & { box: string }): SheetBox => ({ amountMinor: 0, ids: [], of: [], from: 'entries', ...b }) as SheetBox;
const doc = (d: Partial<FiscalDocument>): FiscalDocument =>
  ({ id: 'd', ids: ['d'], ref: { type: 'movement', id: 'd' }, side: 'purchase', number: 'B0100000001', date: '2026-11-01', description: '', contact: { id: 'c1', name: 'Ana' }, baseMinor: 0, vatMinor: 0, vatWithheldMinor: 0, isrWithheldMinor: 0, totalMinor: 0, ...d }) as FiscalDocument;

describe('el mes que se enseña', () => {
  const today = '2026-12-23';
  it('un mes pedido es ese; sin pedir, el que toca presentar', () => {
    expect(monthIn({ from: '2026-10-01', to: '2026-10-31' }, '2026-11', today)).toBe('2026-10');
    expect(monthIn({ from: '2026-01-01', to: '2026-12-31' }, undefined, today)).toBeUndefined();
    expect(monthIn({ from: '2026-01-01', to: '2026-12-31' }, '2026-11', today)).toBe('2026-11');
  });
  it('en un periodo largo, el último que ya empezó', () => {
    expect(monthIn({ from: '2025-01-01', to: '2025-12-31' }, '2026-11', today)).toBe('2025-12');
    expect(monthIn({ from: null, to: '2027-06-30' }, '2027-07', today)).toBe('2026-12');
  });
});

describe('lo que vence', () => {
  it('junta lo del mismo día, y lo que no tiene día va al final de su mes', () => {
    const groups = dueGroups([obligation({ key: 'it1', dueDate: '2026-12-21' }), obligation({ key: 'tss', dueDate: '2026-12-03', confirmed: false }), obligation({}), obligation({ key: '607' })]);
    expect(groups.map((g) => [g.confirmed, g.items.map((o) => o.key)])).toEqual([[true, ['606', '607']], [true, ['it1']], [false, ['tss']]]);
  });
});

describe('la cuenta del ITBIS', () => {
  const vat = (v: Partial<FiscalMonth['vat']>) => ({ vat: { chargedMinor: 100, advancedMinor: 30, withheldMinor: 0, carried: { amountMinor: 0 }, withholdingToPayMinor: 0, totalMinor: 70, newCreditMinor: 0, ...v } }) as FiscalMonth;
  it('las líneas suman lo que se paga', () => {
    const a = accountOf(vat({ withheldMinor: 20, withholdingToPayMinor: 5, totalMinor: 55 }));
    expect(a.kind).toBe('pay');
    expect(a.lines.reduce((s, l) => s + l.minor, 0)).toBe(a.minor);
  });
  it('a favor y con retenciones que pagar, se paga lo retenido y se dice lo que queda', () => {
    const a = accountOf(vat({ chargedMinor: 10, advancedMinor: 30, withholdingToPayMinor: 5, totalMinor: 5, newCreditMinor: 20 }));
    expect(a).toMatchObject({ kind: 'pay', minor: 5, alsoCreditMinor: 20 });
    expect(accountOf(vat({ chargedMinor: 10, totalMinor: 0, newCreditMinor: 20 }))).toMatchObject({ kind: 'credit', minor: 20, alsoCreditMinor: 0 });
  });
});

describe('arreglar de uno en uno', () => {
  const month = (issues: FiscalIssue[], taxId: NonNullable<FiscalMonth['profile']>['taxId'] = null) => ({ issues, profile: { taxId }, obligations: [obligation({})] }) as unknown as FiscalMonth;
  it('primero lo que arregla más de una vez, y lo ya presentado no es un pendiente', () => {
    const list = fixesOf(month([issue({}), issue({ code: 'untyped', fix: { do: 'set_type', optionId: 'cat' } }), issue({ code: 'month_filed', fix: { do: 'refile', obligation: '606' } })]));
    expect(list.map((f) => f.code)).toEqual(['own_tax_id', 'untyped', 'missing']);
  });
  it('lo dejado para luego no vuelve a salir solo, y lo que se pide va delante', () => {
    const list = fixesOf(month([issue({}), issue({ ref: { type: 'movement', id: 'm2' } })], { kind: 'rnc', value: '130555011' }));
    const [a, b] = list.map(fixKey) as [string, string];
    expect(currentFix(list, new Set(), null)).toBe(list[0]);
    expect(currentFix(list, new Set([a]), null)).toBe(list[1]);
    expect(currentFix(list, new Set(), b)).toBe(list[1]);
    expect(currentFix(list, new Set([a, b]), null)).toBeNull();
  });
  it('arreglado algo, sigue con lo que le quede a ese movimiento antes de pasar a otro', () => {
    const list = fixesOf(month([issue({}), issue({ code: 'no_tax_id', fix: { do: 'add_tax_id', contactId: 'c1' }, ref: { type: 'movement', id: 'm2' } })], { kind: 'rnc', value: '130555011' }));
    // El que se miraba ya no está: se arregló, y era de «m2».
    expect(currentFix(list, new Set(), null, { key: 'missing:m2:', paper: 'm2' })).toBe(list[1]);
    expect(currentFix(list, new Set(), null, { key: fixKey(list[1]!), paper: 'm2' })).toBe(list[1]);
  });
  it('las partes del IT-1 van por número de casilla, como el formulario', () => {
    const boxes = [box({ box: '30', amountMinor: 1 }), box({ box: '21', amountMinor: 1 }), box({ box: '25', amountMinor: 1 })];
    expect(it1Parts({ annex: [], boxes, paid: { local: [], services: [], imports: [] } }, false).flatMap((p) => p.rows.map((b) => b.box))).toEqual(['21', '25', '30']);
  });
  it('el nombre no se repite debajo del título', () => {
    expect(without('Cobro de factura — Cooperativa', 'Cooperativa')).toBe('Cobro de factura');
    expect(without('Tóner', '')).toBe('Tóner');
  });
  it('cada una dice de cuál es: el concepto y la persona, o lo que haya', () => {
    const who = { id: 'c1', name: 'Ferretería Ejemplo' };
    expect(subjectOf(issue({ description: 'Tóner', contact: who, totalMinor: 500 }))).toEqual({ name: 'Tóner', who: who.name, totalMinor: 500 });
    expect(subjectOf(issue({ description: 'Arreglo — Ferretería Ejemplo', contact: who })).who).toBeNull();
    expect(subjectOf(issue({ contact: who }))).toMatchObject({ name: who.name, who: null, totalMinor: null });
    expect(subjectOf(issue({ data: { number: 'B0100000009' } })).name).toBe('B0100000009');
    expect(subjectOf(issue({ code: 'own_gap', data: { from: 'B0100000002', to: 'B0100000004' } })).name).toBe('B0100000002 – B0100000004');
  });
  it('con muchas, las primeras y cuántas más; nunca «y 1 más»', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => issue({ ref: { type: 'movement', id: `m${i}` } }));
    expect([2, 3, 4, 5, 12].map((n) => firstFixes(many(n))).map((f) => [f.shown.length, f.more])).toEqual([[2, 0], [3, 0], [4, 0], [3, 2], [3, 9]]);
  });
  it('lo retenido dice de qué impuesto es', () => {
    expect([[0, 0], [5, 0], [0, 5], [5, 5]].map(([vatMinor, isrMinor]) => withheldLabel('made', { vatMinor: vatMinor!, isrMinor: isrMinor! }))).toEqual(['taxes.withheld.made', 'taxes.withheld.made.vat', 'taxes.withheld.made.isr', 'taxes.withheld.made.both']);
  });
  it('el primer mes que se declara se elige de una lista, también si es más viejo', () => {
    expect(sinceMonths('2026-12', null).slice(0, 3)).toEqual(['2026-12', '2026-11', '2026-10']);
    expect(sinceMonths('2026-12', null)).toHaveLength(61);
    expect(sinceMonths('2026-12', '2019-03').at(-1)).toBe('2019-03');
  });
  it('una nota corrige un comprobante de la misma persona, del mismo lado y no posterior', () => {
    const note = doc({ id: 'n', ref: { type: 'movement', id: 'n' }, number: 'B0400000001', date: '2026-11-20' });
    const docs = [note, doc({ id: 'a' }), doc({ id: 'b', date: '2026-11-10' }), doc({ id: 'c', date: '2026-11-25' }), doc({ id: 'd', side: 'sale' }), doc({ id: 'e', contact: { id: 'c2', name: 'Luis' } }), doc({ id: 'f', number: null })].map((d) => ({ ...d, ref: { type: 'movement' as const, id: d.id } }));
    expect(correctable(docs, issue({ ref: { type: 'movement', id: 'n' }, contact: note.contact, date: note.date })).map((d) => d.id)).toEqual(['b', 'a']);
  });
});

describe('las casillas', () => {
  it('de un total se baja a los documentos de sus partes', () => {
    const sheet = { annex: [box({ box: 'A1', ids: ['x'] })], boxes: [box({ box: '16', ids: ['a', 'b'] }), box({ box: '21', of: ['16'] })], paid: { local: [], services: [], imports: [] } } as unknown as It1Sheet;
    expect([...it1Ids(sheet, '21')].sort()).toEqual(['a', 'b']);
  });
  it('un saldo se explica con otras casillas, y no con documentos', () => {
    expect(isBalance('it1', { box: '26', from: 'entries' })).toBe(true);
    expect(isBalance('it1', { box: '21', from: 'entries' })).toBe(false);
    expect(isBalance('it1', { box: 'A26', from: 'entries' })).toBe(false);
  });
  it('los totales del IR-17 se nombran por su orden, sea cual sea su número', () => {
    const boxes = [box({ box: '2' }), box({ box: '25', from: 'boxes' as SheetBox['from'] }), box({ box: '33', from: 'boxes' as SheetBox['from'] })];
    expect(ir17Total(boxes, '33')).toBe(8);
  });
  it('se copia como la pide la Oficina Virtual', () => {
    expect([0, 5, 123456789, -250].map(boxText)).toEqual(['0.00', '0.05', '1234567.89', '-2.50']);
  });
});

it('por qué no sale el archivo, sin repetir', () => {
  const problem = (code: string, severity: string) => ({ code, severity, ref: null }) as never;
  const problems = [problem('party_missing', 'blocks'), problem('party_missing', 'blocks'), problem('late_document', 'warns')];
  expect(whyBlocked({ text: null, problems }).map((b) => [b.code, b.count])).toEqual([['party_missing', 2]]);
  expect(whyBlocked({ text: '606|', problems }).map((b) => b.code)).toEqual(['late_document']);
});

it('propone el tipo solo a lo que no lo tiene', () => {
  const category = (label: string, purchaseType: number | null) => ({ optionId: label, label, appliesTo: 'out', purchaseType, incomeType: null, active: true }) as CategoryType;
  expect(proposals([category('Alquiler', null), category('Seguros', 11), category('Zzz', null)])).toEqual([{ optionId: 'Alquiler', side: 'purchase', type: 3 }]);
});

describe('mis comprobantes', () => {
  it('el rango se escribe con el número entero o solo con su final', () => {
    expect(['B0100000120', '120', ' 00000120 ', 'e310000000007', '0', 'abc', ''].map(rangeNumber)).toEqual([120, 120, 120, 7, null, null, null]);
  });
  it('avisa cuando quedan pocos o vencen pronto', () => {
    const s = { state: 'active' as const, from: 1, to: 100, remaining: 50, expiresOn: '2027-12-31' };
    expect(sequenceTone(s, '2026-12-23')).toBe('ok');
    expect(sequenceTone({ ...s, remaining: 10 }, '2026-12-23')).toBe('warn');
    expect(sequenceTone({ ...s, expiresOn: '2027-01-15' }, '2026-12-23')).toBe('warn');
    expect(sequenceTone({ ...s, state: 'closed' }, '2026-12-23')).toBe('off');
  });
  it('un enlace o un XML no son un número', () => {
    expect(['https://ecf.dgii.gov.do/x', ' <?xml version="1.0"?>', 'B0100000001'].map(looksLikeEcf)).toEqual([true, true, false]);
  });
});
