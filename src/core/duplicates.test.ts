// La regla de los posibles duplicados, sin base de datos. Los cinco sitios que la usan, en services/duplicates.test.ts.
import { describe, expect, it } from 'vitest';
import { duplicateDays, duplicateKey, duplicatePairs, isEveryday, isRoutine, repeatsOf, similarDescriptions, type ChargeRow } from './duplicates';
import { parseSignalKey } from './signals';

const row = (id: string, date: string, more: Partial<ChargeRow> = {}): ChargeRow => ({
  id, date, seq: 1, recordedAt: `${date}T1${id.length}:00:00Z`, batchId: null, accountId: 'caja', direction: 'out', amountMinor: 50_000,
  description: 'Compra de hielo', references: {}, ...more,
});
const ids = (rows: ChargeRow[]) => duplicatePairs(rows).map((p) => [p.earlier.id, p.later.id, p.days]);

describe('descripciones que se parecen', () => {
  it.each([
    ['Compra de hielo', 'compra de  HIELO', true],
    ['Compra de hielo', 'Compra de hiela', true],
    ['Compra de mercancía', 'Compra de mercancia', true],
    ['Pago a suplidor', 'Pago a suplidor, resto', true],
    ['Luz', 'Agua', false],
    ['Luz', 'Lux', false], // demasiado corta para una errata
    ['', '', false],
    ['Factura 1023', 'Factura 1024', false], // una cifra no es una errata
    ['Factura 1023', 'Pago factura 1023', true],
    ['Factura', 'Factura 1023', true],
  ])('«%s» y «%s»: %s', (a, b, expected) => {
    expect([similarDescriptions(a, b), similarDescriptions(b, a)]).toEqual([expected, expected]);
  });
});

describe('parejas', () => {
  it('cerca, igual y anotado aparte', () => {
    expect(ids([row('b', '2026-05-03'), row('a', '2026-05-01')])).toEqual([['a', 'b', 2]]);
    expect(ids([row('a', '2026-05-01'), row('b', '2026-05-05')])).toEqual([]);
  });
  it('otra cuenta, otro monto, otro sentido u otra descripción: no', () => {
    for (const more of [{ accountId: 'banco' }, { amountMinor: 50_001 }, { direction: 'in' as const }, { description: 'Luz' }]) {
      expect(ids([row('a', '2026-05-01'), row('b', '2026-05-01', more)]), JSON.stringify(more)).toEqual([]);
    }
    expect(ids([row('a', '2026-05-01', { amountMinor: 0 }), row('b', '2026-05-01', { amountMinor: 0 })])).toEqual([]);
  });
  it('la segunda es la que se anotó después, aunque lleve fecha anterior', () => {
    expect(ids([row('a', '2026-05-02', { recordedAt: '2026-05-02T10:00:00Z' }), row('b', '2026-05-01', { recordedAt: '2026-05-04T10:00:00Z' })])).toEqual([['a', 'b', 1]]);
  });
  it('misma tanda, referencias distintas o costumbre: no', () => {
    expect(ids([row('a', '2026-05-01', { batchId: 'x' }), row('b', '2026-05-01', { batchId: 'x' })])).toEqual([]);
    expect(ids([row('a', '2026-05-01', { references: { f: 'F-1' } }), row('b', '2026-05-01', { references: { f: 'F-2' } })])).toEqual([]);
    expect(ids([row('a', '2026-05-01', { references: { f: 'F-1' } }), row('b', '2026-05-01', { references: { f: 'f-1' } })])).toHaveLength(1);
    expect(ids([row('a', '2026-05-01', { references: { f: 'F-1' } }), row('b', '2026-05-01')])).toHaveLength(1);
    expect(ids(['01', '02', '03', '04'].map((d) => row(d, `2026-05-${d}`)))).toEqual([]);
  });
  it('cada una con la más cercana anterior', () => {
    expect(ids([row('a', '2026-05-22'), row('b', '2026-05-22', { recordedAt: '2026-05-22T20:00:00Z' }), row('c', '2026-05-21')])).toEqual([['c', 'a', 1], ['a', 'b', 0]]);
  });
  it('la costumbre se juzga con toda la historia, no con el tramo que se mira', () => {
    const history = ['01', '03', '05', '07', '09'].map((d) => row(d, `2026-05-${d}`));
    expect(duplicatePairs(history.slice(-2))).toHaveLength(1);
    expect(duplicatePairs(history.slice(-2), history)).toEqual([]);
  });
});

describe('lo de casi cada día', () => {
  it('tres repeticiones a menos de un año largo, contando la que se escribe', () => {
    const repeats = repeatsOf(['01', '03', '05'].map((d) => row(d, `2026-05-${d}`)));
    expect(repeats.map((r) => r.date)).toEqual(['2026-05-03', '2026-05-05']);
    const next = { date: '2026-05-07', description: 'compra de hielo' };
    expect([isEveryday(repeats, next), isEveryday(repeats, next, 1)]).toEqual([false, true]);
    expect(isEveryday(repeats, { ...next, date: '2028-05-07' }, 1)).toBe(false);
    expect(isEveryday(repeats, { ...next, description: 'Alquiler' }, 1)).toBe(false);
  });
  it('rutina es algo que se anota cada pocos días, no cada mes', () => {
    expect(isRoutine(60, 180)).toBe(true);
    expect(isRoutine(12, 330)).toBe(false);
    expect(isRoutine(2, 1)).toBe(false);
  });
});

it('la clave es la de la señal: cambiar el monto o la fecha la cambia', () => {
  const [a, b] = [row('a', '2026-05-01'), row('b', '2026-05-02')];
  expect(parseSignalKey(duplicateKey(b, a))).toEqual({ rule: 'duplicate', subject: 'b' });
  expect(new Set([duplicateKey(b, a), duplicateKey({ ...b, amountMinor: 1 }, a), duplicateKey({ ...b, date: '2026-05-03' }, a)]).size).toBe(3);
  expect(duplicateDays(a, b)).toBe(1);
});
