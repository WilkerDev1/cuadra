import { describe, expect, it } from 'vitest';
import type { LedgerRhythm, RhythmStep } from '../../../core';
import { addDays } from '../../../core';
import { isDrawn, isWeekend, nextTo, parseStretch, rangeOf, stretchLabel, stretchOf, sumOf, ticksOf, within } from './rhythm';

const TODAY = '2026-12-24';
const step = (from: string, to = from, inMinor = 0, outMinor = 0): RhythmStep => ({ from, to, inMinor, outMinor, count: 1, later: null });
const month: RhythmStep[] = Array.from({ length: 31 }, (_, i) => step(addDays('2026-12-01', i), undefined, i * 100, 50));

describe('el tramo en la dirección', () => {
  it('dos fechas en orden; lo demás no es un tramo', () => {
    expect(parseStretch('2026-12-19..2026-12-20')).toEqual({ from: '2026-12-19', to: '2026-12-20' });
    for (const bad of [null, '', '2026-12-19', '2026-12-20..2026-12-19', '..2026-12-19', '2026-13-01..2026-13-02', 'a..b..c']) expect(parseStretch(bad)).toBeNull();
  });
  it('estrecha el filtro y deja lo demás', () => {
    expect(within({ period: { preset: 'this_month' }, kinds: ['expense'] }, { from: '2026-12-19', to: '2026-12-20' })).toEqual({ period: { from: '2026-12-19', to: '2026-12-20' }, kinds: ['expense'] });
  });
});

describe('el tramo en el dibujo', () => {
  it('va y vuelve de los pasos a las fechas', () => {
    expect(rangeOf(month, { from: '2026-12-19', to: '2026-12-20' })).toEqual([18, 19]);
    expect(stretchOf(month, [18, 19])).toEqual({ from: '2026-12-19', to: '2026-12-20' });
    expect(rangeOf(month, { from: '2026-10-01', to: '2026-10-02' })).toBeNull();
    expect(rangeOf(month, { from: '2026-11-20', to: '2026-12-02' })).toEqual([0, 1]);
  });
  it('suma lo suyo', () => {
    expect(sumOf(month, [18, 19], TODAY)).toEqual({ inMinor: 3700, outMinor: 100 });
  });
  it('lo fechado después de hoy cuenta solo si el tramo entero lo es', () => {
    const steps = [step('2026-12-23', undefined, 100, 10), step('2026-12-24', undefined, 200, 20), ...['2026-12-25', '2026-12-26'].map((d) => ({ ...step(d), later: { inMinor: 0, outMinor: 5_000 } }))];
    expect(sumOf(steps, [2, 3], TODAY)).toEqual({ inMinor: 0, outMinor: 10_000 });
    expect(sumOf(steps, [1, 3], TODAY)).toEqual({ inMinor: 200, outMinor: 20 });
    // Una semana que ya empezó: su parte de después de hoy sigue aparte.
    expect(sumOf([{ ...step('2026-12-21', '2026-12-27', 300, 30), later: { inMinor: 0, outMinor: 900 } }], [0, 0], TODAY)).toEqual({ inMinor: 300, outMinor: 30 });
  });
  it('se corre un paso sin salirse', () => {
    expect(nextTo([18, 19], 1, 31)).toEqual([19, 20]);
    expect(nextTo([0, 1], -1, 31)).toBeNull();
    expect(nextTo([29, 30], 1, 31)).toBeNull();
  });
});

describe('cómo se dice', () => {
  const say = (unit: LedgerRhythm['unit'], from: string, to = from) => stretchLabel(unit, { from, to }, TODAY);
  it('un día, unos días, unos meses, un año', () => {
    expect(say('day', '2026-12-24')).toBe('hoy');
    expect(say('day', '2026-12-23')).toBe('ayer');
    expect(say('day', '2026-12-16')).toBe('mié 16 dic');
    expect(say('day', '2026-12-19', '2026-12-20')).toBe('19 al 20 dic');
    expect(say('day', '2026-11-29', '2026-12-02')).toBe('29 nov al 2 dic');
    expect(say('week', '2025-12-29', '2025-12-31')).toBe('29 al 31 dic 2025');
    expect(say('month', '2026-03-01', '2026-03-31')).toBe('marzo 2026');
    expect(say('month', '2026-03-01', '2026-05-31')).toBe('marzo a mayo 2026');
    expect(say('month', '2025-12-01', '2026-01-31')).toBe('diciembre 2025 a enero 2026');
    expect(say('year', '2024-01-01', '2024-12-31')).toBe('2024');
  });
});

describe('lo escrito debajo', () => {
  it('en un mes, cada siete días y hoy; nada pegado a hoy', () => {
    const t = ticksOf({ unit: 'day', steps: month }, TODAY);
    expect(t.flatMap((x, i) => (x === null ? [] : [[i + 1, x]]))).toEqual([[1, '1'], [8, '8'], [15, '15'], [24, '24']]);
  });
  it('de un mes a otro, el nombre del que empieza', () => {
    const steps = Array.from({ length: 30 }, (_, i) => step(addDays('2026-11-25', i)));
    expect(ticksOf({ unit: 'day', steps }, TODAY)[6]).toBe('Dic');
  });
  it('en una semana, todos', () => {
    const steps = Array.from({ length: 7 }, (_, i) => step(addDays('2026-12-21', i)));
    expect(ticksOf({ unit: 'day', steps }, TODAY)).toEqual(['lun 21', 'mar 22', 'mié 23', 'jue 24', 'vie 25', 'sáb 26', 'dom 27']);
  });
  it('por meses, el mes; con muchos, el año', () => {
    const months = (n: number) => Array.from({ length: n }, (_, i) => step(`${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`));
    expect(ticksOf({ unit: 'month', steps: months(12) }, TODAY).slice(0, 3)).toEqual(['Ene', 'Feb', 'Mar']);
    expect(ticksOf({ unit: 'month', steps: months(14) }, TODAY).slice(-3)).toEqual(['Dic', null, 'Feb']);
    expect(ticksOf({ unit: 'month', steps: months(24) }, TODAY).filter((x) => x !== null)).toEqual(['2024', '2025']);
  });
});

it('no dibuja lo que no se compara', () => {
  expect(isDrawn({ unit: 'day', steps: [step(TODAY, TODAY, 5)] })).toBe(false);
  expect(isDrawn({ unit: 'day', steps: [step('2026-12-23'), step(TODAY)] })).toBe(false);
  expect(isDrawn({ unit: 'day', steps: month })).toBe(true);
  expect([isWeekend('2026-12-19'), isWeekend('2026-12-21')]).toEqual([true, false]);
});
