import { describe, expect, it } from 'vitest';
import { matchSchedules, scheduleMismatch, type MatchableMovement, type PendingDate } from './schedule-match';

const light: PendingDate = {
  scheduleId: 'luz', dueDate: '2026-06-05', date: '2026-06-05', description: 'Electricidad EDEESTE', kind: 'expense', accountId: 'banco', toAccountId: null, amountMinor: 100_000, amountIsEstimate: true,
};
const rent: PendingDate = { ...light, scheduleId: 'alquiler', description: 'Alquiler del local', amountIsEstimate: false };
const paid: MatchableMovement = { kind: 'expense', accountId: 'banco', toAccountId: null, amountMinor: 100_000, date: '2026-06-05', description: 'Pago' };

describe('scheduleMismatch', () => {
  it('misma cuenta y tipo, a 5 días o menos y el mismo monto', () => {
    expect(scheduleMismatch(paid, rent)).toBeNull();
    expect(scheduleMismatch({ ...paid, kind: 'income' }, rent)).toBe('kind');
    expect(scheduleMismatch({ ...paid, accountId: 'caja' }, rent)).toBe('account');
    expect(scheduleMismatch({ ...paid, accountId: null }, rent)).toBeNull(); // aún sin elegir
    expect(scheduleMismatch({ ...paid, date: '2026-05-31' }, rent)).toBeNull();
    expect(scheduleMismatch({ ...paid, date: '2026-06-10' }, rent)).toBeNull();
    expect(scheduleMismatch({ ...paid, date: '2026-05-30' }, rent)).toBe('date');
    expect(scheduleMismatch({ ...paid, date: '2026-06-11' }, rent)).toBe('date');
    expect(scheduleMismatch({ ...paid, amountMinor: 100_001 }, rent)).toBe('amount');
  });

  it('si el monto es estimado, a menos de un 35 %', () => {
    expect(scheduleMismatch({ ...paid, amountMinor: 134_999 }, light)).toBeNull();
    expect(scheduleMismatch({ ...paid, amountMinor: 65_001 }, light)).toBeNull();
    expect(scheduleMismatch({ ...paid, amountMinor: 135_000 }, light)).toBe('amount');
    expect(scheduleMismatch({ ...paid, amountMinor: 65_000 }, light)).toBe('amount');
  });

  it('en una transferencia cuentan las dos cuentas', () => {
    const save: PendingDate = { ...rent, kind: 'transfer', toAccountId: 'ahorro' };
    expect(scheduleMismatch({ ...paid, kind: 'transfer', toAccountId: 'ahorro' }, save)).toBeNull();
    expect(scheduleMismatch({ ...paid, kind: 'transfer', toAccountId: 'caja' }, save)).toBe('account');
  });
});

describe('matchSchedules', () => {
  const ids = (m: MatchableMovement, pending: PendingDate[]) => matchSchedules(m, pending).map((x) => x.item.scheduleId);

  it('manda el nombre, luego el monto exacto y luego lo cerca que cae', () => {
    expect(ids({ ...paid, description: 'Edeeste junio' }, [rent, light])).toEqual(['luz', 'alquiler']);
    expect(ids(paid, [light, rent].map((p) => (p === light ? { ...p, amountMinor: 101_000 } : p)))).toEqual(['alquiler', 'luz']);
    expect(ids(paid, [{ ...rent, scheduleId: 'lejos', date: '2026-06-01' }, rent])).toEqual(['alquiler', 'lejos']);
  });

  it('dice por qué se parece, y solo está claro cuando nada más encaja igual de bien', () => {
    const [first] = matchSchedules({ ...paid, description: 'edeeste' }, [light, rent]);
    expect(first).toMatchObject({ sameAmount: true, sameName: true, days: 0, clear: true });
    // Dos fijos del mismo monto y el mismo día, sin nombre que los distinga: que decida la persona.
    expect(matchSchedules(paid, [light, rent]).map((x) => x.clear)).toEqual([false, false]);
    expect(matchSchedules(paid, [rent]).map((x) => x.clear)).toEqual([true]);
    // Un monto parecido, sin nombre, no basta para asegurar nada.
    expect(matchSchedules({ ...paid, amountMinor: 110_000 }, [light]).map((x) => x.clear)).toEqual([false]);
    expect(matchSchedules({ ...paid, accountId: 'caja' }, [light, rent])).toEqual([]);
  });
});
