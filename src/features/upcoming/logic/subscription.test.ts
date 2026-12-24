import { describe, expect, it } from 'vitest';
import type { SubscriptionView } from '../../../core';
import { isNews, noteOf, tintFor } from './subscription';

const base: SubscriptionView = {
  scheduleId: 's', description: 'Netflix', service: null, accountId: 'a', amountMinor: 79_500, amountIsEstimate: false,
  rule: { freq: 'month', every: 1, days: [10], weekend: 'keep', startDate: '2026-01-10', endDate: null, maxTimes: null },
  status: 'active', next: { dueDate: '2026-07-10', date: '2026-07-10' }, monthlyMinor: 79_500, yearlyMinor: 954_000, priceChange: null, trial: null, cancelledOn: null, chargedAfter: [], sameKindIds: [], charges: [], paidMinor: 0, silentSince: null, keptOn: null, askUse: false,
};
const note = (over: Partial<SubscriptionView>) => noteOf({ ...base, ...over }, '2026-06-15');

describe('lo que dice cada fila', () => {
  it('sin nada que contar, cuándo se cobra', () => expect(note({})).toEqual({ kind: 'next', date: '2026-07-10' }));
  it('un cobro después de cancelar manda sobre todo', () => {
    const n = note({ status: 'cancelled', cancelledOn: '2026-05-01', chargedAfter: [{ transactionId: 't', date: '2026-06-10', amountMinor: 1 }] });
    expect(n).toEqual({ kind: 'after', date: '2026-06-10' });
    expect(isNews(n)).toBe(true);
  });
  it('una subida reciente se dice; una de hace un año, ya no', () => {
    expect(note({ priceChange: { fromMinor: 69_500, toMinor: 79_500, since: '2026-03-10' } })).toEqual({ kind: 'price', amountMinor: 10_000, up: true, date: '2026-03-10' });
    expect(note({ priceChange: { fromMinor: 69_500, toMinor: 79_500, since: '2025-06-10' } })).toMatchObject({ kind: 'next' });
    expect(isNews(note({ priceChange: { fromMinor: 79_500, toMinor: 69_500, since: '2026-03-10' } }))).toBe(false);
  });
  it('a prueba, dos de lo mismo y en pausa', () => {
    expect(note({ status: 'trial', trial: { endsOn: '2026-06-20', state: 'active', daysLeft: 5 } })).toMatchObject({ kind: 'trial', daysLeft: 5 });
    expect(note({ sameKindIds: ['b'] })).toEqual({ kind: 'same', ids: ['b'] });
    expect(note({ status: 'paused', next: null })).toEqual({ kind: 'paused' });
  });
  it('el color de un nombre no cambia', () => expect(tintFor('Netflix')).toBe(tintFor('netflix')));
});
