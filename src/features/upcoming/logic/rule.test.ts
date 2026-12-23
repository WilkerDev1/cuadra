import { describe, expect, it } from 'vitest';
import type { ScheduleRule } from '../../../core';
import { t } from '../../../i18n';
import { dayOfMonth, draftOf, emptyRule, ruleErrors, ruleOf, rulePatch, ruleWords, type RuleDraft } from './rule';

const TODAY = '2026-12-23';
const rule = (over: Partial<ScheduleRule>): ScheduleRule => ({ freq: 'month', every: 1, days: [5], weekend: 'keep', startDate: '2026-01-05', endDate: null, maxTimes: null, ...over });
const draft = (over: Partial<RuleDraft>): RuleDraft => ({ ...emptyRule(TODAY), ...over });

describe('de lo contestado a la regla', () => {
  it.each([
    ['cada mes, el 5', { cadence: 'month', day: 5 }, { freq: 'month', every: 1, days: [5], startDate: TODAY }],
    ['quincena', { cadence: 'half' }, { freq: 'month', every: 1, days: [15, 31], startDate: TODAY }],
    ['lunes y jueves', { cadence: 'week', weekdays: [4, 1] }, { freq: 'week', every: 1, days: [1, 4], startDate: TODAY }],
    ['cada año', { cadence: 'year', on: '2027-02-14' }, { freq: 'year', every: 1, days: null, startDate: '2027-02-14' }],
    ['cada 14 días', { cadence: 'other', every: '14', unit: 'day', on: '2026-12-26' }, { freq: 'day', every: 14, days: null, startDate: '2026-12-26' }],
    ['cada 3 meses desde fin de mes', { cadence: 'other', every: '3', unit: 'month', on: '2026-12-31' }, { freq: 'month', every: 3, days: [31], startDate: '2026-12-31' }],
  ] as const)('%s', (_, over, want) => {
    expect(ruleOf(draft(over as Partial<RuleDraft>), TODAY)).toMatchObject(want);
  });
  it('el fin va aparte', () => {
    expect(ruleOf(draft({ ends: 'times', times: '12', endDate: '2027-01-01' }), TODAY)).toMatchObject({ maxTimes: 12, endDate: null });
    expect(ruleOf(draft({ ends: 'date', endDate: '2027-06-05' }), TODAY)).toMatchObject({ maxTimes: null, endDate: '2027-06-05' });
  });
  it('fin de abril es el último día; el 28 de un febrero bisiesto, no', () => {
    expect(dayOfMonth('2026-04-30')).toBe(31);
    expect(dayOfMonth('2028-02-28')).toBe(28);
  });
});

describe('lo que falta', () => {
  it('dice qué', () => {
    expect(ruleErrors(draft({}), TODAY)).toEqual([]);
    expect(ruleErrors(draft({ cadence: 'week', weekdays: [] }), TODAY)).toEqual(['weekdays']);
    expect(ruleErrors(draft({ cadence: 'half', pair: [15, 15] }), TODAY)).toEqual(['pair']);
    expect(ruleErrors(draft({ cadence: 'other', every: '0', on: '' }), TODAY)).toEqual(['every', 'on']);
    expect(ruleErrors(draft({ ends: 'date', endDate: '2020-01-01' }), TODAY)).toEqual(['endDate']);
    expect(ruleErrors(draft({ ends: 'times', times: 'dos' }), TODAY)).toEqual(['times']);
  });
});

describe('editar una regla guardada', () => {
  const cases: ScheduleRule[] = [
    rule({}),
    rule({ days: [15, 31] }),
    rule({ freq: 'week', days: [1, 3, 5] }),
    rule({ freq: 'year', days: null }),
    rule({ freq: 'day', every: 10, days: null }),
    rule({ every: 3, days: [31], maxTimes: 6 }),
    rule({ days: [5, 15, 25], weekend: 'before' }),
    rule({ freq: 'week', every: 2, days: [2, 4] }),
  ];
  it.each(cases.map((r) => [JSON.stringify(r), r] as const))('abrir y guardar sin tocar no cambia nada: %s', (_, r) => {
    const d = draftOf(r, '2027-01-05');
    expect(rulePatch(r, d, d)).toEqual({});
  });
  it('del 5 al 10 solo cambia el día', () => {
    const before = draftOf(rule({}), '2027-01-05');
    expect(rulePatch(rule({}), before, { ...before, day: 10 })).toEqual({ freq: 'month', every: 1, days: [10] });
  });
  it('mover la fecha de uno anual mueve desde cuándo se cuenta', () => {
    const r = rule({ freq: 'year', days: null });
    const before = draftOf(r, '2027-01-05');
    expect(rulePatch(r, before, { ...before, on: '2027-02-01' })).toEqual({ startDate: '2027-02-01' });
  });
  it('quitar el fin', () => {
    const r = rule({ maxTimes: 6 });
    const before = draftOf(r, '2027-01-05');
    expect(rulePatch(r, before, { ...before, ends: 'never' })).toEqual({ maxTimes: null });
  });
});

describe('con palabras', () => {
  it.each([
    [{}, 'Cada día 5'],
    [{ days: [31] }, 'El último día del mes'],
    [{ days: [15, 31] }, 'Cada 15 y último día'],
    [{ days: [1, 15] }, 'Cada 1 y 15'],
    [{ freq: 'week', days: [1, 4] }, 'Cada lunes y jueves'],
    [{ freq: 'week', every: 2, days: [5] }, 'Cada 2 semanas, el viernes'],
    [{ every: 3 }, 'Cada 3 meses, el 5'],
    [{ freq: 'day', every: 1, days: null }, 'Todos los días'],
    [{ freq: 'day', every: 10, days: null }, 'Cada 10 días'],
    [{ freq: 'year', days: null, startDate: '2026-02-14' }, 'Cada 14 de febrero'],
  ] as const)('%o', (over, words) => {
    expect(ruleWords(rule(over as Partial<ScheduleRule>), t)).toBe(words);
  });
});
