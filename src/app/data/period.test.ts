import { describe, expect, it } from 'vitest';
import type { PeriodRules } from '../../core';
import { namedPeriod, periodDates, periodText } from './period';

const TODAY = '2026-12-23';
describe('periodDates', () => {
  it('un preset da sus fechas; «todo» llega hasta hoy', () => {
    expect(periodDates({ preset: 'this_year' }, TODAY)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(periodDates({ preset: 'last_month' }, TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodDates({ preset: 'all' }, TODAY)).toEqual({ from: null, to: TODAY });
  });
  it('un rango abierto se cierra en hoy, y nunca antes de empezar', () => {
    expect(periodDates({ to: '2026-06-30' }, TODAY)).toEqual({ from: null, to: '2026-06-30' });
    expect(periodDates({ from: '2026-06-01' }, TODAY)).toEqual({ from: '2026-06-01', to: TODAY });
    expect(periodDates({ from: '2027-02-01' }, TODAY)).toEqual({ from: '2027-02-01', to: '2027-02-01' });
  });
});

describe('con el mes desde el 25', () => {
  const rules: PeriodRules = { monthStart: 25, weekStart: 1 };
  it('«este mes» es el del espacio, y sus fechas llevan ese nombre', () => {
    const month = { from: '2026-11-25', to: '2026-12-24' };
    expect(periodDates({ preset: 'this_month' }, TODAY, rules)).toEqual(month);
    expect(namedPeriod(month, TODAY, rules)).toEqual({ preset: 'this_month' });
    expect(namedPeriod({ from: '2026-12-01', to: '2026-12-31' }, TODAY, rules)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodText(month.from, month.to)).toBe('25 nov al 24 dic 2026');
  });
});

describe('namedPeriod', () => {
  it('unas fechas que son las de un preset llevan su nombre', () => {
    expect(namedPeriod({ from: '2026-01-01', to: '2026-12-31' }, TODAY)).toEqual({ preset: 'this_year' });
    expect(namedPeriod({ to: TODAY }, TODAY)).toEqual({ preset: 'all' });
    expect(namedPeriod({ from: '2026-01-02', to: TODAY }, TODAY)).toEqual({ from: '2026-01-02', to: TODAY });
  });
  it('cortado en hoy también lo es: se cuenta hasta ahí', () => {
    expect(namedPeriod({ from: '2026-01-01', to: TODAY }, TODAY)).toEqual({ preset: 'this_year' });
    expect(namedPeriod({ from: '2026-12-01', to: TODAY }, TODAY)).toEqual({ preset: 'this_month' });
    // Ayer ya no: son fechas sueltas.
    expect(namedPeriod({ from: '2026-12-01', to: '2026-12-22' }, TODAY)).toEqual({ from: '2026-12-01', to: '2026-12-22' });
  });
});

describe('periodText', () => {
  it('nombra el año, el mes y el trimestre enteros; lo demás, con sus fechas', () => {
    expect(periodText('2026-01-01', '2026-12-31')).toBe('2026');
    expect(periodText('2026-11-01', '2026-11-30')).toBe('noviembre 2026');
    expect(periodText('2026-10-01', '2026-12-31')).toBe('T4 2026');
    expect(periodText('2026-02-01', '2026-04-30')).toBe('1 feb al 30 abr 2026');
    expect(periodText('2026-03-01', '2026-04-15')).toBe('1 mar al 15 abr 2026');
    expect(periodText(null, '2026-06-30')).toBe('hasta el 30 jun 2026');
  });
  it('un periodo cortado dice hasta qué día, con el año una sola vez', () => {
    expect(periodText('2026-12-01', TODAY)).toBe('1–23 dic 2026');
    expect(periodText('2026-12-01', TODAY, TODAY)).toBe('1–23 dic');
    expect(periodText('2026-01-01', TODAY, TODAY)).toBe('1 ene al 23 dic');
    expect(periodText('2025-01-01', '2025-12-23', TODAY)).toBe('1 ene al 23 dic 2025');
    expect(periodText('2025-12-01', '2026-01-15', TODAY)).toBe('1 dic 2025 al 15 ene 2026');
  });
});
