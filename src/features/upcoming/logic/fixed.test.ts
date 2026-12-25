import { describe, expect, it } from 'vitest';
import type { ScheduleView } from '../../../core';
import { cuttable, groupFixed, saysWhen } from './fixed';

const one = (description: string, over: Partial<ScheduleView> = {}): ScheduleView => ({ description, kind: 'expense', status: 'active', overdueCount: 0, monthlyMinor: 100, debtId: null, id: description, next: { date: '2026-07-01', dueDate: '2026-07-01' }, ...over }) as ScheduleView;

describe('la lista de Fijos', () => {
  it('primero lo que sale; lo parado, al final aunque también saliera', () => {
    const groups = groupFixed([one('Sueldo', { kind: 'income' }), one('Gimnasio', { status: 'paused' }), one('Luz'), one('Cable', { status: 'ended', next: null }), one('Ahorro', { kind: 'transfer' }), one('Préstamo', { status: 'finished', next: null })]);
    expect(groups.map((g) => [g.id, g.items.map((s) => s.description)])).toEqual([
      ['expense', ['Luz']], ['income', ['Sueldo']], ['transfer', ['Ahorro']], ['paused', ['Gimnasio']], ['ended', ['Cable', 'Préstamo']],
    ]);
  });
  it('dentro, lo que más pesa al mes; lo de una vez, detrás y por su fecha', () => {
    const [g] = groupFixed([one('Marbete', { monthlyMinor: 0, next: { date: '2026-07-30', dueDate: '2026-07-30' } }), one('Agua'), one('Renta', { monthlyMinor: 900 }), one('Pasaje', { monthlyMinor: 0 }), one('Colegio', { monthlyMinor: 500, overdueCount: 2 })]);
    expect(g!.items.map((s) => s.description)).toEqual(['Renta', 'Colegio', 'Agua', 'Pasaje', 'Marbete']);
  });
});

describe('¿qué cortarías?', () => {
  const list = [one('Renta', { monthlyMinor: 900 }), one('Series', { monthlyMinor: 50 }), one('Música', { monthlyMinor: 70 }), one('Préstamo', { monthlyMinor: 800, debtId: 'd' }), one('Sueldo', { kind: 'income', monthlyMinor: 9_000 }), one('Revista', { monthlyMinor: 30, status: 'paused' }), one('Viaje', { monthlyMinor: 0 })];
  it('primero las suscripciones; nunca una deuda, ni lo que entra, ni lo parado', () => {
    expect(cuttable(list, new Set(['Series', 'Música', 'Revista'])).map((s) => s.description)).toEqual(['Música', 'Series']);
  });
  it('de lo demás, solo lo que se puede dejar: la casa, la luz y la escuela no se ofrecen', () => {
    const rest = [one('Alquiler del local', { monthlyMinor: 900 }), one('Guardería', { monthlyMinor: 300 }), one('Luz', { monthlyMinor: 200 }), one('Gimnasio', { monthlyMinor: 90 }), one('Internet y teléfono', { monthlyMinor: 95 })];
    expect(cuttable(rest, new Set()).map((s) => s.description)).toEqual(['Internet y teléfono', 'Gimnasio']);
    // Si es una suscripción, se ofrece se llame como se llame.
    expect(cuttable([one('Gas a domicilio')], new Set(['Gas a domicilio']))).toHaveLength(1);
  });
  it('unas pocas', () => {
    expect(cuttable(Array.from({ length: 200 }, (_, i) => one(`F${i}`)), new Set())).toHaveLength(8);
  });
});

describe('cuándo hace falta la fecha', () => {
  it('«Cada día 5» ya la dice; cada dos meses, no; y la que empieza más tarde, tampoco', () => {
    expect(saysWhen({ freq: 'month', every: 1 }, '2026-07-05', '2026-06-20')).toBe(true);
    expect(saysWhen({ freq: 'month', every: 2 }, '2026-07-05', '2026-06-20')).toBe(false);
    expect(saysWhen({ freq: 'month', every: 1 }, '2026-10-05', '2026-06-20')).toBe(false);
    expect(saysWhen({ freq: 'year', every: 1 }, '2027-06-19', '2026-06-20')).toBe(true);
  });
});
