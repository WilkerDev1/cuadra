import { describe, expect, it } from 'vitest';
import type { ForecastItem } from '../../../core';
import type { AgendaDay } from './days';
import { tableRows } from './table';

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
