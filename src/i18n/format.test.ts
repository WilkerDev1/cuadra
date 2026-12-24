import { describe, expect, it } from 'vitest';
import { Money } from '../core';
import { t } from './index';
import {
  amountExample,
  formatCount,
  shortMonth,
  formatDate,
  formatDayHeader,
  formatDayTitle,
  formatMoney,
  formatPeriod,
  formatRelativeDay,
  formatShortDate,
  getLocale,
  setLocale,
  minorToDecimalString,
} from './format';

describe('el ejemplo de un monto mal escrito', () => {
  it('es uno que ese mismo campo acepta, con los separadores elegidos', () => {
    const before = getLocale();
    for (const [locale, written] of [['es-DO', '1,500.00'], ['es-CO', '1.500,00']] as const) {
      setLocale(locale);
      expect(amountExample()).toBe(written);
      expect(Money.parse(amountExample(), { locale, currency: { code: 'DOP', minorDigits: 2 } })).toEqual({ ok: true, value: 150_000 });
      for (const key of ['accounts.error.not_a_number', 'ledger.filter.amountError.not_a_number']) {
        expect(t(key, { example: amountExample() })).toBe(`Escribe solo números, por ejemplo ${written}.`);
      }
    }
    setLocale(before);
  });
});

describe('formatMoney', () => {
  it('formatea DOP con símbolo RD$ y separadores es-DO', () => {
    expect(formatMoney(8_420_000)).toBe('RD$84,200.00');
    expect(formatMoney(5)).toBe('RD$0.05');
  });
  it('usa el signo menos tipográfico y + opcional', () => {
    expect(formatMoney(-6_135_000)).toBe('−RD$61,350.00');
    expect(formatMoney(1500, { sign: 'always' })).toBe('+RD$15.00');
    expect(formatMoney(0, { sign: 'always' })).toBe('RD$0.00');
  });
  it('no pierde precisión en enteros grandes', () => {
    expect(formatMoney(Number.MAX_SAFE_INTEGER)).toBe('RD$90,071,992,547,409.91');
  });
  it('respeta moneda y decimales del espacio', () => {
    expect(formatMoney(12_345, { currency: 'USD', locale: 'en-US' })).toBe('$123.45');
    expect(formatMoney(1234, { decimals: 0, currency: 'JPY', locale: 'ja-JP' })).toContain('1,234');
  });
  it('rechaza no enteros', () => {
    expect(() => formatMoney(1.5)).toThrow(RangeError);
  });
  it('minorToDecimalString es exacto', () => {
    expect(minorToDecimalString(-105, 2)).toBe('-1.05');
    expect(minorToDecimalString(7, 3)).toBe('0.007');
    expect(minorToDecimalString(12, 0)).toBe('12');
  });
});

describe('fechas', () => {
  it('formatDate', () => {
    expect(formatDate('2026-11-26')).toBe('26 nov 2026');
  });
  it('el mes corto, el mismo en toda la app', () => {
    expect(['2026-09', '2026-12-24'].map((key) => shortMonth(key))).toEqual(['sept', 'dic']);
    expect(shortMonth('2026-01', true)).toBe('ene 26');
  });
  it('los contadores de Buscar, con separador de miles', () => {
    expect(t('common.search.all.m', { n: 3844, name: 'Movimientos' })).toBe('Ver los 3,844 en Movimientos');
    expect(t('common.search.these.f', { n: 1200 })).toBe('Ver las 1,200');
    expect(formatCount(3874)).toBe('3,874');
  });
  it('formatShortDate calla el año mientras no haga falta', () => {
    expect(formatShortDate('2026-01-05', '2026-12-23')).toBe('5 ene');
    expect(formatShortDate('2027-01-05', '2026-12-23')).toBe('5 ene');
    expect(formatShortDate('2027-12-05', '2026-12-23')).toBe('5 dic 2027');
    expect(formatShortDate('2025-12-05', '2026-12-23')).toBe('5 dic 2025');
  });
  it('formatDayHeader', () => {
    expect(formatDayHeader('2026-11-26', '2026-11-26')).toBe('Hoy');
    expect(formatDayHeader('2026-11-25', '2026-11-26')).toBe('Ayer');
    expect(formatDayHeader('2026-11-26', '2026-12-01')).toBe('jueves 26');
  });
  it('formatDayTitle', () => {
    expect(formatDayTitle('2026-11-27', '2026-11-27')).toBe('Hoy');
    expect(formatDayTitle('2026-11-26', '2026-11-27')).toBe('Ayer');
    expect(formatDayTitle('2026-11-25', '2026-11-27')).toMatch(/^Miércoles 25 nov/);
    expect(formatDayTitle('2025-11-25', '2026-11-27')).toContain('2025');
  });
  it('formatRelativeDay', () => {
    expect(formatRelativeDay('2026-11-23', '2026-11-26')).toBe('hace 3 días');
    expect(formatRelativeDay('2026-11-26', '2026-11-26')).toBe('hoy');
  });
  it('formatPeriod', () => {
    expect(formatPeriod('2026-11-05', 'month')).toBe('noviembre 2026');
    expect(formatPeriod('2026-11-05', 'quarter')).toBe('T4 2026');
    expect(formatPeriod('2026-11-05', 'year')).toBe('2026');
  });
  it('rechaza fechas inválidas', () => {
    expect(() => formatDate('26/11/2026')).toThrow(RangeError);
  });
});
