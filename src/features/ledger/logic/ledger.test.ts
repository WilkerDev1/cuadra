import { describe, expect, it } from 'vitest';
import type { Batch, Field, TransactionRow, TxFilter } from '../../../core';
import { t as translate } from '../../../i18n';
import { paperSum, type BatchPaper, type PaperItem, type PaperRule } from '../../../core';
import { batchBalance, batchRowSummary } from './batch';
import { belongsTo } from './workspace';
import { activeDayIndex, collapseTransfers, groupByDay, inARow, padSeq } from './days';
import { filterChips, withSearchText, isDateLimited, setFieldCondition, toggle } from './filterChips';
import {
  decodeBase64Url,
  encodeBase64Url,
  movementsHref,
  normalizeFilter,
  parsePeriodParam,
  readLedgerSearch,
  sameFilter,
  writeLedgerSearch,
} from '../../../app/data/txFilterUrl';

function row(p: Partial<TransactionRow> & { id: string; date: string }): TransactionRow {
  return {
    workspaceId: 'w',
    accountId: 'a1',
    seq: 1,
    kind: 'expense',
    direction: 'out',
    amountMinor: 100,
    description: 'x',
    notes: '',
    status: 'active',
    voidReason: null,
    voidedAt: null,
    batchId: null,
    transferGroupId: null,
    counterpart: null,
    statement: null,
    recordedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    values: {},
    taxes: [],
    runningMinor: null,
    split: null,
    ...p,
  };
}

const FIELD: Field = {
  id: 'f1',
  workspaceId: 'w',
  key: 'categoria',
  label: 'Categoría',
  type: 'list',
  role: 'category',
  appliesTo: 'both',
  sortOrder: 0,
  showInList: true,
  active: true,
  deactivatedAt: null,
  options: [
    { id: 'o1', fieldId: 'f1', key: null, label: 'Materiales', color: null, appliesTo: 'both', sortOrder: 0, active: true, mergedIntoId: null },
    { id: 'o2', fieldId: 'f1', key: null, label: 'Varios', color: null, appliesTo: 'both', sortOrder: 1, active: true, mergedIntoId: null },
  ],
};

const money = (m: number) => `$${m}`;
/** Con los textos de verdad: lo que se prueba es la frase. */
const say = (key: string, p?: Record<string, string | number>) => translate(key, p);

describe('urlState', () => {
  it('base64url ida y vuelta con tildes y sin relleno', () => {
    const text = JSON.stringify({ text: 'café ñandú', kinds: ['expense'] });
    const enc = encodeBase64Url(text);
    expect(enc).not.toMatch(/[+/=]/);
    expect(decodeBase64Url(enc)).toBe(text);
    expect(decodeBase64Url('%%%')).toBeNull();
  });

  it('lee periodo como preset o rango', () => {
    expect(parsePeriodParam('this_month')).toEqual({ preset: 'this_month' });
    expect(parsePeriodParam('2026-11-01..2026-11-30')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(parsePeriodParam('..2026-11-30')).toEqual({ to: '2026-11-30' });
    expect(parsePeriodParam('2026-12-01..2026-11-30')).toBeNull();
    expect(parsePeriodParam('mañana')).toBeNull();
    expect(parsePeriodParam('2026-02-31..')).toBeNull();
  });

  it('periodo y cuenta explícitos ganan a f; el periodo por defecto rellena', () => {
    const f = encodeBase64Url(JSON.stringify({ period: { preset: 'last_year' }, accountIds: ['x'], kinds: ['income'], status: 'all' }));
    const s = readLedgerSearch(new URLSearchParams({ periodo: 'this_year', cuenta: 'a1,a2', f }), { period: { preset: 'this_month' } });
    expect(s.invalid).toBe(false);
    expect(s.filter).toEqual({ period: { preset: 'this_year' }, accountIds: ['a1', 'a2'], kinds: ['income'], status: 'all' });
    const d = readLedgerSearch(new URLSearchParams(), { period: { preset: 'this_month' } });
    expect(d.filter).toEqual({ period: { preset: 'this_month' } });
    const fromF = readLedgerSearch(new URLSearchParams({ f }), { period: { preset: 'this_month' } });
    expect(fromF.filter.period).toEqual({ preset: 'last_year' });
  });

  it('f inválido se ignora y se marca', () => {
    const bad = encodeBase64Url(JSON.stringify({ kinds: ['robo'] }));
    const s = readLedgerSearch(new URLSearchParams({ f: bad, periodo: 'nunca' }), { period: { preset: 'all' } });
    expect(s.invalid).toBe(true);
    expect(s.filter).toEqual({ period: { preset: 'all' } });
  });

  it('escribe la URL corta y la vuelve a leer igual', () => {
    const filter = { period: { preset: 'last_month' as const }, accountIds: ['a1'], text: ' pan ', status: 'voided' as const, amount: { min: 500 } };
    const qs = writeLedgerSearch(filter, { defaultPeriod: { preset: 'this_month' }, keep: new URLSearchParams({ vista: 'v1', otra: '1' }) });
    expect(qs.get('vista')).toBeNull();
    expect(qs.get('otra')).toBe('1');
    expect(qs.get('periodo')).toBe('last_month');
    expect(qs.get('cuenta')).toBe('a1');
    const back = readLedgerSearch(qs, { period: { preset: 'this_month' } });
    expect(sameFilter(back.filter, filter)).toBe(true);
    // periodo por defecto y estado activo no se escriben
    expect(writeLedgerSearch({ period: { preset: 'this_month' }, status: 'active' }, { defaultPeriod: { preset: 'this_month' } }).toString()).toBe('');
  });

  it('en la pantalla de una cuenta la cuenta no va en la query', () => {
    const qs = writeLedgerSearch({ accountIds: ['a1'], period: { preset: 'all' } }, { defaultPeriod: { preset: 'all' }, fixedAccountId: 'a1' });
    expect(qs.toString()).toBe('');
  });

  it('normaliza para comparar vistas', () => {
    expect(sameFilter({ kinds: ['income', 'expense'], text: '' }, { kinds: ['expense', 'income'], status: 'active' })).toBe(true);
    expect(normalizeFilter({ amount: {} })).toEqual({});
    expect(movementsHref('w1', { period: { preset: 'this_month' }, kinds: ['expense'] })).toMatch(/^\/e\/w1\/movimientos\?f=/);
  });
});

describe('days', () => {
  it('agrupa por día con subtotal de entradas y salidas activas', () => {
    const rows = [
      row({ id: '1', date: '2026-11-24', kind: 'income', direction: 'in', amountMinor: 5000 }),
      row({ id: '2', date: '2026-11-24', amountMinor: 1200 }),
      row({ id: '3', date: '2026-11-24', amountMinor: 999, status: 'voided' }),
      row({ id: '4', date: '2026-11-24', kind: 'transfer', amountMinor: 700 }),
      row({ id: '5', date: '2026-11-23', amountMinor: 300 }),
    ];
    const items = groupByDay(rows, { hasMore: false });
    expect(items.map((i) => i.type)).toEqual(['day', 'row', 'row', 'row', 'row', 'day', 'row']);
    const d = items[0];
    expect(d?.type === 'day' && [d.inMinor, d.outMinor, d.netMinor, d.count]).toEqual([5000, 1200, 3800, 4]);
  });

  it('retiene el último día si puede venir cortado', () => {
    const rows = [row({ id: '1', date: '2026-11-24' }), row({ id: '2', date: '2026-11-23' })];
    expect(groupByDay(rows, { hasMore: true }).length).toBe(2);
    expect(groupByDay([rows[0]!], { hasMore: true }).length).toBe(2);
  });

  it('una transferencia es una sola fila en la vista de espacio', () => {
    const out = row({ id: 'o', date: '2026-11-24', kind: 'transfer', direction: 'out', accountId: 'a1', counterpart: { accountId: 'a2', transactionId: 'i', seq: 3 } });
    const inn = row({ id: 'i', date: '2026-11-24', kind: 'transfer', direction: 'in', accountId: 'a2', counterpart: { accountId: 'a1', transactionId: 'o', seq: 9 } });
    expect(collapseTransfers([out, inn], undefined).map((r) => r.id)).toEqual(['o']);
    expect(collapseTransfers([inn], ['a2', 'a3']).map((r) => r.id)).toEqual(['i']);
    expect(collapseTransfers([out, inn], ['a2']).map((r) => r.id)).toEqual(['o', 'i']);
  });

  it('ordenados por otra cosa van seguidos, sin días, y la compra dividida es una fila', () => {
    const split = (part: number) => ({ groupId: 'g', part, parts: 2, totalMinor: 900 });
    const items = inARow([
      row({ id: 'p2', date: '2026-11-23', amountMinor: 600, split: split(2) }),
      row({ id: '1', date: '2026-11-24', amountMinor: 500 }),
      row({ id: 'p1', date: '2026-11-23', amountMinor: 300, split: split(1) }),
      row({ id: '2', date: '2026-11-22', amountMinor: 100 }),
    ]);
    // En el sitio de la primera parte que aparece y en el orden que venían, no por fecha.
    expect(items.map((i) => (i.type === 'row' ? [i.row.id, i.row.amountMinor] : i.type))).toEqual([['p1', 900], ['1', 500], ['2', 100]]);
    const first = items[0];
    expect(first?.type === 'row' && first.parts?.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(inARow([])).toEqual([]);
  });

  it('cabecera activa y n.º', () => {
    const items = groupByDay([row({ id: '1', date: '2026-11-24' }), row({ id: '2', date: '2026-11-23' })], { hasMore: false });
    expect(activeDayIndex(items, [0, 2], 0)).toBe(0);
    expect(activeDayIndex(items, [0, 2], 3)).toBe(2);
    expect(padSeq(142)).toBe('0142');
  });
});

describe('filterChips', () => {
  const base = { accounts: [{ id: 'a1', name: 'Caja' } as never, { id: 'a2', name: 'Banco' } as never, { id: 'a3', name: 'Otra' } as never], fields: [FIELD], money, date: (d: string) => d, t: say };
  /** Los trozos, seguidos: así se lee en pantalla. */
  const phrase = (filter: TxFilter, over = {}) => filterChips(filter, { ...base, ...over }).map((c) => `${c.lead} ${c.value}`.trim()).join(' · ');

  it('se lee como una frase', () => {
    expect(phrase({ kinds: ['expense'], accountIds: ['a1'], fields: [{ fieldId: 'f1', op: 'any_of', optionIds: ['o1'] }], amount: { min: 500 }, text: ' café ' })).toBe('solo salidas · de Caja · en Materiales · desde $500 · con «café»');
    expect(phrase({ accountIds: ['a1', 'a2'], amount: { min: 100, max: 900 } })).toBe('de Caja o Banco · desde $100 hasta $900');
    expect(phrase({ accountIds: ['a1', 'a3'], amount: { min: 100, max: 100 } })).toBe('de Caja u Otra · de $100');
    expect(phrase({ accountIds: ['a1', 'a2', 'a3'], amount: { max: 900 } })).toBe('de Caja y 2 más · hasta $900');
    expect(phrase({ fields: [{ fieldId: 'f1', op: 'empty' }], status: 'voided', incomplete: true, hasAttachment: false })).toBe('sin categoría · solo anulados · sin foto ni PDF · por completar');
    expect(phrase({ status: 'all', ids: ['x'], debtId: 'd', invoiceId: 'i' }, { names: new Map([['d', 'Juana']]) })).toBe('con anulados · solo 1 elegido · de la deuda Juana · de una factura');
  });
  it('un campo cualquiera dice su nombre', () => {
    const field = (over: Partial<Field>) => ({ fields: [{ ...FIELD, role: null, label: 'Kilos', ...over }] });
    expect(phrase({ fields: [{ fieldId: 'f1', op: 'between', min: 3 }] }, field({ type: 'number' }))).toBe('Kilos desde 3');
    expect(phrase({ fields: [{ fieldId: 'f1', op: 'is', value: true }] }, field({ type: 'bool', label: 'Facturable' }))).toBe('Facturable sí');
    expect(phrase({ fields: [{ fieldId: 'f1', op: 'any_of', optionIds: ['o1', 'o2'] }] }, field({ label: 'Proyecto' }))).toBe('Proyecto Materiales o Varios');
    expect(phrase({ fields: [{ fieldId: 'f1', op: 'any_of', optionIds: ['o1'] }] }, field({ role: 'contact' }))).toBe('con Materiales');
  });
  it('cada criterio que trae un enlace se quita solo', () => {
    const filter: TxFilter = {
      kinds: ['income'], accountIds: ['a1'], ids: ['t1', 't2'], taxIds: ['x'], batchId: 'b', groupId: 'g', statementId: 's', debtId: 'd', invoiceId: 'i', scheduleId: 'f', ledgerAccountId: 'l',
      reconciled: false, hasAttachment: true, incomplete: true, receiptMissing: false,
    };
    const chips = filterChips(filter, base);
    expect(chips.map((c) => c.id)).toEqual(Object.keys(filter));
    for (const c of chips) {
      const { [c.id as keyof TxFilter]: _gone, ...rest } = filter;
      expect(c.without, c.id).toEqual(rest);
      expect(`${c.lead}${c.value}`, c.id).not.toContain('ledger.');
    }
    expect(filterChips({ ids: [], taxIds: [] }, base).map((c) => `${c.lead} ${c.value}`)).toEqual(['solo ninguno']);
  });

  it('lo escrito dice sus montos y fechas en fichas que se quitan solas', () => {
    const read = { today: '2026-12-22', currency: { code: 'DOP', symbol: 'RD$', minorDigits: 2 as const } };
    const chips = filterChips({ text: 'luz de 500 enero' }, { ...base, ...read });
    expect(chips.map((c) => `${c.lead} ${c.value}`.trim())).toEqual(['con «luz»', 'de RD$500', 'en enero 2026']);
    expect(chips.map((c) => c.without.text)).toEqual(['500 enero', 'luz de enero', 'luz de 500']);
    expect(chips.every((c) => c.id.startsWith('text'))).toBe(true);
    // Un día, un rango y varias palabras.
    expect(phrase({ text: 'pago juana ayer' }, read)).toBe('con «pago juana» · el 21 dic');
    expect(phrase({ text: 'mes pasado' }, read)).toBe('en noviembre 2026');
    expect(phrase({ text: 'factura de luz 500' }, read)).toBe('con «factura de luz» · de RD$500');
    expect(phrase({ text: 'pago 500 juana' }, read)).toBe('con «pago juana» · de RD$500');
    // Sin monto ni fecha se dice como se escribió; quitar la última ficha no deja texto.
    expect(phrase({ text: ' de la ' }, read)).toBe('con «de la»');
    expect(filterChips({ text: '2150', incomplete: true }, { ...base, ...read })[0]!.without).toEqual({ incomplete: true });
  });

  it('las fichas cuentan como la consulta: el mes del espacio, y un nombre con número es un nombre', () => {
    const read = { today: '2026-12-22', currency: { code: 'DOP', symbol: 'RD$', minorDigits: 2 as const } };
    expect(phrase({ text: 'este mes' }, read)).toBe('en diciembre 2026');
    // Con el mes empezando el 15, «este mes» es del 15 al 14: se dice como rango.
    expect(phrase({ text: 'este mes' }, { ...read, rules: { monthStart: 15, weekStart: 1 } })).toBe('15 dic 2026 – 14 ene 2027');
    const account = { id: 'a4', name: 'Caja 2' } as never;
    expect(phrase({ text: 'caja 2' }, { ...read, accounts: [...base.accounts, account] })).toBe('con «caja 2»');
    expect(phrase({ text: 'caja 2' }, read)).toBe('con «caja» · de RD$2');
    // Delante de un mes, el número es del nombre si lo completa; si no, es un día.
    expect(phrase({ text: 'caja 2 marzo' }, { ...read, accounts: [...base.accounts, account] })).toBe('con «caja 2» · en marzo 2026');
    expect(phrase({ text: 'caja 2 marzo' }, read)).toBe('con «caja» · el 2 mar');
    // Ni abre «Todo» por lo que solo parece una fecha.
    const clock = { now: () => new Date('2026-12-22T12:00:00Z'), today: () => '2026-12-22' };
    const month: TxFilter = { period: { preset: 'this_month' } };
    expect(withSearchText(month, 'obra enero 2025', clock, null).filter.period).toEqual({ preset: 'all' });
    expect(withSearchText(month, 'obra 2025', clock, null, ['Obra 2025']).filter.period).toEqual({ preset: 'this_month' });
  });

  it('una fecha dicha fuera del periodo abre todas las fechas, y al quitarla vuelve', () => {
    const month: TxFilter = { period: { preset: 'this_month' } };
    const clock = { now: () => new Date('2026-12-22T12:00:00Z'), today: () => '2026-12-22' };
    const said = withSearchText(month, 'luz enero', clock, null);
    expect(said).toEqual({ filter: { text: 'luz enero', period: { preset: 'all' } }, before: { preset: 'this_month' } });
    // Sigue escribiendo: el periodo de antes no se pierde.
    const more = withSearchText(said.filter, 'luz enero 500', clock, said.before);
    expect(more.before).toEqual({ preset: 'this_month' });
    expect(withSearchText(more.filter, 'luz', clock, more.before)).toEqual({ filter: { text: 'luz', period: { preset: 'this_month' } }, before: null });
    expect(withSearchText(more.filter, '', clock, more.before)).toEqual({ filter: month, before: null });
    // Lo que ya cae dentro no mueve nada.
    expect(withSearchText(month, 'ayer', clock, null)).toEqual({ filter: { ...month, text: 'ayer' }, before: null });
    // Quien cambió el periodo a mano se queda con el suyo.
    const picked: TxFilter = { ...said.filter, period: { preset: 'last_year' } };
    expect(withSearchText(picked, 'luz', clock, said.before).filter.period).toEqual({ preset: 'last_year' });
  });

  it('cambia y alterna', () => {
    const f = setFieldCondition({}, 'f1', { fieldId: 'f1', op: 'is', value: true });
    expect(f.fields).toHaveLength(1);
    expect(setFieldCondition(f, 'f1', null).fields).toBeUndefined();
    expect(toggle(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggle(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('batch', () => {
  const paper = (items: PaperItem[], controlMinor: number | null, rule: PaperRule = 'net'): BatchPaper => {
    const sum = paperSum(items, 'a1', rule);
    return { ...sum, rule, controlMinor, differenceMinor: controlMinor === null ? null : sum.sumMinor - controlMinor, accepted: false, items };
  };
  const out = (amountMinor: number): PaperItem => ({ kind: 'expense', accountId: 'a1', amountMinor });
  const inn = (amountMinor: number): PaperItem => ({ kind: 'income', accountId: 'a1', amountMinor });
  const batch: Batch = {
    id: 'b',
    workspaceId: 'w',
    accountId: 'a1',
    source: 'capture',
    label: 'Lote',
    controlTotalMinor: 1500000,
    controlMismatchAccepted: true,
    paper: paper([out(1264000)], 1500000),
    createdAt: '',
    activeCount: 6,
    voidedCount: 0,
    restorableCount: 0,
  };
  it('descuadre y acciones', () => {
    expect(batchBalance(batch)).toEqual({
      sumMinor: 1264000,
      controlMinor: 1500000,
      gap: { status: 'missing', gapMinor: 236000 },
      balanced: false,
      canVoid: true,
      canRestore: false,
      restorableCount: 0,
    });
    const voided = batchBalance({ ...batch, activeCount: 0, voidedCount: 6, restorableCount: 6, paper: paper([], null) });
    expect([voided.gap, voided.balanced, voided.canVoid, voided.canRestore]).toEqual([null, true, false, true]);
  });
  it('restaurar sigue disponible si se revivió a mano parte de un lote anulado', () => {
    // Lote de 7 anulado; luego se restauró uno a mano: 1 activo y 6 anulados con el lote.
    const partial = batchBalance({ ...batch, activeCount: 1, voidedCount: 6, restorableCount: 6, paper: paper([out(284000)], 1500000) });
    expect([partial.canVoid, partial.canRestore, partial.restorableCount]).toEqual([true, true, 6]);
  });
  it('lo anulado a mano no se restaura con el lote', () => {
    const byHand = batchBalance({ ...batch, activeCount: 0, voidedCount: 6, restorableCount: 0, paper: paper([], 1500000) });
    expect([byHand.canVoid, byHand.canRestore]).toEqual([false, false]);
  });
  it('fila de la lista: monto con signo y estado del cuadre', () => {
    expect(batchRowSummary(batch)).toEqual({ amount: { minor: 1264000, kind: 'expense' }, status: 'missing', gapMinor: 236000 });
    const sales = (control: number | null) => batchRowSummary({ ...batch, paper: paper([inn(2477500)], control) });
    expect(sales(2477500)).toEqual({ amount: { minor: 2477500, kind: 'income' }, status: 'balanced', gapMinor: null });
    expect(sales(2000000).status).toBe('extra');
    expect(sales(null).status).toBe('noControl');
    expect(batchRowSummary({ ...batch, activeCount: 0, voidedCount: 6 })).toEqual({ amount: null, status: 'voided', gapMinor: null });
    // Solo saldos iniciales: suma neutra, sin signo de entrada o salida.
    const openings = paper([{ kind: 'opening', direction: 'in', accountId: 'a1', amountMinor: 500000 }], null);
    expect(batchRowSummary({ ...batch, paper: openings }).amount).toEqual({ minor: 500000, kind: null });
  });
  it('con mezcla dice lo que queda, y los lotes de antes comprueban sin signo como entonces', () => {
    const mixed = batchRowSummary({ ...batch, paper: paper([inn(1000), out(1600)], -600) });
    expect(mixed).toEqual({ amount: { minor: 600, kind: 'expense' }, status: 'balanced', gapMinor: null });
    const old = batchRowSummary({ ...batch, paper: paper([inn(1000), out(1600)], 2600, 'unsigned') });
    expect(old).toEqual({ amount: { minor: 600, kind: 'expense' }, status: 'balanced', gapMinor: null });
  });
});

describe('belongsTo', () => {
  it('solo lo del espacio de la ruta', () => {
    expect(belongsTo({ workspaceId: 'w1' }, 'w1')).toBe(true);
    expect(belongsTo({ workspaceId: 'w2' }, 'w1')).toBe(false);
  });
});

describe('isDateLimited', () => {
  it('solo un periodo que deja fechas fuera puede esconder movimientos', () => {
    expect(isDateLimited({})).toBe(false);
    expect(isDateLimited({ period: { preset: 'all' } })).toBe(false);
    expect(isDateLimited({ period: {} })).toBe(false);
    expect(isDateLimited({ period: { preset: 'this_month' } })).toBe(true);
    expect(isDateLimited({ period: { from: '2026-12-01' } })).toBe(true);
    expect(isDateLimited({ period: { to: '2026-12-31' } })).toBe(true);
  });
});
