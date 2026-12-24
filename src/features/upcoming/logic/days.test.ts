import { describe, expect, it } from 'vitest';
import { addDays, type ForecastItem, type SettledItem } from '../../../core';
import { agendaDays, backTo, firstDay, outUntil } from './days';

const item = (date: string, netMinor: number, today = '2026-12-31'): ForecastItem => ({
  key: `${date}${netMinor}`, source: 'schedule', date, dueDate: date, description: 'Fijo', kind: netMinor > 0 ? 'income' : 'expense', amountMinor: Math.abs(netMinor), amountIsEstimate: false,
  accountId: 'a', toAccountId: null, scheduleId: 's', debtId: null, transactionId: null, mode: 'confirm', state: date < today ? 'overdue' : date === today ? 'today' : 'upcoming', reason: 'confirm', netMinor,
});
const paid = (date: string): SettledItem => ({ date, description: 'Pago', kind: 'expense', amountMinor: 5, accountId: 'a', toAccountId: null, scheduleId: 's', debtId: null, transactionId: date });
const view = (from: string, length: number, items: ForecastItem[]) => ({ from, items, points: Array.from({ length }, (_, i) => ({ date: addDays(from, i), balanceMinor: 100 - i, inMinor: 0, outMinor: 0 })) });

describe('agendaDays', () => {
  it('va de corrido por el fin de año, con lo atrasado en su día y lo pagado en el suyo', () => {
    const days = agendaDays(view('2026-12-31', 3, [item('2026-12-30', -7), item('2027-01-01', -9), item('2027-01-01', 20)]), [paid('2026-12-29'), paid('2026-12-31')], 2);
    expect(days.map((d) => [d.date, d.items.length, d.done.length, d.outMinor, d.inMinor, d.leftMinor])).toEqual([
      ['2026-12-29', 0, 1, 0, 0, null],
      ['2026-12-30', 1, 0, 7, 0, null],
      ['2026-12-31', 0, 1, 0, 0, 100],
      ['2027-01-01', 2, 0, 9, 20, 99],
      ['2027-01-02', 0, 0, 0, 0, 98],
    ]);
  });

  it('lo que solo cambia de cuenta sale en su día y no suma', () => {
    const [day] = agendaDays(view('2026-12-31', 1, [item('2026-12-31', 0)]), [], 0);
    expect(day).toMatchObject({ outMinor: 0, inMinor: 0, items: [{ netMinor: 0 }] });
  });
});

describe('outUntil', () => {
  const items = [item('2026-12-20', -7), item('2026-12-31', -5), item('2027-01-15', 900), item('2027-01-15', -40), item('2027-01-30', -1), item('2027-01-02', 0)];
  it('antes de cobrar: con lo atrasado y sin lo del mismo día', () => {
    expect(outUntil(items, '2027-01-14')).toBe(12);
  });
  it('en un tramo: también lo del último día', () => {
    expect(outUntil(items, '2027-01-30')).toBe(53);
  });
});

describe('backTo', () => {
  it('llega hasta lo atrasado más viejo, sin pasar de dos meses', () => {
    expect(backTo([item('2026-12-30', -7)], '2026-12-31')).toBe(14);
    expect(backTo([item('2026-11-30', -7)], '2026-12-31')).toBe(31);
    expect(backTo([item('2025-01-01', -7)], '2026-12-31')).toBe(62);
    expect(backTo([], '2026-12-31')).toBe(14);
  });
});

describe('firstDay', () => {
  it('es el primer atrasado que cabe cerca; más lejos o sin ninguno, hoy', () => {
    const days = agendaDays(view('2026-12-31', 2, [item('2026-12-20', -7), item('2026-12-29', -7)]), [], 14);
    expect(firstDay(days, '2026-12-31', 3)).toBe('2026-12-29');
    expect(firstDay(days, '2026-12-31', 1)).toBe('2026-12-31');
    expect(firstDay(agendaDays(view('2026-12-31', 2, []), [], 14), '2026-12-31', 3)).toBe('2026-12-31');
  });
});
