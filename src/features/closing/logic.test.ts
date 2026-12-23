import { describe, expect, it } from 'vitest';
import type { AttentionItem, CloseStep } from '../../core';
import { isMonthEnd, stepHref, stepNames } from './logic';

const item = (over: Partial<AttentionItem>): AttentionItem => ({ key: 'k', kind: 'signal', count: 1, amountMinor: null, date: null, target: { to: 'signals' }, facts: {}, ...over });
const step = (key: CloseStep['key'], items: AttentionItem[]): CloseStep => ({ key, done: items.length === 0, count: items.length, amountMinor: null, items });
const all = () => true;

describe('pasos del cierre', () => {
  it('cada paso lleva a donde se resuelve', () => {
    const bank = (id: string, name: string) => item({ kind: 'account_unreconciled', target: { to: 'account', id }, facts: { name } });
    expect(stepHref(step('banks', [bank('a1', 'Popular')]), 'w', all)).toBe('/e/w/cuentas/a1');
    expect(stepHref(step('banks', [bank('a1', 'Popular'), bank('a2', 'BHD')]), 'w', all)).toBe('/e/w/cuentas');
    expect(stepHref(step('questions', [item({ target: { to: 'questions' } })]), 'w', all)).toBe('/e/w/preguntas');
    expect(stepHref(step('categories', [item({ target: { to: 'movements', filter: { kinds: ['expense'] } } })]), 'w', all)).toMatch(/^\/e\/w\/movimientos\?/);
  });
  it('sin enlace si está hecho o la pantalla no existe', () => {
    expect(stepHref(step('signals', []), 'w', all)).toBeNull();
    expect(stepHref(step('signals', [item({})]), 'w', () => false)).toBeNull();
  });
  it('nombra cada cosa una vez', () => {
    expect(stepNames(step('schedules', [item({ facts: { name: 'Alquiler' } }), item({ facts: { name: 'Alquiler' } }), item({ facts: { name: 'Luz' } })]))).toEqual(['Alquiler', 'Luz']);
  });
  it('fin de mes', () => {
    expect([isMonthEnd('2026-11-30'), isMonthEnd('2028-02-28'), isMonthEnd('2028-02-29'), isMonthEnd('2026-12-15')]).toEqual([true, false, true, false]);
  });
});
