import { describe, expect, it } from 'vitest';
import { periodDates } from './period';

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
