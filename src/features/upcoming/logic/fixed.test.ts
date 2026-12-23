import { describe, expect, it } from 'vitest';
import type { ScheduleView } from '../../../core';
import { groupFixed } from './fixed';

const one = (description: string, over: Partial<ScheduleView> = {}): ScheduleView => ({ description, kind: 'expense', status: 'active', overdueCount: 0, next: { date: '2026-07-01', dueDate: '2026-07-01' }, ...over }) as ScheduleView;

describe('la lista de Fijos', () => {
  it('primero lo que sale; lo parado, al final aunque también saliera', () => {
    const groups = groupFixed([one('Sueldo', { kind: 'income' }), one('Gimnasio', { status: 'paused' }), one('Luz'), one('Cable', { status: 'ended', next: null }), one('Ahorro', { kind: 'transfer' }), one('Préstamo', { status: 'finished', next: null })]);
    expect(groups.map((g) => [g.id, g.items.map((s) => s.description)])).toEqual([
      ['expense', ['Luz']], ['income', ['Sueldo']], ['transfer', ['Ahorro']], ['paused', ['Gimnasio']], ['ended', ['Cable', 'Préstamo']],
    ]);
  });
  it('dentro, lo atrasado y luego lo más cercano', () => {
    const [g] = groupFixed([one('Agua'), one('Colegio', { next: { date: '2026-06-20', dueDate: '2026-06-20' } }), one('Renta', { overdueCount: 2, next: { date: '2026-07-30', dueDate: '2026-07-30' } })]);
    expect(g!.items.map((s) => s.description)).toEqual(['Renta', 'Colegio', 'Agua']);
  });
});
