import { describe, expect, it } from 'vitest';
import { createRng } from '../demo/prng';
import { balanceOf, type BalanceInput, type LineState } from './balance';
import type { MatchLine } from './match';
import { conceptKey } from '../autofill';
import { proposeForLines, readable, type DebtCandidate, type MovementFill, type PendingCandidate, type TransferCandidate } from './propose';

let n = 0;
const line = (date: string, amountMinor: number, description: string): MatchLine => ({ id: `l${(n += 1)}`, ord: n, date, amountMinor, description, reference: '' });
const pending = (scheduleId: string, date: string, amountMinor: number, description: string, estimate = false): PendingCandidate => ({ scheduleId, dueDate: date, date, description, amountMinor, estimate });
const debt = (debtId: string, sign: 1 | -1, balanceMinor: number, ...names: string[]): DebtCandidate => ({ debtId, names, sign, balanceMinor, dueDate: null });
const transfer = (text: string, more: Partial<TransferCandidate> = {}): TransferCandidate => ({ text, sign: -1, description: 'Ahorro', otherAccountId: 'ahorros', last: '2026-05-01', ...more });
const NOTHING: MovementFill = { concept: null, values: {}, taxIds: [], why: null, last: null };
const propose = (lines: MatchLine[], c: { pending?: PendingCandidate[]; debts?: DebtCandidate[]; transfers?: TransferCandidate[]; fill?: Partial<MovementFill> }) => {
  const r = proposeForLines(lines, { pending: c.pending ?? [], debts: c.debts ?? [], transfers: c.transfers ?? [] }, () => ({ ...NOTHING, ...c.fill }));
  return lines.map((l) => r.get(l.id)!);
};

describe('qué proponer para una línea sin pareja', () => {
  it('un fijo pendiente va antes que una deuda y que la costumbre', () => {
    const [p] = propose([line('2026-06-05', -12_500_00, 'PAGO ALQUILER PEDRO EJEMPLO')], {
      pending: [pending('alquiler', '2026-06-01', -12_500_00, 'Alquiler del local')],
      debts: [debt('d', -1, 50_000_00, 'Pedro Ejemplo')],
      transfers: [transfer('PAGO ALQUILER PEDRO EJEMPLO')],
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
  it('un movimiento lleva lo que diga el motor; sin nada, el texto del banco', () => {
    const values = { cat: { type: 'list' as const, optionId: 'comida' } };
    const l = () => [line('2026-06-05', -10_00, 'COMPRA TARJETA EL SOL 8871')];
    expect(propose(l(), { fill: { concept: 'Compra del mes', values, taxIds: ['itbis'], why: 'last_time' } })[0]).toEqual({ as: 'movement', description: 'Compra del mes', values, taxIds: ['itbis'], from: 'habit', why: 'last_time' });
    expect(propose(l(), {})[0]).toEqual({ as: 'movement', description: 'Compra tarjeta el sol 8871', values: {}, taxIds: [], from: 'bank', why: null });
  });
  it('si la última vez fue una transferencia, se propone igual', () => {
    const l = () => [line('2026-06-05', -10_00, 'TRANSF AHORRO 99')];
    const again = { as: 'transfer', otherAccountId: 'ahorros', description: 'Ahorro' };
    expect(propose(l(), { transfers: [transfer('TRANSF AHORRO 12')] })[0]).toEqual(again);
    expect(propose(l(), { transfers: [transfer('Ahorro')] })[0]).toEqual(again);
    expect(propose(l(), { transfers: [transfer('TRANSF AHORRO 12', { sign: 1 })] })[0]!.as).toBe('movement');
    // Manda lo más reciente.
    expect(propose(l(), { transfers: [transfer('TRANSF AHORRO 12')], fill: { last: '2026-04-01' } })[0]).toEqual(again);
    expect(propose(l(), { transfers: [transfer('TRANSF AHORRO 12')], fill: { last: '2026-05-02' } })[0]!.as).toBe('movement');
    expect(propose(l(), { transfers: [transfer('Ahorro')], fill: { last: '2026-04-01' } })[0]!.as).toBe('movement');
  });
  it('textos', () => {
    expect(conceptKey('Compra  Tarjeta #4532 EL-SOL')).toBe('compra tarjeta el sol');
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
