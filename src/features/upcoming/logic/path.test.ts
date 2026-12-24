import { describe, expect, it } from 'vitest';
import type { ForecastItem } from '../../../core';
import { movers, pathMarks } from './path';

const TODAY = '2026-12-24';
const item = (over: Partial<ForecastItem>): ForecastItem => ({
  key: over.key ?? over.description ?? 'k', source: 'schedule', date: TODAY, dueDate: over.date ?? TODAY, description: 'Luz', kind: 'expense', amountMinor: 100, amountIsEstimate: false,
  accountId: 'a', toAccountId: null, scheduleId: 's', debtId: null, transactionId: null, mode: 'confirm', state: 'upcoming', reason: 'confirm', netMinor: -100, ...over,
});

describe('pathMarks', () => {
  it('una por día: la cosa que más mueve en el sentido en que acaba el día', () => {
    const marks = pathMarks([item({ key: 'cobro', date: '2026-12-30', netMinor: 500 }), item({ key: 'luz', date: '2026-12-30', netMinor: -100 }), item({ key: 'casa', date: '2027-01-01', netMinor: -300 })], TODAY);
    expect(marks.map((m) => [m.date, m.item.key, m.weight])).toEqual([['2026-12-30', 'cobro', 400], ['2027-01-01', 'casa', 300]]);
  });
  it('lo atrasado cuenta hoy; lo que no mueve el saldo no lleva marca', () => {
    expect(pathMarks([item({ key: 'tarde', date: '2026-12-20' }), item({ key: 'ahorro', date: '2026-12-28', netMinor: 0 })], TODAY).map((m) => [m.date, m.item.key])).toEqual([[TODAY, 'tarde']]);
  });
  it('un día que entra lo mismo que sale no deja escalón', () => {
    expect(pathMarks([item({ key: 'a', netMinor: 100 }), item({ key: 'b', netMinor: -100 })], TODAY)).toEqual([]);
  });
});

describe('movers', () => {
  const fixed = (id: string) => ({ id, status: 'active' as const });
  const items = [
    item({ key: '1', scheduleId: 'renta', date: '2027-01-01', netMinor: -300 }),
    item({ key: '2', scheduleId: 'colegio', date: '2027-01-03', netMinor: -200 }),
    item({ key: '3', scheduleId: 'colegio', date: '2027-01-10', netMinor: -200 }),
    item({ key: '4', scheduleId: 'sueldo', date: '2026-12-30', netMinor: 900 }),
    item({ key: '5', scheduleId: null, source: 'debt', debtId: 'd', date: '2027-01-02', netMinor: -999 }),
    item({ key: '6', scheduleId: 'tarde', date: '2027-01-20', netMinor: -800 }),
  ];
  const all = ['renta', 'colegio', 'sueldo', 'tarde'].map(fixed);
  it('los fijos que más quitan hasta el día más bajo, sumados', () => {
    expect(movers({ items, lowest: { date: '2027-01-15', balanceMinor: 0 } }, all, 4).map((s) => s.id)).toEqual(['colegio', 'renta']);
  });
  it('si antes del más bajo no hay ninguno, los de todo el tramo', () => {
    expect(movers({ items, lowest: { date: TODAY, balanceMinor: 0 } }, all, 2).map((s) => s.id)).toEqual(['tarde', 'colegio']);
  });
  it('uno en pausa no se puede probar', () => {
    expect(movers({ items, lowest: { date: '2027-01-15', balanceMinor: 0 } }, [{ id: 'renta', status: 'paused' as const }, fixed('colegio')], 4).map((s) => s.id)).toEqual(['colegio']);
  });
});
