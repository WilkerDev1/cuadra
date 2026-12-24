import { describe, expect, it } from 'vitest';
import { pairGap } from './pair';

const of = (...amounts: number[]) => amounts.map((amountMinor) => ({ amountMinor }));

describe('emparejar a mano', () => {
  it('dice lo que falta para sumar igual, con su signo', () => {
    expect(pairGap(of(-10_000), of(-4_000))).toEqual({ differenceMinor: -6_000, problem: 'pair' });
    expect(pairGap(of(10_000), of(4_000, 7_000))).toEqual({ differenceMinor: -1_000, problem: 'pair' });
    expect(pairGap(of(10_000), of(4_000, 6_000))).toEqual({ differenceMinor: 0, problem: null });
    expect(pairGap(of(4_000, 6_000), of(10_000))).toEqual({ differenceMinor: 0, problem: null });
  });
  it('sin nada elegido no hay pareja, aunque la línea sea de cero', () => {
    expect(pairGap(of(10_000), [])).toEqual({ differenceMinor: 10_000, problem: 'empty' });
    expect(pairGap(of(0), [])).toEqual({ differenceMinor: 0, problem: 'empty' });
    expect(pairGap([], of(5))).toEqual({ differenceMinor: -5, problem: 'empty' });
  });
  it('varias líneas con varios movimientos no se unen, aunque sumen', () => {
    expect(pairGap(of(1, 2), of(2, 1))).toEqual({ differenceMinor: 0, problem: 'many_to_many' });
  });
});
