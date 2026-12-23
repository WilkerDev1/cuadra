import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  CALENDAR,
  diffDays,
  enumeratePeriodKeys,
  FixedClock,
  halfRange,
  isIsoDate,
  monthKey,
  monthRange,
  periodKey,
  periodKeyEnd,
  periodKeySql,
  periodKeyStart,
  periodLabel,
  presetRange,
  previousRange,
  sameDaysBefore,
  shiftMonth,
  systemClock,
  toIsoDate,
  weekRange,
  type PeriodRules,
} from './dates';
import { createTestCuadra } from '../test/harness';
import { resolvePeriod } from './recipes';

const at = (today: string) => new FixedClock(`${today}T12:00:00Z`);

describe('resolvePeriod', () => {
  it('resolvePeriod last_month con hoy 2026-01-15 → 2025-12-01..2025-12-31', () => {
    const r = resolvePeriod({ preset: 'last_month' }, at('2026-01-15'));
    expect(r.from).toBe('2025-12-01');
    expect(r.to).toBe('2025-12-31');
    expect(r.label).toBe('diciembre 2025');
  });

  it('resolvePeriod this_week empieza en lunes (es-DO)', () => {
    // 2026-06-15 es lunes; 2026-06-17 miércoles; 2026-06-21 domingo.
    for (const today of ['2026-06-15', '2026-06-17', '2026-06-21']) {
      const r = resolvePeriod({ preset: 'this_week' }, at(today));
      expect(r.from).toBe('2026-06-15');
      expect(r.to).toBe('2026-06-21');
    }
    expect(resolvePeriod({ preset: 'this_week' }, at('2026-06-22')).from).toBe('2026-06-22');
  });

  it('resuelve el resto de presets, rangos libres y sin periodo', () => {
    const clock = at('2026-06-15');
    const r = (preset: Parameters<typeof presetRange>[0]) => presetRange(preset, clock.today());
    expect(r('today')).toEqual({ from: '2026-06-15', to: '2026-06-15' });
    expect(r('this_month')).toEqual({ from: '2026-06-01', to: '2026-06-30' });
    expect(r('this_quarter')).toEqual({ from: '2026-04-01', to: '2026-06-30' });
    expect(r('last_quarter')).toEqual({ from: '2026-01-01', to: '2026-03-31' });
    expect(r('this_year')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(r('last_year')).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(r('last_30_days')).toEqual({ from: '2026-05-17', to: '2026-06-15' });
    expect(r('last_12_months')).toEqual({ from: '2025-07-01', to: '2026-06-30' });
    expect(r('all')).toEqual({ from: null, to: null });
    expect(presetRange('last_quarter', '2026-02-10')).toEqual({ from: '2025-10-01', to: '2025-12-31' });

    expect(resolvePeriod(undefined, clock)).toEqual({ from: null, to: null, label: 'Todo el historial' });
    expect(resolvePeriod({ from: '2026-06-01', to: '2026-06-15' }, clock).label).toBe('1 jun 2026 – 15 jun 2026');
    expect(resolvePeriod({ from: '2026-06-01' }, clock)).toEqual({ from: '2026-06-01', to: null, label: 'Desde 1 jun 2026' });
    expect(resolvePeriod({ preset: 'this_quarter' }, clock).label).toBe('T2 2026');
    expect(resolvePeriod({ preset: 'this_year' }, clock).label).toBe('2026');
    expect(resolvePeriod({ preset: 'today' }, clock).label).toBe('15 jun 2026');
  });
});

describe('dates', () => {
  it('isIsoDate valida calendario real', () => {
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('2026-02-29')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('2026-6-1')).toBe(false);
    expect(isIsoDate(20260601)).toBe(false);
  });

  it('aritmética de días y meses en calendario local', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(diffDays('2026-06-15', '2026-09-13')).toBe(90);
    expect(diffDays('2026-06-15', '2026-06-12')).toBe(-3);
  });

  it('claves de periodo y relleno de huecos', () => {
    expect(periodKey('2026-06-17', 'day')).toBe('2026-06-17');
    expect(periodKey('2026-06-17', 'week')).toBe('2026-06-15');
    expect(periodKey('2026-06-17', 'month')).toBe('2026-06');
    expect(periodKey('2026-06-17', 'quarter')).toBe('2026-Q2');
    expect(periodKey('2026-06-17', 'year')).toBe('2026');
    expect(enumeratePeriodKeys('2025-11-20', '2026-02-03', 'month')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(enumeratePeriodKeys('2026-06-14', '2026-06-16', 'day')).toEqual(['2026-06-14', '2026-06-15', '2026-06-16']);
    expect(enumeratePeriodKeys('2026-06-14', '2026-06-23', 'week')).toEqual(['2026-06-08', '2026-06-15', '2026-06-22']);
    expect(enumeratePeriodKeys('2025-12-01', '2026-04-01', 'quarter')).toEqual(['2025-Q4', '2026-Q1', '2026-Q2']);
    expect(enumeratePeriodKeys('2026-06-02', '2026-06-01', 'day')).toEqual([]);
  });

  it('periodLabel nombra meses, trimestres, años y rangos', () => {
    expect(periodLabel('2026-11-01', '2026-11-30')).toBe('noviembre 2026');
    expect(periodLabel('2026-10-01', '2026-12-31')).toBe('T4 2026');
    expect(periodLabel('2026-01-01', '2026-12-31')).toBe('2026');
    expect(periodLabel(null, '2026-11-26')).toBe('Hasta 26 nov 2026');
    expect(periodLabel(null, null)).toBe('Todo el historial');
  });

  it('FixedClock da hoy en fecha local y se puede mover', () => {
    const clock = new FixedClock('2026-06-15T12:00:00Z');
    expect(clock.today()).toBe('2026-06-15');
    expect(clock.now().toISOString()).toBe('2026-06-15T12:00:00.000Z');
    clock.advance(24 * 3600 * 1000);
    expect(clock.today()).toBe('2026-06-16');
    clock.set('2026-01-01T03:00:00Z'); // 23:00 del 31 dic en Santo Domingo (UTC−4)
    expect(clock.today()).toBe('2025-12-31');
    clock.setToday('2026-03-10');
    expect(clock.today()).toBe('2026-03-10');
    expect(toIsoDate(clock.now())).toBe('2026-03-10');
    // now() devuelve copias: mutarlas no mueve el reloj.
    clock.now().setFullYear(1999);
    expect(clock.today()).toBe('2026-03-10');
  });

  it('systemClock usa la fecha local del sistema', () => {
    expect(systemClock.today()).toBe(toIsoDate(new Date()));
    expect(isIsoDate(systemClock.today())).toBe(true);
  });
});

describe('desde cuándo se cuenta un mes', () => {
  const day = (monthStart: number, weekStart: 1 | 7 = 1): PeriodRules => ({ monthStart, weekStart });

  it('el mes lleva el nombre del que tiene más días suyos', () => {
    expect(monthRange('2026-12', day(25))).toEqual({ from: '2026-11-25', to: '2026-12-24' });
    expect(monthRange('2026-11', day(5))).toEqual({ from: '2026-11-05', to: '2026-12-04' });
    expect(monthRange('2026-12', day(1))).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(monthKey('2026-11-24', day(25))).toBe('2026-11');
    expect(monthKey('2026-11-25', day(25))).toBe('2026-12');
    expect(monthKey('2026-11-04', day(5))).toBe('2026-10');
    expect(monthKey('2026-12-31', day(16))).toBe('2027-01');
    expect(monthKey('2027-01-04', day(5))).toBe('2026-12');
  });

  it('los meses van seguidos, sin huecos ni días repetidos, en todos los inicios posibles', () => {
    for (let start = 1; start <= 28; start += 1) {
      for (let i = 0; i < 26; i += 1) {
        const month = shiftMonth('2027-01', i);
        const { from, to } = monthRange(month, day(start));
        expect(monthRange(shiftMonth(month, 1), day(start)).from).toBe(addDays(to, 1));
        expect([monthKey(from, day(start)), monthKey(to, day(start))]).toEqual([month, month]);
      }
    }
  });

  it('la clave en SQL es la misma que en JS, día a día', async () => {
    const { driver } = await createTestCuadra();
    const days = Array.from({ length: 800 }, (_, i) => addDays('2027-01-01', i));
    for (const start of [1, 5, 15, 16, 25, 28]) {
      for (const unit of ['month', 'quarter', 'year'] as const) {
        const rows = await driver.all<{ d: string; k: string }>(`SELECT value AS d, ${periodKeySql('value', unit, day(start))} AS k FROM json_each(?)`, [JSON.stringify(days)]);
        expect(rows.map((r) => r.k)).toEqual(days.map((d) => periodKey(d, unit, day(start))));
      }
    }
    await driver.close();
  });

  it('trimestre y año son sus meses', () => {
    const r = day(25);
    expect(presetRange('this_quarter', '2026-12-26', r)).toEqual({ from: '2026-12-25', to: '2027-03-24' });
    expect(presetRange('last_quarter', '2026-12-26', r)).toEqual({ from: '2026-09-25', to: '2026-12-24' });
    expect(presetRange('this_year', '2026-06-10', r)).toEqual({ from: '2025-12-25', to: '2026-12-24' });
    expect(presetRange('last_12_months', '2026-06-10', r)).toEqual({ from: '2025-06-25', to: '2026-06-24' });
    expect(periodKeyStart('2027-Q1', 'quarter', r)).toBe('2026-12-25');
    expect(periodKeyEnd('2027', 'year', r)).toBe('2027-12-24');
  });

  it('este mes y el pasado cambian el día que toca', () => {
    expect(presetRange('this_month', '2026-11-24', day(25))).toEqual({ from: '2026-10-25', to: '2026-11-24' });
    expect(presetRange('this_month', '2026-11-25', day(25))).toEqual({ from: '2026-11-25', to: '2026-12-24' });
    expect(presetRange('last_month', '2027-03-10', day(28))).toEqual({ from: '2027-01-28', to: '2027-02-27' });
    expect(presetRange('last_30_days', '2026-11-30', day(25))).toEqual(presetRange('last_30_days', '2026-11-30', CALENDAR));
  });

  it('la semana puede empezar en domingo', () => {
    // El 2026-06-14 es domingo.
    expect(weekRange('2026-06-17', day(1, 7))).toEqual({ from: '2026-06-14', to: '2026-06-20' });
    expect(weekRange('2026-06-14', day(1, 7))).toEqual({ from: '2026-06-14', to: '2026-06-20' });
    expect(weekRange('2026-06-14', day(1, 1))).toEqual({ from: '2026-06-08', to: '2026-06-14' });
    expect(enumeratePeriodKeys('2026-06-01', '2026-06-15', 'week', day(1, 7))).toEqual(['2026-05-31', '2026-06-07', '2026-06-14']);
  });

  it('las dos quincenas llenan el mes', () => {
    expect(halfRange('2027-02-10')).toEqual({ from: '2027-02-01', to: '2027-02-15' });
    expect(halfRange('2027-02-16')).toEqual({ from: '2027-02-16', to: '2027-02-28' });
    expect(halfRange('2026-12-09', day(25))).toEqual({ from: '2026-11-25', to: '2026-12-09' });
    expect(halfRange('2026-12-10', day(25))).toEqual({ from: '2026-12-10', to: '2026-12-24' });
  });

  it('el período de antes: mes, quincena, o los mismos días', () => {
    expect(previousRange('2026-11-25', '2026-12-24', day(25))).toEqual({ from: '2026-10-25', to: '2026-11-24' });
    expect(previousRange('2026-12-25', '2027-03-24', day(25))).toEqual({ from: '2026-09-25', to: '2026-12-24' });
    expect(previousRange('2027-03-01', '2027-03-15')).toEqual({ from: '2027-02-16', to: '2027-02-28' });
    expect(previousRange('2027-03-16', '2027-03-31')).toEqual({ from: '2027-03-01', to: '2027-03-15' });
    expect(previousRange('2027-03-03', '2027-03-04')).toEqual({ from: '2027-03-01', to: '2027-03-02' });
  });
  it('los mismos días de antes: a medias contra a medias, entero contra entero', () => {
    const dec = { from: '2026-12-01', to: '2026-12-31' };
    expect(sameDaysBefore(dec, '2026-12-23')).toEqual({ from: '2026-11-01', to: '2026-11-23' });
    expect(sameDaysBefore(dec, '2026-12-31')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(sameDaysBefore({ from: '2027-03-01', to: '2027-03-31' }, '2027-03-30')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(sameDaysBefore({ from: '2026-10-01', to: '2026-12-31' }, '2026-12-23')).toEqual({ from: '2026-07-01', to: '2026-09-22' });
    // Un periodo que aún no empieza no tiene días que comparar: entero.
    expect(sameDaysBefore(dec, '2026-11-20')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });
  it('un año a medias llega a la misma fecha, también detrás de un año bisiesto', () => {
    expect(sameDaysBefore({ from: '2025-01-01', to: '2025-12-31' }, '2025-12-23')).toEqual({ from: '2024-01-01', to: '2024-12-23' });
    expect(sameDaysBefore({ from: '2028-01-01', to: '2028-12-31' }, '2028-03-10')).toEqual({ from: '2027-01-01', to: '2027-03-10' });
    expect(sameDaysBefore({ from: '2028-01-01', to: '2028-12-31' }, '2028-02-29')).toEqual({ from: '2027-01-01', to: '2027-02-28' });
    // Un año fiscal que empieza en julio, igual.
    expect(sameDaysBefore({ from: '2024-07-01', to: '2025-06-30' }, '2025-03-10')).toEqual({ from: '2023-07-01', to: '2024-03-10' });
  });
});
