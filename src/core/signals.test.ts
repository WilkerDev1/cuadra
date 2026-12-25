// Umbrales y cálculo puro de las señales.
import { describe, expect, it } from 'vitest';
import { onePerBatch, parseSignalKey, signalAmount, signalKey, unusualAmounts, usualRange } from './signals';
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

it('un lote entero es una sola señal con cuántas representa', () => {
  const signal = (key: string): Signal => ({ key, rule: 'late_void', weight: 'normal', date: '2026-05-01', transactionId: key, cashCountId: null, accountId: null, facts: {}, reviewed: null });
  const out = onePerBatch([{ signal: signal('a'), group: 'x' }, { signal: signal('b'), group: null }, { signal: signal('c'), group: 'x' }, { signal: signal('d'), group: null }]);
  expect(out.map((s) => [s.key, s.facts['batchCount']])).toEqual([['a', 2], ['b', undefined], ['d', undefined]]);
});

it('el dinero de un lote es el de todo lo suyo, no el del primero', () => {
  const signal = (key: string, facts: Signal['facts']): Signal => ({ key, rule: 'late_void', weight: 'normal', date: '2026-05-01', transactionId: key, cashCountId: null, accountId: null, facts, reviewed: null });
  const out = onePerBatch([
    { signal: signal('a', { amountMinor: 5_000 }), group: 'x' }, { signal: signal('b', { amountMinor: 700 }), group: null },
    { signal: signal('c', { amountMinor: 500_000 }), group: 'x' }, { signal: signal('d', { amountMinor: 1_000 }), group: 'x' },
  ]);
  expect(out.map((s) => [s.key, signalAmount(s), s.facts['amountMinor']])).toEqual([['a', 506_000, 5_000], ['b', 700, 700]]);
});
