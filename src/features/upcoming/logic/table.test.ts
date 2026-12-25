import { describe, expect, it } from 'vitest';
import type { ForecastItem } from '../../../core';
import type { AgendaDay } from './days';
import { pathLines, tableRows } from './table';

const item = (over: Partial<ForecastItem>): ForecastItem => ({
  key: 'k', source: 'schedule', date: '2026-12-30', dueDate: '2026-12-30', description: 'Luz', kind: 'expense', amountMinor: 100, amountIsEstimate: false,
  accountId: 'a', toAccountId: null, scheduleId: 's', debtId: null, transactionId: null, mode: 'confirm', state: 'upcoming', reason: 'confirm', netMinor: -100, ...over,
});
const day = (date: string, leftMinor: number | null): AgendaDay => ({ date, items: [], done: [], outMinor: 0, inMinor: 0, leftMinor });

describe('tableRows', () => {
  const days = [day('2026-12-20', null), day('2026-12-30', 900)];
  it('lo que sale y lo que entra, cada uno en su columna, y el saldo de su día', () => {
    const rows = tableRows([item({ netMinor: 500, kind: 'income' }), item({ amountIsEstimate: true })], days, () => 'Banco');
    expect(rows.map((r) => [r.inMinor, r.outMinor, r.leftMinor, r.about, r.from])).toEqual([[500, 0, 900, false, 'Banco'], [0, 100, 900, true, 'Banco']]);
  });
  it('lo atrasado no lleva saldo: cuenta hoy', () => {
    expect(tableRows([item({ date: '2026-12-20', state: 'overdue' })], days, () => '')[0]).toMatchObject({ late: true, leftMinor: null });
  });
  it('entre cuentas propias no entra ni sale', () => {
    expect(tableRows([item({ kind: 'transfer', netMinor: 0 })], days, () => '')[0]).toMatchObject({ inMinor: 0, outMinor: 0 });
  });
});

describe('pathLines', () => {
  const point = (date: string, balanceMinor: number, inMinor = 0, outMinor = 0) => ({ date, balanceMinor, inMinor, outMinor });
  const view = { points: [point('2026-12-30', 100), point('2026-12-31', 100), point('2027-01-01', 40, 0, 60), point('2027-01-02', 40), point('2027-01-03', 40)], lowest: { date: '2027-01-01', balanceMinor: 40 } };
  it('hoy, los días en que algo se mueve y el último; el más bajo, marcado', () => {
    expect(pathLines(view).map((l) => [l.date, l.outMinor, l.balanceMinor, l.wasMinor, l.lowest])).toEqual([['2026-12-30', 0, 100, null, false], ['2027-01-01', 60, 40, null, true], ['2027-01-03', 0, 40, null, false]]);
  });
  it('al probar, también el día en que caía antes, con el saldo que tenía', () => {
    const was = { points: view.points.map((p) => (p.date === '2027-01-02' ? point(p.date, 10, 0, 90) : p)) };
    expect(pathLines(view, was).map((l) => [l.date, l.wasMinor])).toEqual([['2026-12-30', 100], ['2027-01-01', 40], ['2027-01-02', 10], ['2027-01-03', 40]]);
  });
});
