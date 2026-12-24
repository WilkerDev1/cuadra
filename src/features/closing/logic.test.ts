import { describe, expect, it } from 'vitest';
import { movementsHref } from '../../app/data/txFilterUrl';
import type { AttentionItem, AttentionKind, CloseStep } from '../../core';
import { isMonthEnd, stepHref, stepNames } from './logic';

const item = (kind: AttentionKind, over: Partial<AttentionItem> = {}): AttentionItem => ({
  key: kind, kind, destination: 'accounts', urgency: 'closing', count: 1, amountMinor: null, date: null, ref: null, facts: {}, ...over,
});
const step = (key: CloseStep['key'], items: AttentionItem[]): CloseStep => ({ key, done: items.length === 0, count: items.length, amountMinor: null, items });
const landing = (d: string) => (d === 'control' ? '/e/w/cierres' : `/e/w/${d}`);
const href = (s: CloseStep, opens = () => true) => stepHref(s, 'w', landing, opens);

describe('pasos del cierre', () => {
  it('cada paso lleva a donde se resuelve', () => {
    const bank = (id: string) => item('account_unreconciled', { ref: { type: 'account', id }, facts: { name: id } });
    expect(href(step('banks', [bank('a1')]))).toBe('/e/w/cuentas/a1/conciliar');
    expect(href(step('cash', [item('cash_uncounted', { ref: { type: 'account', id: 'c1' }, facts: { name: 'Caja' } })]))).toBe('/e/w/cuentas/c1/contar');
    expect(href(step('banks', [bank('a1'), bank('a2')]))).toBe('/e/w/accounts');
    // Dos fechas del mismo fijo: es un fijo, y se abre él.
    const date = (dueDate: string) => item('schedule_due', { key: dueDate, destination: 'upcoming', ref: { type: 'schedule', id: 's', dueDate } });
    expect(href(step('schedules', [date('2026-05-05'), date('2026-06-05')]))).toBe('/e/w/fijos/s?fecha=2026-05-05');
    expect(href(step('questions', [item('question_open', { destination: 'control' })]))).toBe('/e/w/preguntas');
    expect(href(step('taxes', [item('filing_due'), item('filing_due')]))).toBe('/e/w/impuestos');
    expect(href(step('receipts', [item('receipt_missing', { facts: { to: '2026-05-31' } })]))).toBe(movementsHref('w', { receiptMissing: true, period: { to: '2026-05-31' } }));
  });
  it('sin enlace si está hecho, la pantalla no existe o es esta misma', () => {
    expect(href(step('banks', []))).toBeNull();
    expect(href(step('taxes', [item('filing_due')]), () => false)).toBeNull();
    expect(href(step('signals', [item('signal', { destination: 'control' })]))).toBeNull();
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
