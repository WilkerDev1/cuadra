import { afterEach, describe, expect, it } from 'vitest';
import { setDateStyle } from '../../core/dates';
import { dateShortcuts, dayProblem, maskDate, monthWeeks, moveDay, readDate, typedDate, wholeDate } from './dateText';

const TODAY = '2026-12-23';
afterEach(() => setDateStyle('words'));

describe('escribir una fecha', () => {
  it('se enseña como se escribe a mano, y vuelve', () => {
    expect(typedDate(TODAY)).toBe('23/12/2026');
    expect(wholeDate('23/12/2026')).toBe(TODAY);
    setDateStyle('iso');
    expect(typedDate(TODAY)).toBe(TODAY);
    expect(wholeDate(TODAY)).toBe(TODAY);
  });
  it('mientras se teclea solo vale entera y si existe', () => {
    expect(['23/12', '23/12/20', '31/2/2026', '0/1/2026', ''].map(wholeDate)).toEqual([null, null, null, null, null]);
    expect(['3/1/2027', '03-01-2027', '03012027'].map(wholeDate)).toEqual(['2027-01-03', '2027-01-03', '2027-01-03']);
  });
  it('al salir entiende lo que se quiso decir', () => {
    const read = (s: string) => readDate(s, TODAY);
    expect(['Hoy', 'ayer', 'mañana'].map(read)).toEqual([TODAY, '2026-12-22', '2026-12-24']);
    expect(['15', '15/', '15/3', '15/3/27', '15 mar', '15 de marzo de 2027', '15 marzo 27'].map(read)).toEqual(['2026-12-15', '2026-12-15', '2026-03-15', '2027-03-15', '2026-03-15', '2027-03-15', '2027-03-15']);
    expect(['', 'x', '32', '30/2', '15 xyz', '1/1/1200'].map(read)).toEqual([null, null, null, null, null, null]);
  });
  it('pone las barras al teclear y no al borrar', () => {
    expect(maskDate('23', '2')).toBe('23/');
    expect(maskDate('23/12', '23/1')).toBe('23/12/');
    expect(maskDate('23', '23/')).toBe('23');
    expect(maskDate('2/', '2')).toBe('2/');
  });
});

describe('qué días valen', () => {
  it('dice por qué no', () => {
    const limits = { min: '2026-12-10', max: '2026-12-31', closed: '2026-11-30' };
    expect(['2026-11-30', '2026-12-01', '2026-12-10', '2027-01-01'].map((d) => dayProblem(d, limits))).toEqual(['closed', 'min', null, 'max']);
    expect(dayProblem('2020-01-01', { min: '', max: '', closed: null })).toBeNull();
  });
  it('los atajos van hacia donde toca y no ofrecen lo que no vale', () => {
    expect(dateShortcuts(false, TODAY, TODAY, {}).map((s) => s.iso)).toEqual([TODAY, '2026-12-22', '2026-11-30']);
    expect(dateShortcuts(false, TODAY, TODAY, { closed: '2026-11-30' }).map((s) => s.id)).toEqual(['today', 'yesterday']);
    expect(dateShortcuts(true, TODAY, TODAY, { min: '2026-12-24' }).map((s) => [s.id, s.iso])).toEqual([['in15', '2027-01-07'], ['in30', '2027-01-22'], ['monthEnd', '2026-12-31']]);
    expect(dateShortcuts(true, '2026-12-31', '2026-12-31', {}).at(-1)).toEqual({ id: 'nextMonthEnd', iso: '2027-01-31' });
  });
});

describe('el mes', () => {
  it('empieza el día que se eligió y no pierde ninguno', () => {
    const monday = monthWeeks('2026-12', 1); // el 1 es martes
    expect(monday[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(monthWeeks('2026-12', 7)[0]?.slice(0, 3)).toEqual([null, null, '2026-12-01']);
    expect(monday.flat().filter((d) => d !== null)).toHaveLength(31);
    expect(monday.every((w) => w.length === 7)).toBe(true);
  });
  it('se recorre con el teclado', () => {
    const go = (key: string, shift = false) => moveDay(TODAY, key, shift, 1); // miércoles
    expect([go('ArrowLeft'), go('ArrowDown'), go('Home'), go('End'), go('PageUp'), go('PageDown', true), go('x')]).toEqual(['2026-12-22', '2026-12-30', '2026-12-21', '2026-12-27', '2026-11-23', '2027-12-23', null]);
    expect(moveDay('2026-01-31', 'PageDown', false, 1)).toBe('2026-02-28');
  });
});
