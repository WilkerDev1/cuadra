import { describe, expect, it } from 'vitest';
import type { ScheduleSuggestion, SubscriptionView } from '../../../core';
import { asksOf } from './asks';

const today = '2026-12-24';
const sub = (id: string, more: Partial<SubscriptionView> = {}): SubscriptionView => ({
  scheduleId: id, description: id, service: null, accountId: 'a', amountMinor: 1_000, amountIsEstimate: false, rule: {} as SubscriptionView['rule'], status: 'active', next: null,
  monthlyMinor: 1_000, yearlyMinor: 12_000, priceChange: null, trial: null, cancelledOn: null, chargedAfter: [], sameKindIds: [], charges: [], paidMinor: 0, silentSince: null, keptOn: null, askUse: false, ...more,
});
const kinds = (subs: SubscriptionView[], ideas: ScheduleSuggestion[] = []) => asksOf(subs, ideas, today).map((a) => a.key);
const raised = { fromMinor: 800, toMinor: 1_000, since: '2026-11-14' };

describe('lo que conviene contestar', () => {
  it('de lo más urgente a lo que puede esperar', () => {
    const idea = { key: 'k' } as ScheduleSuggestion;
    const list = [
      sub('uso', { askUse: true }),
      sub('subió', { priceChange: raised }),
      sub('callada', { silentSince: '2026-09-06' }),
      sub('prueba', { status: 'trial', trial: { endsOn: '2026-12-27', state: 'active', daysLeft: 3 } }),
      sub('cobrada', { status: 'cancelled', cancelledOn: '2026-11-20', chargedAfter: [{ transactionId: 't', date: '2026-12-02', amountMinor: 780 }] }),
    ];
    expect(kinds(list, [idea])).toEqual(['after:cobrada', 'trial:prueba', 'silent:callada', 'price:subió', 'idea:k', 'use:uso']);
  });
  it('contestada, no vuelve; si después sube otra vez, sí', () => {
    expect(kinds([sub('a', { priceChange: raised, keptOn: '2026-12-01' })])).toEqual([]);
    expect(kinds([sub('a', { priceChange: raised, keptOn: '2026-10-01' })])).toEqual(['price:a']);
    expect(kinds([sub('a', { silentSince: '2026-09-06', keptOn: '2026-12-01' })])).toEqual([]);
    expect(kinds([sub('a', { status: 'cancelled', chargedAfter: [{ transactionId: 't', date: '2026-12-02', amountMinor: 1 }], keptOn: '2026-12-03' })])).toEqual([]);
  });
  it('una bajada, una subida vieja o una prueba con semanas por delante no preguntan', () => {
    expect(kinds([sub('a', { priceChange: { fromMinor: 1_000, toMinor: 800, since: '2026-11-14' } })])).toEqual([]);
    expect(kinds([sub('a', { priceChange: { ...raised, since: '2026-02-14' } })])).toEqual([]);
    expect(kinds([sub('a', { status: 'trial', trial: { endsOn: '2027-01-20', state: 'active', daysLeft: 27 } })])).toEqual([]);
  });
  it('lo que cuesta de más al año sigue el ritmo de cobro', () => {
    expect(asksOf([sub('a', { priceChange: raised })], [], today)[0]).toMatchObject({ amountMinor: 200, yearlyMinor: 2_400 });
    expect(asksOf([sub('a', { yearlyMinor: 1_000, priceChange: raised })], [], today)[0]).toMatchObject({ yearlyMinor: 200 });
  });
  it('dos para lo mismo son una pregunta, con la más cara delante, hasta contestar por las dos', () => {
    const cheap = sub('b', { yearlyMinor: 6_000, sameKindIds: ['a'] });
    const [ask] = asksOf([cheap, sub('a', { sameKindIds: ['b'] })], [], today);
    expect(ask).toMatchObject({ kind: 'same', key: 'same:a', yearlyMinor: 18_000 });
    expect(asksOf([cheap, sub('a', { sameKindIds: ['b'] })], [], today)).toHaveLength(1);
    expect(kinds([{ ...cheap, keptOn: today }, sub('a', { sameKindIds: ['b'], keptOn: today })])).toEqual([]);
  });
  it('«¿la sigues usando?», de una en una y no de las que ya se pregunta otra cosa', () => {
    expect(kinds([sub('a', { askUse: true, priceChange: raised }), sub('b', { askUse: true, yearlyMinor: 5_000 }), sub('c', { askUse: true, yearlyMinor: 9_000 })])).toEqual(['price:a', 'use:c']);
  });
});
