import { describe, expect, it } from 'vitest';
import type { CategoryType, Filing, FiscalDocument, FiscalIssue, FiscalMonth, It1Sheet, MonthObligation, SheetBox } from '../../core';
import { accountOf, boxText, correctable, currentFix, dueGroups, firstFixes, fixesOf, fixKey, from607, heldIsr, ir17Filled, ir17Total, isBalance, it1Box, it1Count, it1Filled, it1Ids, it1Parts, locksWhenClosed, looksLikeEcf, markStart, monthIn, paperLock, paperOver, proposals, rangeNumber, sequenceTone, sinceClosed, sinceMonths, subjectOf, whyBlocked, withheldLabel, without } from './model';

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
    expect(it1Parts({ annex: [], boxes, paid: { local: [], services: [], imports: [] }, proportionBp: null }, false).flatMap((p) => p.rows.map((b) => b.box))).toEqual(['21', '25', '30']);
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

describe('qué casilla se escribe a mano y cuál la calcula el formulario (docs/FISCAL.md)', () => {
  const written = (boxes: string[], from607 = false) => boxes.filter((b) => it1Filled(b, from607) === 'hand');

  it('en el Anexo A, los totales y lo que sale de otras no se escriben', () => {
    // La A32, ITBIS percibido, no está habilitada: como la 59.
    expect(written(['A1', 'A9', 'A10', 'A11', 'A12', 'A18', 'A19', 'A20', 'A25', 'A26', 'A27', 'A31', 'A32', 'A33', 'A43', 'A44'])).toEqual(['A1', 'A9', 'A10', 'A12', 'A18', 'A20', 'A25', 'A27', 'A31', 'A43']);
    expect(written(['A45', 'A46', 'A47', 'A48', 'A49', 'A50', 'A51', 'A52', 'A53', 'A54', 'A55', 'A56'])).toEqual(['A45', 'A46', 'A47', 'A49', 'A50', 'A51', 'A53', 'A54']);
  });
  it('en el IT-1, lo cobrado, lo deducible y lo retenido lo saca el formulario', () => {
    expect(written(['1', '2', '5', '6', '7', '8', '10', '11', '15', '16', '21', '22', '23', '24', '25', '26', '28', '29', '30', '31', '32', '33', '34'])).toEqual(['2', '5', '8', '11', '15', '28', '29', '31', '32']);
    expect(written(['35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46', '47', '48', '50', '59', '60', '61', '62', '66', '67', '68'])).toEqual(['37', '39', '40', '42', '43', '44', '45', '47', '48', '61', '66']);
  });
  it('quien no factura electrónico no escribe de la A1 a la A8: la Oficina Virtual las saca del 607', () => {
    expect(['A1', 'A8', 'A9', 'A44'].map((b) => it1Filled(b, true))).toEqual(['sent', 'sent', 'hand', 'sent']);
    expect(written(['A1', 'A2'], false)).toEqual(['A1', 'A2']);
    const profile = (billing: string, unknown: string[] = []) => ({ billing, unknown }) as never;
    expect([profile('paper'), profile('electronic'), profile('mixed'), profile('paper', ['billing']), null].map(from607)).toEqual([true, false, false, false, false]);
  });
  it('de la A1 a la A10 también se escribe cuántos comprobantes son', () => {
    expect(it1Count(box({ box: 'A1', ids: ['a', 'b', 'c'] }))).toBe(3);
    expect(it1Count(box({ box: 'A10', ids: ['a'] }))).toBe(1);
    expect(it1Count(box({ box: 'A12', ids: ['a'] }))).toBeNull();
    expect(it1Count(box({ box: '11', ids: ['a'] }))).toBeNull();
  });
  it('en el IR-17 se escriben los conceptos, lo que se compensa o se pagó antes y los cargos; los totales no', () => {
    const boxes = [box({ box: '2' }), ...Array.from({ length: 13 }, (_, i) => box({ box: String(25 + i), from: 'formula' }))];
    expect(boxes.filter((b) => ir17Filled(boxes, b) === 'hand').map((b) => b.box)).toEqual(['2', '30', '31', '32', '35', '36']);
  });
});

describe('el ITBIS pagado en compras (Anexo A, 43 a 56)', () => {
  const paid = {
    local: [box({ box: 'A50', amountMinor: 1800, ids: ['a'] }), box({ box: 'A45', amountMinor: 0 }), box({ box: 'A52', amountMinor: 1800, from: 'formula', of: ['A49', 'A50', 'A51'] }), box({ box: 'A56', amountMinor: 1800, from: 'formula', of: ['A52', 'A55'] })],
    services: [box({ box: 'A50', amountMinor: 900, ids: ['b'] }), box({ box: 'A52', amountMinor: 900, from: 'formula', of: ['A49', 'A50', 'A51'] }), box({ box: 'A56', amountMinor: 900, from: 'formula', of: ['A52', 'A55'] })],
    imports: [],
  };
  const sheet = { annex: [box({ box: 'A33', amountMinor: 1 }), box({ box: 'A43', amountMinor: 5 }), box({ box: 'A44', amountMinor: 7 })], boxes: [box({ box: '1', amountMinor: 1 })], paid, proportionBp: 8735 };

  it('sale después de lo retenido y antes del IT-1, casilla por casilla y columna por columna', () => {
    const parts = it1Parts(sheet, false);
    expect(parts.map((p) => p.id)).toEqual(['withheld', 'info', 'paid', 'income']);
    expect(parts[1]!.rows.map((b) => b.box)).toEqual(['A43', 'A44']);
    expect(parts[2]!.rows.map((b) => `${b.box} ${b.column} ${b.amountMinor}`)).toEqual(['A50 local 1800', 'A50 services 900', 'A52 local 1800', 'A52 services 900', 'A56 local 1800', 'A56 services 900']);
  });
  it('el coeficiente solo cuando hace falta: ventas gravadas y exentas, o ITBIS en proporcionalidad', () => {
    const at = (proportionBp: number | null, a53 = 0) => it1Parts({ ...sheet, proportionBp, paid: { ...paid, local: [...paid.local, box({ box: 'A53', amountMinor: a53 })] } }, false).find((p) => p.id === 'paid')!.coefficientBp;
    expect([at(10_000), at(0), at(null), at(8735), at(10_000, 100), at(0, 100)]).toEqual([null, null, null, 8735, 10_000, 0]);
  });
  it('lo que hay detrás de una casilla del pagado son los documentos de sus tres columnas', () => {
    expect([...it1Ids(sheet, 'A50')].sort()).toEqual(['a', 'b']);
    expect([...it1Ids(sheet, 'A56')].sort()).toEqual(['a', 'b']);
    expect(it1Box(sheet, 'A50')).toMatchObject({ box: 'A50', amountMinor: 2700 });
    expect(it1Box(sheet, 'A33')).toMatchObject({ amountMinor: 1 });
    expect(it1Box(sheet, 'A45')).toMatchObject({ amountMinor: 0 });
    expect(it1Box(sheet, 'A99')).toBeUndefined();
  });
});

describe('volver a marcar lo presentado empieza por lo que se declaró', () => {
  const filing = (f: Partial<Filing>) => ({ status: 'filed', filedAt: '2026-07-19', reference: '12345', figures: { newCreditMinor: 100_000 }, ...f }) as Filing;
  it('la fecha, el número y el saldo de la marca, no los de hoy', () => {
    expect(markStart(filing({}), 0, '2026-12-23')).toEqual({ date: '2026-07-19', reference: '12345', creditMinor: 100_000 });
  });
  it('sin marca, o marcado como que no tocaba, lo de hoy', () => {
    expect(markStart(undefined, 500, '2026-12-23')).toEqual({ date: '2026-12-23', reference: '', creditMinor: 500 });
    expect(markStart(filing({ status: 'not_applicable' }), 500, '2026-12-23')).toEqual({ date: '2026-12-23', reference: '', creditMinor: 500 });
    expect(markStart(filing({ figures: null }), 500, '2026-12-23').creditMinor).toBe(500);
  });
});

describe('arreglar un pago al exterior', () => {
  const m = (lines: Array<{ ref: string; contact: string }>) => ({ withheld: { made: { isr: lines.map((l) => ({ ref: { type: 'movement', id: l.ref }, contact: { id: l.contact, name: 'x' } })) } } }) as unknown as FiscalMonth;
  it('se le retuvo ISR al movimiento, o a esa persona en el mes (a crédito, el ISR va en el pago)', () => {
    const fix = issue({ ref: { type: 'movement', id: 'm1' }, contact: { id: 'c1', name: 'Ana' } });
    expect(heldIsr(m([{ ref: 'm1', contact: 'c9' }]), fix)).toBe(true);
    expect(heldIsr(m([{ ref: 'pago', contact: 'c1' }]), fix)).toBe(true);
    expect(heldIsr(m([{ ref: 'otro', contact: 'c2' }]), fix)).toBe(false);
    expect(heldIsr(m([]), issue({ contact: null }))).toBe(false);
  });
});

describe('en un periodo cerrado', () => {
  it('la hoja de un comprobante se bloquea por la fecha del movimiento o por el mes en que se informa', () => {
    const paper = { docDate: '2026-05-20', reportMonth: '2026-05' };
    expect(paperLock('2026-06-10', paper, '2026-05-31')).toBe('paper');
    expect(paperLock('2026-05-10', paper, '2026-05-31')).toBe('movement');
    // Llegó tarde y se informa en junio, que sigue abierto.
    expect(paperLock('2026-06-10', { docDate: '2026-05-20', reportMonth: '2026-06' }, '2026-05-31')).toBeNull();
    expect(paperLock('2026-06-10', paper, null)).toBeNull();
  });
  it('anular números perdidos tampoco se puede', () => {
    expect((['void_unused', 'add_voucher', 'set_type', 'card_withheld'] as const).map((a) => locksWhenClosed(a))).toEqual([true, true, false, true]);
  });
  it('lo escrito en un papel de varios movimientos se mide con el papel entero', () => {
    const small = { amountMinor: 1_180, vatMinor: 180 };
    const rest = { amountMinor: 26_600, vatMinor: 3_600 };
    expect(paperOver(small, 3_000, { amountMinor: 0, vatMinor: 0 })).toBe(true);
    expect(paperOver(small, 3_000, rest)).toBe(false);
    expect(paperOver(small, 24_001, rest)).toBe(true);
    // El ITBIS sí es de este movimiento, sepa o no lo que suma el resto.
    expect(paperOver({ ...small, vatMinor: 1_181 }, 0, rest)).toBe(true);
    expect(paperOver({ ...small, vatMinor: 1_181 }, 0, null)).toBe(true);
    expect(paperOver(small, 3_000, null)).toBe(false);
  });
  it('con el primer mes declarado cerrado, el saldo con el que se empieza ya no se cambia', () => {
    expect(sinceClosed('2026-06', '2026-06-30')).toBe(true);
    expect(sinceClosed('2026-06', '2026-08-31')).toBe(true);
    expect(sinceClosed('2026-07', '2026-06-30')).toBe(false);
    expect(sinceClosed(null, '2026-06-30')).toBe(false);
    expect(sinceClosed('2026-06', null)).toBe(false);
  });
});
