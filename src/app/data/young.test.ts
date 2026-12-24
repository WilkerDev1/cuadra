import { describe, expect, it } from 'vitest';
import type { TransactionRow } from '../../core';
import { firstRows, isYoung } from './young';

const row = (kind: TransactionRow['kind'], direction: 'in' | 'out' = 'out') => ({ id: Math.random().toString(36), kind, direction }) as TransactionRow;
const times = (n: number, make: () => TransactionRow) => Array.from({ length: n }, make);

describe('un libro que empieza', () => {
  it('lo es hasta el tercer movimiento', () => {
    expect(isYoung([row('expense')], 9)).toBe(true);
    expect(isYoung(times(3, () => row('income', 'in')), 9)).toBe(true);
    expect(isYoung(times(4, () => row('expense')), 9)).toBe(false);
  });

  it('poner lo que hay en cinco cuentas no lo hace mayor', () => {
    expect(isYoung([...times(5, () => row('opening', 'in')), row('expense')], 9)).toBe(true);
    expect(firstRows([row('opening', 'in'), row('expense')])).toHaveLength(1);
  });

  it('una transferencia es un movimiento, no dos', () => {
    const moved = times(3, () => row('transfer')).flatMap((out) => [out, row('transfer', 'in')]);
    expect(firstRows(moved)).toHaveLength(3);
    expect(isYoung(moved, 9)).toBe(true);
  });

  it('si la lista viene llena, hay más de lo que se ve', () => {
    expect(isYoung(times(9, () => row('opening', 'in')), 9)).toBe(false);
  });
});
