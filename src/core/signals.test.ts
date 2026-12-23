// Umbrales y cálculo puro de las señales.
import { describe, expect, it } from 'vitest';
import { diffDays } from './dates';
import { duplicatePairs, isRoutine, onePerBatch, parseSignalKey, signalKey, unusualAmounts, usualRange, type DuplicateRow } from './signals';
import type { Signal } from './types';

describe('clave', () => {
  it('ida y vuelta, y nada que no sea una regla', () => {
    expect(parseSignalKey(signalKey('lowered', 'abc', 1000, 600))).toEqual({ rule: 'lowered', subject: 'abc' });
    for (const key of ['', 'lowered', 'lowered:', 'otra:abc', 'abc']) expect(parseSignalKey(key), key).toBeNull();
  });
});

describe('montos fuera de lo habitual', () => {
  const usual = [900, 950, 1_000, 1_000, 1_050, 1_100, 980, 1_020, 1_010, 990, 1_005];
  it('con pocas muestras no hay costumbre', () => {
    expect(usualRange(usual)).toBeNull();
    expect(unusualAmounts([...usual.slice(0, 10), 100_000])).toBeNull();
  });
  it('señala el cero de más y no una compra algo mayor', () => {
    expect([...unusualAmounts([...usual, 1_000, 10_000])!.unusual]).toEqual([10_000]);
    expect([...unusualAmounts([...usual, 1_000, 3_500])!.unusual]).toEqual([]);
  });
  it('lo que ya se ha visto con ese tamaño es habitual', () => {
    expect([...unusualAmounts([...usual, 1_000, 25_000, 25_000, 24_000])!.unusual]).toEqual([]);
    expect([...unusualAmounts([...usual, 1_000, 25_000, 25_000])!.unusual]).toEqual([25_000]);
  });
  it('una categoría con montos de todos los tamaños tiene un límite más alto', () => {
    const spread = [50, 120, 300, 700, 1_500, 3_000, 6_000, 80, 200, 450, 900, 2_200, 5_000];
    expect(usualRange(spread)!.limit).toBeGreaterThan(20 * usualRange(spread)!.median);
  });
});

describe('duplicados', () => {
  const row = (id: string, date: string, more: Partial<DuplicateRow> = {}): DuplicateRow => ({ id, date, recordedAt: `${date}T1${id.length}:00:00Z`, batchId: null, group: 'g', reference: null, ...more });
  const ids = (rows: DuplicateRow[]) => duplicatePairs(rows, diffDays).map((p) => [p.earlier.id, p.later.id, p.days]);
  it('cerca, igual y anotado aparte', () => {
    expect(ids([row('b', '2026-05-03'), row('a', '2026-05-01')])).toEqual([['a', 'b', 2]]);
    expect(ids([row('a', '2026-05-01'), row('b', '2026-05-05')])).toEqual([]);
    expect(ids([row('a', '2026-05-01'), row('b', '2026-05-01', { group: 'otro' })])).toEqual([]);
  });
  it('la segunda es la que se anotó después, aunque lleve fecha anterior', () => {
    expect(ids([row('a', '2026-05-02', { recordedAt: '2026-05-02T10:00:00Z' }), row('b', '2026-05-01', { recordedAt: '2026-05-04T10:00:00Z' })])).toEqual([['a', 'b', 1]]);
  });
  it('mismo lote, referencias distintas o rutina: no', () => {
    expect(ids([row('a', '2026-05-01', { batchId: 'x' }), row('b', '2026-05-01', { batchId: 'x' })])).toEqual([]);
    expect(ids([row('a', '2026-05-01', { reference: 'F-1' }), row('b', '2026-05-01', { reference: 'F-2' })])).toEqual([]);
    expect(ids([row('a', '2026-05-01', { reference: 'F-1' }), row('b', '2026-05-01')])).toHaveLength(1);
    expect(ids(['01', '02', '03', '04'].map((d) => row(d, `2026-05-${d}`)))).toEqual([]);
  });
  it('rutina es algo que se anota cada pocos días, no cada mes', () => {
    expect(isRoutine(60, 180)).toBe(true);
    expect(isRoutine(12, 330)).toBe(false);
    expect(isRoutine(2, 1)).toBe(false);
  });
});

it('un lote entero es una sola señal con cuántas representa', () => {
  const signal = (key: string): Signal => ({ key, rule: 'late_void', weight: 'normal', date: '2026-05-01', transactionId: key, cashCountId: null, accountId: null, facts: {}, reviewed: null });
  const out = onePerBatch([{ signal: signal('a'), group: 'x' }, { signal: signal('b'), group: null }, { signal: signal('c'), group: 'x' }, { signal: signal('d'), group: null }]);
  expect(out.map((s) => [s.key, s.facts['batchCount']])).toEqual([['a', 2], ['b', undefined], ['d', undefined]]);
});
