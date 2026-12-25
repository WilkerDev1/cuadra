import { describe, expect, it } from 'vitest';
import type { AttentionItem, AttentionKind, CloseStep } from '../../core';
import { isMonthEnd, lineAction, pendingCount, pendingLines, pendingSignals, stepNames } from './logic';

const item = (kind: AttentionKind, over: Partial<AttentionItem> = {}): AttentionItem => ({
  key: kind, kind, destination: 'accounts', urgency: 'closing', count: 1, amountMinor: null, date: null, ref: null, facts: {}, ...over,
});
const step = (key: CloseStep['key'], items: AttentionItem[]): CloseStep => ({ key, done: items.length === 0, count: items.length, amountMinor: null, items });
const landing = (d: string) => `/e/w/${d}`;
const lines = (...steps: CloseStep[]) => pendingLines({ steps }, 'w', landing, '2026-12-01', 2);
const bank = (id: string) => item('account_unreconciled', { key: id, ref: { type: 'account', id }, facts: { name: id } });
const actions = (...steps: CloseStep[]) => lines(...steps).map(({ line }) => lineAction(line, 'w'));

describe('lo que falta para cerrar', () => {
  it('cada cosa en su fila, con el botón que la resuelve', () => {
    expect(actions(step('banks', [bank('a1')]))).toEqual([{ word: 'reconcile', href: '/e/w/cuentas/a1/conciliar', post: false }]);
    expect(actions(step('cash', [item('cash_uncounted', { ref: { type: 'account', id: 'c1' }, facts: { name: 'Caja' } })]))).toEqual([{ word: 'count', href: '/e/w/cuentas/c1/contar', post: false }]);
    const date = item('schedule_due', { key: 'd', destination: 'upcoming', date: '2026-11-05', ref: { type: 'schedule', id: 's', dueDate: '2026-11-05' }, facts: { description: 'Luz', kind: 'expense' } });
    expect(actions(step('schedules', [date]))[0]).toMatchObject({ post: true, word: null });
    expect(actions(step('categories', [item('movement_unclassified', { facts: { to: '2026-11-30' }, count: 2 })]))[0]).toMatchObject({ word: 'classify' });
  });
  it('con muchas cuentas, una sola fila que abre la lista', () => {
    const many = lines(step('banks', ['a', 'b', 'c', 'd', 'e'].map(bank)));
    expect(many).toHaveLength(1);
    expect(lineAction(many[0]!.line, 'w')).toMatchObject({ word: null, post: false });
  });
  it('las señales van aparte, una a una, y cuentan como una cosa', () => {
    const signals = step('signals', [1, 2].map((n) => item('signal', { key: `k${n}`, destination: 'control', ref: { type: 'signal', id: `duplicate:t${n}` }, facts: { rule: 'duplicate' } })));
    expect(lines(signals)).toEqual([]);
    expect(pendingSignals({ steps: [signals] }).map((s) => [s.key, s.rule])).toEqual([['duplicate:t1', 'duplicate'], ['duplicate:t2', 'duplicate']]);
    expect(pendingCount(lines(step('banks', [bank('a1')])), 2)).toBe(2);
    expect(pendingCount([], 0)).toBe(0);
  });
  it('lo hecho no sale', () => {
    expect(lines(step('banks', []), step('cash', []))).toEqual([]);
  });
  it('nombra cada cosa una vez', () => {
    expect(stepNames(step('schedules', [item('schedule_due', { facts: { description: 'Alquiler' } }), item('schedule_due', { facts: { description: 'Alquiler' } }), item('schedule_due', { facts: { description: 'Luz' } })]))).toEqual(['Alquiler', 'Luz']);
  });
  it('una señal habla de un movimiento, pero se cuenta: no se nombra', () => {
    expect(stepNames(step('signals', [item('signal', { facts: { description: 'Compra de hielo' } })]))).toEqual([]);
  });
  it('fin de mes', () => {
    expect([isMonthEnd('2026-11-30'), isMonthEnd('2028-02-28'), isMonthEnd('2028-02-29'), isMonthEnd('2026-12-15')]).toEqual([true, false, true, false]);
  });
});
