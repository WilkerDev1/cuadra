import { describe, expect, it } from 'vitest';
import type { SummaryGroup } from '../../../core';
import { back, columnSpan, enter, gather, mover, nextGroup, partsOf, sided, stepRange, windowOf } from './look';
import { openingState, type SummaryState } from './state';

const group = (key: string | null, outMinor: number, inMinor = 0): SummaryGroup => ({ key, label: key ?? 'Sin valor', color: null, inactive: false, inMinor, outMinor, netMinor: inMinor - outMinor, count: 1 });
const CATEGORY = { id: 'cat', role: 'category' as const, active: true };
const CONTACT = { id: 'who', role: 'contact' as const, active: true };
const start: SummaryState = openingState({ categoryId: 'cat', sells: false, today: '2026-06-15' });

describe('entrar y volver', () => {
  it('de la categoría a quién, y de quién a los movimientos', () => {
    const one = { ...start, ...enter(start, start.groupBy!, 'food', [CATEGORY, CONTACT]) };
    expect(one.groupBy).toEqual({ by: 'field', fieldId: 'who' });
    const two = { ...one, ...enter(one, one.groupBy!, 'ana', [CATEGORY, CONTACT]) };
    expect(two.groupBy).toBeNull();
    expect({ ...two, ...back(two, 1) }).toEqual(one);
    expect({ ...two, ...back(two, 0) }).toEqual(start);
  });
  it('sin personas en el espacio, directo a los movimientos', () => {
    expect(nextGroup([CATEGORY, { ...CONTACT, active: false }], [{ groupBy: { by: 'field', fieldId: 'cat' }, key: 'x' }])).toBeNull();
  });
  it('la lista que se abre suma esa cifra y no otra', () => {
    expect(sided({}, 'out').kinds).toEqual(['expense']);
    expect(sided({}, 'net').kinds).toEqual(['income', 'expense']);
    expect(sided({ kinds: ['income'] }, 'net').kinds).toEqual(['income']);
  });
});

describe('las partes', () => {
  it('de más a menos, con lo que hubo antes y ahora no', () => {
    const parts = partsOf([group('a', 10_00), group('b', 50_00)], [group('b', 20_00), group('gone', 40_00)], 'out');
    expect(parts.map((p) => [p.key, p.value, p.prev])).toEqual([['b', 50_00, 20_00], ['a', 10_00, 0], ['gone', 0, 40_00]]);
    expect(parts.every((p) => p.moved)).toBe(true);
  });
  it('sin con qué comparar, nada se movió', () => {
    expect(partsOf([group('a', 10_00)], null, 'out')[0]).toMatchObject({ prev: null, moved: false });
  });
  it('un cambio de nada no se escribe', () => {
    expect(partsOf([group('a', 100_00), group('b', 10_00)], [group('a', 100_50), group('b', 20_00)], 'out').map((p) => p.moved)).toEqual([false, true]);
  });
  it('se nombra a quien de verdad movió la cifra, y solo si fue uno', () => {
    const parts = partsOf([group('a', 90_00), group('b', 12_00)], [group('a', 20_00), group('b', 10_00)], 'out');
    expect(mover(parts, 72_00)?.key).toBe('a');
    const even = partsOf(['a', 'b', 'c'].map((k) => group(k, 20_00)), ['a', 'b', 'c'].map((k) => group(k, 10_00)), 'out');
    expect(mover(even, 30_00)).toBeNull();
  });
  it('varias columnas, juntas por su clave', () => {
    expect(gather([[group('a', 1), group('b', 2)], [group('b', 3)]]).map((g) => [g.key, g.outMinor, g.count])).toEqual([['a', 1, 1], ['b', 5, 2]]);
  });
});

describe('las columnas', () => {
  it('un mes se ve con los cinco de antes; lo que falta por llegar no ocupa sitio', () => {
    expect(windowOf({ from: '2026-06-01', to: '2026-06-30' }, '2026-06-15')).toEqual({ unit: 'month', from: '2026-01-01', to: '2026-06-15' });
  });
  it('un año, por meses; diez, por años', () => {
    expect(windowOf({ from: '2025-01-01', to: '2025-12-31' }, '2026-06-15')).toMatchObject({ unit: 'month', from: '2025-01-01' });
    expect(windowOf({ from: '2016-01-01', to: '2025-12-31' }, '2026-06-15').unit).toBe('year');
  });
  it('unas fechas sueltas, por días o semanas y sin historia', () => {
    expect(windowOf({ from: '2026-06-03', to: '2026-06-09' }, '2026-06-15')).toEqual({ unit: 'day', from: '2026-06-03', to: '2026-06-09' });
    expect(windowOf({ from: '2026-05-03', to: '2026-06-09' }, '2026-06-15').unit).toBe('week');
  });
  it('cada columna, con sus fechas', () => {
    expect(columnSpan('2026-02', { unit: 'month', from: '2026-01-01', to: '2026-06-15' })).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });
  it('el de al lado, igual de largo', () => {
    expect(stepRange({ from: '2026-01-01', to: '2026-03-31' }, 1)).toEqual({ from: '2026-04-01', to: '2026-06-30' });
    expect(stepRange({ from: '2026-03-01', to: '2026-03-31' }, -1)).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(stepRange({ from: '2026-06-03', to: '2026-06-05' }, 1)).toEqual({ from: '2026-06-06', to: '2026-06-08' });
  });
});
