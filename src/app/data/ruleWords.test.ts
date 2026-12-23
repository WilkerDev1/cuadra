import { describe, expect, it } from 'vitest';
import type { ScheduleRule } from '../../core';
import { t } from '../../i18n';
import { ruleWords } from './ruleWords';

const rule = (over: Partial<ScheduleRule>): ScheduleRule => ({ freq: 'month', every: 1, days: [5], weekend: 'keep', startDate: '2026-01-05', endDate: null, maxTimes: null, ...over });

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
