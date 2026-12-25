import { describe, expect, it } from 'vitest';
import type { TransactionRow } from '../../../core';
import { collapseSplits, groupByDay, placeOf, withParts } from './days';
import { netOf, selectionOf, withReport } from './select';

const row = (id: string, over: Partial<TransactionRow> = {}): TransactionRow =>
  ({ id, kind: 'expense', direction: 'out', amountMinor: 100, date: '2026-12-20', status: 'active', split: null, counterpart: null, runningMinor: null, values: {}, ...over }) as TransactionRow;
const part = (id: string, n: number, amountMinor: number, over: Partial<TransactionRow> = {}) => row(id, { amountMinor, split: { groupId: 'g', part: n, parts: 3, totalMinor: 600 }, ...over });

describe('una compra dividida es una fila', () => {
  const rows = [row('a'), part('p3', 3, 300), row('b'), part('p1', 1, 100), part('p2', 2, 200)];
  it('en el sitio de la primera que sale, con la suma y sus partes en orden', () => {
    const out = collapseSplits(rows);
    expect(out.map((x) => [x.row.id, x.row.amountMinor, x.parts?.map((p) => p.id)])).toEqual([['a', 100, undefined], ['p1', 600, ['p1', 'p2', 'p3']], ['b', 100, undefined]]);
  });
  it('si el filtro deja una sola parte, es una fila corriente con su monto', () => {
    expect(collapseSplits([part('p2', 2, 200)])).toEqual([{ row: part('p2', 2, 200) }]);
  });
  it('se despliega debajo, y el día suma lo mismo de las dos formas', () => {
    const items = groupByDay(rows, { hasMore: false });
    expect(items[0]).toMatchObject({ type: 'day', outMinor: 800, count: 3 });
    const open = withParts(items, new Set(['p1']));
    expect(open.map((i) => i.key)).toEqual(['d:2026-12-20', 'r:a', 'r:p1', 'p:p1', 'p:p2', 'p:p3', 'r:b']);
    expect(open.map((_, i) => placeOf(open, i)).slice(1)).toEqual(['first', 'middle', 'middle', 'middle', 'middle', 'last']);
  });
});

describe('lo marcado', () => {
  const items = groupByDay([row('a', { kind: 'income', direction: 'in', amountMinor: 1_000 }), part('p1', 1, 100), part('p2', 2, 200), row('t', { kind: 'transfer' }), row('v', { status: 'voided' })], { hasMore: false });
  it('una compra marcada son todas sus partes', () => {
    expect(selectionOf({ ids: ['a', 'p1'] }, items)).toEqual({ ids: ['a', 'p1', 'p2'] });
    const filter = { text: 'x' };
    expect(selectionOf({ filter, except: ['p1'], expectedCount: 9 }, items)).toEqual({ filter, except: ['p1', 'p2'] });
  });
  it('suma entradas menos salidas; ni transferencias ni anulados', () => {
    const marked = new Set(['a', 'p1', 't', 'v']);
    expect(netOf(items, (id) => marked.has(id), null)).toBe(700);
    expect(netOf(items, (id) => id !== 'a', { netMinor: 5_000 })).toBe(4_000);
  });
});

it('el informe acompaña a la tabla solo si suma lo mismo que se exporta', () => {
  expect(withReport('xlsx', {})).toBe(true);
  expect(withReport('pdf', { status: 'all', ids: ['a'] })).toBe(true);
  expect(withReport('csv', {})).toBe(false);
  expect(withReport('xlsx', {}, ['a'])).toBe(false);
  expect(withReport('xlsx', { status: 'voided' })).toBe(false);
});
