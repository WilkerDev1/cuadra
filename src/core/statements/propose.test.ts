import { describe, expect, it } from 'vitest';
import { createRng } from '../demo/prng';
import { balanceOf, type BalanceInput, type LineState } from './balance';
import type { MatchLine } from './match';
import { habitKey, proposeForLines, readable, type DebtCandidate, type HabitCandidate, type PendingCandidate } from './propose';

let n = 0;
const line = (date: string, amountMinor: number, description: string): MatchLine => ({ id: `l${(n += 1)}`, ord: n, date, amountMinor, description, reference: '' });
const pending = (scheduleId: string, date: string, amountMinor: number, description: string, estimate = false): PendingCandidate => ({ scheduleId, dueDate: date, date, description, amountMinor, estimate });
const debt = (debtId: string, sign: 1 | -1, balanceMinor: number, ...names: string[]): DebtCandidate => ({ debtId, names, sign, balanceMinor, dueDate: null });
const habit = (text: string, more: Partial<HabitCandidate> = {}): HabitCandidate => ({ text, from: 'bank', sign: -1, description: text, values: {}, otherAccountId: null, ...more });
const propose = (lines: MatchLine[], c: { pending?: PendingCandidate[]; debts?: DebtCandidate[]; habits?: HabitCandidate[] }) => {
  const r = proposeForLines(lines, { pending: c.pending ?? [], debts: c.debts ?? [], habits: c.habits ?? [] });
  return lines.map((l) => r.get(l.id)!);
};

describe('qué proponer para una línea sin pareja', () => {
  it('un fijo pendiente va antes que una deuda y que la costumbre', () => {
    const [p] = propose([line('2026-06-05', -12_500_00, 'PAGO ALQUILER PEDRO EJEMPLO')], {
      pending: [pending('alquiler', '2026-06-01', -12_500_00, 'Alquiler del local')],
      debts: [debt('d', -1, 50_000_00, 'Pedro Ejemplo')],
      habits: [habit('PAGO ALQUILER PEDRO EJEMPLO')],
    });
    expect(p).toMatchObject({ as: 'schedule', scheduleId: 'alquiler', sameAmount: true });
  });
  it('un fijo estimado vale con un monto parecido; uno exacto, no', () => {
    const l = () => [line('2026-06-05', -3_240_50, 'EDEESTE PAGO LUZ')];
    expect(propose(l(), { pending: [pending('luz', '2026-06-04', -3_000_00, 'Luz', true)] })[0]).toMatchObject({ as: 'schedule', expectedMinor: 3_000_00, sameAmount: false });
    expect(propose(l(), { pending: [pending('luz', '2026-06-04', -3_000_00, 'Luz')] })[0]).toMatchObject({ as: 'movement' });
    expect(propose(l(), { pending: [pending('luz', '2026-06-04', 3_240_50, 'Luz')] })[0]).toMatchObject({ as: 'movement' });
    expect(propose(l(), { pending: [pending('luz', '2026-05-04', -3_240_50, 'Luz')] })[0]).toMatchObject({ as: 'movement' });
  });
  it('una fecha de un fijo se propone una sola vez', () => {
    const r = propose([line('2026-06-08', -500_00, 'X'), line('2026-06-05', -500_00, 'INTERNET')], { pending: [pending('net', '2026-06-05', -500_00, 'Internet')] });
    expect(r.map((p) => p.as)).toEqual(['movement', 'schedule']);
  });
  it('una deuda necesita su nombre, el sentido y que el monto quepa en lo que falta', () => {
    const debts = [debt('juana', 1, 5_000_00, 'Préstamo', 'Juana Ejemplo')];
    expect(propose([line('2026-06-05', 2_000_00, 'TRANSFERENCIA DE JUANA EJEMPLO')], { debts })[0]).toMatchObject({ as: 'debt', debtId: 'juana' });
    expect(propose([line('2026-06-05', 5_000_00, 'DEPOSITO')], { debts })[0]).toMatchObject({ as: 'movement' });
    expect(propose([line('2026-06-05', -2_000_00, 'TRANSFERENCIA A JUANA EJEMPLO')], { debts })[0]).toMatchObject({ as: 'movement' });
    expect(propose([line('2026-06-05', 6_000_00, 'TRANSFERENCIA DE JUANA EJEMPLO')], { debts })[0]).toMatchObject({ as: 'movement' });
    // El segundo abono ya no cabe.
    expect(propose([line('2026-06-05', 3_000_00, 'JUANA EJEMPLO'), line('2026-06-06', 3_000_00, 'JUANA EJEMPLO')], { debts }).map((p) => p.as)).toEqual(['debt', 'movement']);
  });
  it('si dos deudas encajan igual, no se propone ninguna', () => {
    expect(propose([line('2026-06-05', 100_00, 'DE JUANA EJEMPLO')], { debts: [debt('a', 1, 500_00, 'Juana Ejemplo'), debt('b', 1, 900_00, 'Juana Ejemplo')] })[0]).toMatchObject({ as: 'movement' });
  });
  it('la costumbre: misma descripción con otras cifras, o las palabras del libro dentro de la del banco', () => {
    const values = { cat: { type: 'list' as const, optionId: 'comida' } };
    const r = propose([line('2026-06-05', -10_00, 'COMPRA TARJETA EL SOL 8871'), line('2026-06-05', -10_00, 'COMPRA SUPERMERCADO LUNA CHURCHILL'), line('2026-06-05', 10_00, 'COMPRA TARJETA EL SOL 1111')], {
      habits: [habit('COMPRA TARJETA EL SOL 4532', { description: 'Compra del mes', values }), habit('Supermercado Luna', { from: 'book', values })],
    });
    expect(r).toEqual([
      { as: 'movement', description: 'Compra del mes', values, from: 'habit' },
      { as: 'movement', description: 'Supermercado Luna', values, from: 'habit' },
      { as: 'movement', description: 'Compra tarjeta el sol 1111', values: {}, from: 'bank' },
    ]);
  });
  it('si la última vez fue una transferencia, se propone igual', () => {
    expect(propose([line('2026-06-05', -10_00, 'TRANSF AHORRO 99')], { habits: [habit('TRANSF AHORRO 12', { description: 'Ahorro', otherAccountId: 'ahorros' })] })[0]).toEqual({ as: 'transfer', otherAccountId: 'ahorros', description: 'Ahorro' });
  });
  it('textos', () => {
    expect(habitKey('Compra  Tarjeta #4532 EL-SOL')).toBe('compra tarjeta el sol');
    expect(readable('PAGO DE LUZ')).toBe('Pago de luz');
    expect(readable('Pago de Luz')).toBe('Pago de Luz');
  });
});

describe('la diferencia y lo que la explica', () => {
  const total = (input: BalanceInput) => {
    const b = balanceOf(input);
    expect(b.differenceMinor).toBe(b.closingMinor - b.reconciledMinor);
    expect(b.parts.reduce((t, p) => t + p.amountMinor, 0)).toBe(b.differenceMinor);
    return b;
  };
  it('las partes suman siempre la diferencia', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const rng = createRng(seed);
      const amount = () => rng.int(-500, 500) * 37;
      const states: LineState[] = ['pending', 'matched', 'differs', 'ignored'];
      const lines = Array.from({ length: rng.int(0, 8) }, (_, i) => {
        const state = states[rng.int(0, 3)]!;
        const amountMinor = amount();
        return { id: `l${i}`, amountMinor, state, matchedMinor: state === 'matched' ? amountMinor : state === 'differs' ? amount() : 0 };
      });
      total({
        openingMinor: rng.int(0, 1) === 0 ? null : amount(),
        closingMinor: amount(),
        beforeMinor: amount(),
        marked: Array.from({ length: rng.int(0, 3) }, (_, i) => ({ id: `m${i}`, amountMinor: amount() })),
        lines,
        free: [],
      });
    }
  });
  it('dice qué falta y qué movimiento lo arregla', () => {
    const b = total({
      openingMinor: 1_000,
      closingMinor: 1_500,
      beforeMinor: 1_000,
      marked: [],
      lines: [{ id: 'a', amountMinor: 700, state: 'matched', matchedMinor: 700 }, { id: 'b', amountMinor: -200, state: 'pending', matchedMinor: 0 }],
      free: [{ id: 'x', amountMinor: -200 }],
    });
    expect(b).toMatchObject({ differenceMinor: -200, parts: [{ code: 'lines_pending', amountMinor: -200, count: 1 }], hints: [{ code: 'mark', transactionId: 'x' }] });
  });
  it('a mano: uno marcado al revés', () => {
    const b = total({ openingMinor: null, closingMinor: 300, beforeMinor: 0, marked: [{ id: 'a', amountMinor: 500 }, { id: 'b', amountMinor: 100 }], lines: [], free: [] });
    expect(b.hints).toEqual([]);
    expect(total({ openingMinor: null, closingMinor: 400, beforeMinor: 0, marked: [{ id: 'a', amountMinor: 500 }, { id: 'b', amountMinor: 100 }], lines: [], free: [] }).hints).toEqual([{ code: 'opposite', transactionId: 'b' }]);
  });
});
