// Suscripciones: reconocerlas, lo que cuestan de verdad y lo que nadie avisa.
import { describe, expect, it } from 'vitest';
import { equivalents, monthlyEquivalent, yearlyEquivalent } from './schedule-rule';
import { COMMON_SERVICES, matchService } from './service-catalog';
import { askUse, chargesAfterCancel, duplicateKinds, priceChange, trialState, type Charge } from './subscriptions';
import type { ScheduleRule } from './types';
import { prng } from '../test/prng';

const rule = (freq: ScheduleRule['freq'], extra: Partial<ScheduleRule> = {}): ScheduleRule => ({ freq, every: 1, days: null, weekend: 'keep', startDate: '2026-01-10', endDate: null, maxTimes: null, ...extra });
const charges = (...xs: Array<[string, number]>): Charge[] => xs.map(([date, amountMinor]) => ({ date, amountMinor }));

describe('qué servicio es', () => {
  it.each([
    ['Netflix', 'Netflix'], ['NETFLIX.COM 866-579-7172', 'Netflix'], ['PAYPAL *SPOTIFY P1A2', 'Spotify'], ['Disney Plus', 'Disney+'], ['DISNEY+', 'Disney+'],
    ['Google YouTubePremium', 'YouTube Premium'], ['YouTube Music', 'YouTube Music'], ['APPLE.COM/BILL', 'Apple'], ['OPENAI *CHATGPT SUBSCR', 'ChatGPT'],
    ['Claude AI subscription', 'Claude'], ['Icloud storage', 'iCloud'], ['Gym', 'Gimnasio'], ['Suscripción Canva Pro', 'Canva'], ['Amazon Prime', 'Prime Video'],
  ])('«%s» → %s', (text, name) => expect(matchService(text)?.name).toBe(name));
  it.each(['Pago a Claude por la pintura', 'Viaje a Disney', 'Adobe para la pared', 'Max compró pan', 'Colmado', 'Netflixeando', '', 'Cable apple del teléfono'])('«%s» no es ninguno', (text) =>
    expect(matchService(text)).toBeNull());
  it('las que se ofrecen al empezar existen y no se repiten', () => {
    expect(COMMON_SERVICES.every(Boolean)).toBe(true);
    expect(new Set(COMMON_SERVICES.map((s) => s.key)).size).toBe(COMMON_SERVICES.length);
  });
});

describe('al mes y al año, exactos', () => {
  it('una mensual son doce al año; una anual, su doceava parte', () => {
    expect(yearlyEquivalent(rule('month', { days: [10] }), 69_500)).toBe(834_000);
    expect(monthlyEquivalent(rule('year'), 120_000)).toBe(10_000);
    expect(monthlyEquivalent(rule('year'), 100_000)).toBe(8_333); // 8,333.33…
    expect(yearlyEquivalent(rule('year', { every: 2 }), 100_001)).toBe(50_001); // la mitad sube
    expect(yearlyEquivalent(rule('month', { every: 3, days: [10] }), 25_000)).toBe(100_000);
    expect(yearlyEquivalent(rule('week', { days: [5] }), 7_000)).toBe(365_000);
  });
  it('la suma se redondea una vez, no una por cada una', () => {
    const twelve = Array.from({ length: 12 }, () => ({ rule: rule('year'), amountMinor: 10_000 }));
    expect(equivalents(twelve)).toEqual({ monthlyMinor: 10_000, yearlyMinor: 120_000 });
    expect(twelve.reduce((s, i) => s + monthlyEquivalent(i.rule, i.amountMinor), 0)).toBe(9_996);
    expect(equivalents([])).toEqual({ monthlyMinor: 0, yearlyMinor: 0 });
  });
  it('propiedad: doce meses y el año no se separan más de seis centavos, y el orden no importa', () => {
    const r = prng(7);
    for (let i = 0; i < 300; i++) {
      const items = Array.from({ length: r.int(1, 12) }, () => {
        const freq = r.pick(['week', 'month', 'year'] as const);
        return { rule: rule(freq, { every: r.int(1, 6) }), amountMinor: r.int(1, 9_000_000) };
      });
      const { monthlyMinor, yearlyMinor } = equivalents(items);
      expect(Math.abs(monthlyMinor * 12 - yearlyMinor)).toBeLessThanOrEqual(6);
      expect(equivalents([...items].reverse())).toEqual({ monthlyMinor, yearlyMinor });
    }
  });
});

describe('¿la sigues usando?', () => {
  const monthly = charges(['2026-03-10', 500], ['2026-04-10', 500], ['2026-05-10', 500]);
  it('se pregunta cuando ya se ha pagado tres veces, no recién puesta', () => {
    expect(askUse({ charges: monthly, keptOn: null }, '2026-06-15')).toBe(true);
    expect(askUse({ charges: monthly.slice(1), keptOn: null }, '2026-06-15')).toBe(false);
  });
  it('al decir que sí, no se vuelve a preguntar en medio año', () => {
    expect(askUse({ charges: monthly, keptOn: '2026-06-15' }, '2026-06-15')).toBe(false);
    expect(askUse({ charges: monthly, keptOn: '2026-01-01' }, '2026-06-15')).toBe(false);
    expect(askUse({ charges: monthly, keptOn: '2025-12-15' }, '2026-06-15')).toBe(true);
  });
  it('una que se paga al año, con dos veces basta', () => {
    expect(askUse({ charges: charges(['2025-05-10', 9_000], ['2026-05-12', 9_000]), keptOn: null }, '2026-06-15')).toBe(true);
  });
});

describe('cambio de precio', () => {
  it('de cuánto a cuánto y desde cuándo', () => {
    expect(priceChange(charges(['2026-01-10', 69_500], ['2026-02-10', 69_500], ['2026-03-10', 79_500], ['2026-04-10', 79_500]))).toEqual({ fromMinor: 69_500, toMinor: 79_500, since: '2026-03-10' });
  });
  it('basta el último cobro para decirlo, y se cuenta el último cambio', () => {
    expect(priceChange(charges(['2026-01-10', 500], ['2026-02-10', 600], ['2026-03-10', 700]))).toEqual({ fromMinor: 600, toMinor: 700, since: '2026-03-10' });
  });
  it('bajar también es un cambio', () => {
    expect(priceChange(charges(['2026-01-10', 700], ['2026-02-10', 500]))).toEqual({ fromMinor: 700, toMinor: 500, since: '2026-02-10' });
  });
  it('un cobro suelto distinto que luego vuelve no es un precio nuevo', () => {
    expect(priceChange(charges(['2026-01-10', 500], ['2026-02-10', 900], ['2026-03-10', 500]))).toBeNull();
  });
  it('en dólares, el vaivén de la tasa no es una subida; un salto sí', () => {
    const drift = charges(['2026-01-10', 60_100], ['2026-02-10', 60_900], ['2026-03-10', 61_700], ['2026-04-10', 60_400]);
    expect(priceChange(drift, { foreign: true })).toBeNull();
    expect(priceChange(drift)).not.toBeNull();
    expect(priceChange(charges(['2026-01-10', 60_100], ['2026-02-10', 60_900], ['2026-03-10', 72_300]), { foreign: true })).toEqual({ fromMinor: 60_900, toMinor: 72_300, since: '2026-03-10' });
  });
  it('con uno o ninguno no hay nada que comparar', () => {
    expect(priceChange([])).toBeNull();
    expect(priceChange(charges(['2026-01-10', 500]))).toBeNull();
  });
});

describe('prueba gratis', () => {
  it.each([
    ['2026-06-20', { state: 'active', daysLeft: 5 }], ['2026-06-15', { state: 'active', daysLeft: 0 }], ['2026-06-14', { state: 'over', daysLeft: 0 }],
  ] as const)('acaba el %s', (ends, expected) => expect(trialState(ends, '2026-06-15')).toEqual(expected));
  it('sin fecha, nada', () => expect(trialState(null, '2026-06-15')).toBeNull());
});

describe('cobrada después de cancelar', () => {
  it('cuenta lo de después, con dos días para lo que ya iba en camino', () => {
    const after = chargesAfterCancel(charges(['2026-05-10', 500], ['2026-05-22', 500], ['2026-06-10', 500]), '2026-05-20');
    expect(after).toEqual(charges(['2026-06-10', 500]));
    expect(chargesAfterCancel(charges(['2026-05-10', 500]), '2026-05-10')).toEqual([]);
  });
});

describe('dos de lo mismo', () => {
  it('dice cuáles comparten para qué, las de más peso primero', () => {
    const list = [
      { id: 'a', kind: 'music' as const, yearlyMinor: 100 }, { id: 'b', kind: 'video' as const, yearlyMinor: 900 }, { id: 'c', kind: 'music' as const, yearlyMinor: 300 }, { id: 'd', kind: null, yearlyMinor: 1 }, { id: 'e', kind: null, yearlyMinor: 1 },
    ];
    expect(duplicateKinds(list)).toEqual([{ kind: 'music', ids: ['c', 'a'] }]);
  });
  it('dos programas de oficina o dos dominios no son un duplicado', () => {
    expect(duplicateKinds([{ id: 'a', kind: 'office', yearlyMinor: 1 }, { id: 'b', kind: 'office', yearlyMinor: 1 }, { id: 'c', kind: 'web', yearlyMinor: 1 }, { id: 'd', kind: 'web', yearlyMinor: 1 }])).toEqual([]);
  });
});
