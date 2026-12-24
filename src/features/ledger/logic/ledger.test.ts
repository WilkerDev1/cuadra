import { describe, expect, it } from 'vitest';
import type { Batch, Field, Totals, TransactionRow, TxFilter } from '../../../core';
import { t as translate } from '../../../i18n';
import { batchBalance, batchRowSummary } from './batch';
import { belongsTo } from './workspace';
import { activeDayIndex, collapseTransfers, groupByDay, inARow, padSeq } from './days';
import { filterChips, isDateLimited, setFieldCondition, toggle } from './filterChips';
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

  it('cambia y alterna', () => {
    const f = setFieldCondition({}, 'f1', { fieldId: 'f1', op: 'is', value: true });
    expect(f.fields).toHaveLength(1);
    expect(setFieldCondition(f, 'f1', null).fields).toBeUndefined();
    expect(toggle(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggle(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('batch', () => {
  const totals: Totals = { inMinor: 0, outMinor: 1264000, netMinor: -1264000, transfersInMinor: 0, transfersOutMinor: 0, openingsMinor: 0, count: 6, voidedCount: 0 };
  const batch: Batch = {
    id: 'b',
    workspaceId: 'w',
    accountId: 'a1',
    source: 'capture',
    label: 'Lote',
    controlTotalMinor: 1500000,
    controlMismatchAccepted: true,
    createdAt: '',
    activeCount: 6,
    voidedCount: 0,
    restorableCount: 0,
  };
  it('descuadre y acciones', () => {
    expect(batchBalance(batch, totals)).toEqual({
      sumMinor: 1264000,
      controlMinor: 1500000,
      differenceMinor: -236000,
      balanced: false,
      canVoid: true,
      canRestore: false,
      restorableCount: 0,
    });
    const voided = batchBalance({ ...batch, activeCount: 0, voidedCount: 6, restorableCount: 6, controlTotalMinor: null }, { ...totals, outMinor: 0 });
    expect([voided.differenceMinor, voided.balanced, voided.canVoid, voided.canRestore]).toEqual([null, true, false, true]);
  });
  it('restaurar sigue disponible si se revivió a mano parte de un lote anulado', () => {
    // Lote de 7 anulado; luego se restauró uno a mano: 1 activo y 6 anulados con el lote.
    const partial = batchBalance({ ...batch, activeCount: 1, voidedCount: 6, restorableCount: 6 }, { ...totals, outMinor: 284000 });
    expect([partial.canVoid, partial.canRestore, partial.restorableCount]).toEqual([true, true, 6]);
  });
  it('lo anulado a mano no se restaura con el lote', () => {
    const byHand = batchBalance({ ...batch, activeCount: 0, voidedCount: 6, restorableCount: 0 }, { ...totals, outMinor: 0 });
    expect([byHand.canVoid, byHand.canRestore]).toEqual([false, false]);
  });
  it('fila de la lista: monto con signo y estado del cuadre', () => {
    expect(batchRowSummary(batch, totals)).toEqual({ amount: { minor: 1264000, kind: 'expense' }, status: 'missing', gapMinor: 236000 });
    const sales = { ...totals, inMinor: 2477500, outMinor: 0, netMinor: 2477500 };
    expect(batchRowSummary({ ...batch, controlTotalMinor: 2477500 }, sales)).toEqual({ amount: { minor: 2477500, kind: 'income' }, status: 'balanced', gapMinor: null });
    expect(batchRowSummary({ ...batch, controlTotalMinor: 2000000 }, sales).status).toBe('extra');
    expect(batchRowSummary({ ...batch, controlTotalMinor: null }, sales).status).toBe('noControl');
    expect(batchRowSummary({ ...batch, activeCount: 0, voidedCount: 6 }, { ...totals, outMinor: 0 })).toEqual({ amount: null, status: 'voided', gapMinor: null });
    // Solo saldos iniciales: suma neutra, sin signo de entrada o salida.
    const openings = { ...totals, outMinor: 0, openingsMinor: 500000 };
    expect(batchRowSummary({ ...batch, controlTotalMinor: null }, openings).amount).toEqual({ minor: 500000, kind: null });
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
