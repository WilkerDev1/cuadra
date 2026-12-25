import { describe, expect, it } from 'vitest';
import type { ScheduleAgendaItem } from '../../../core';
import { answerOf, blockOf, bulkOf, groupAgenda, refKey, splitDay } from './agenda';

const TODAY = '2026-12-23';
const item = (over: Partial<ScheduleAgendaItem>): ScheduleAgendaItem => ({
  key: 'k', source: 'schedule', date: TODAY, dueDate: TODAY, description: 'Luz', kind: 'expense', amountMinor: 230_000, amountIsEstimate: false,
  accountId: 'a', toAccountId: null, scheduleId: 's', debtId: null, transactionId: null, mode: 'confirm', state: 'today', reason: 'confirm', ...over,
});

describe('grupos', () => {
  it('atrasados, hoy, antes de cobrar y desde que se cobra; sin grupos vacíos', () => {
    const groups = groupAgenda(
      [item({ key: '1', state: 'overdue', date: '2026-12-15' }), item({ key: '2', state: 'upcoming', date: '2026-12-29' }), item({ key: '3', state: 'upcoming', date: '2026-12-30', kind: 'income' })],
      '2026-12-30',
    );
    expect(groups.map((g) => [g.id, g.items.map((i) => i.key)])).toEqual([['overdue', ['1']], ['before', ['2']], ['after', ['3']]]);
  });
  it('sin ingreso fijo, parte en una semana', () => {
    expect(splitDay({ next: null }, TODAY)).toBe('2026-12-30');
    expect(splitDay({ next: item({ date: '2027-01-15' }) }, TODAY)).toBe('2027-01-15');
  });
});

describe('qué se puede contestar', () => {
  it('monto fijo se registra; estimado se escribe; tarjeta se paga', () => {
    expect(answerOf(item({}))).toBe('post');
    expect(answerOf(item({ reason: 'held' }))).toBe('post');
    expect(answerOf(item({ amountIsEstimate: true, reason: 'estimate' }))).toBe('ask');
    expect(answerOf(item({ source: 'card', scheduleId: null }))).toBe('pay_card');
  });
  it('lo que fallaría no ofrece botón y dice por qué', () => {
    const closed = item({ reason: 'period_closed' });
    expect(answerOf(closed)).toBeNull();
    expect(blockOf(closed)).toBe('period_closed');
    expect(blockOf(item({}))).toBeNull();
  });
  it('una deuda o una factura se cobra o se paga desde la fila', () => {
    for (const source of ['debt', 'invoice'] as const) expect(answerOf(item({ source, scheduleId: null }))).toBe('collect');
  });
  it('un movimiento ya anotado o el doble sueldo no se registran desde aquí', () => {
    for (const source of ['transaction', 'bonus'] as const) expect(answerOf(item({ source, scheduleId: null }))).toBeNull();
  });
});

describe('registrar varias', () => {
  it('deja fuera las estimadas, las impedidas y las que ya parecen anotadas', () => {
    const items = [
      item({ scheduleId: 'fija' }),
      item({ scheduleId: 'luz', amountIsEstimate: true }),
      item({ scheduleId: 'cerrada', reason: 'period_closed' }),
      item({ scheduleId: 'ya' }),
    ];
    expect(bulkOf(items, new Set([refKey({ scheduleId: 'ya', dueDate: TODAY })]))).toEqual([{ scheduleId: 'fija', dueDate: TODAY }]);
  });
});
