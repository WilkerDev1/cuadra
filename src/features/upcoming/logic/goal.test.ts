import { describe, expect, it } from 'vitest';
import { progressOf, putHint } from './goal';

describe('progressOf', () => {
  it('va de cero a uno, y sin meta no hay barra', () => {
    expect(progressOf({ savedMinor: 25_000, targetMinor: 100_000 })).toBe(0.25);
    expect(progressOf({ savedMinor: 130_000, targetMinor: 100_000 })).toBe(1);
    expect(progressOf({ savedMinor: 5_000, targetMinor: null })).toBeNull();
  });
});

describe('putHint', () => {
  it('propone lo que falta este mes, sin pasar de la meta ni de lo que hay', () => {
    expect(putHint({ dueThisMonthMinor: 5_000, remainingMinor: 20_000 }, 100_000)).toBe(5_000);
    expect(putHint({ dueThisMonthMinor: 5_000, remainingMinor: 3_000 }, 100_000)).toBe(3_000);
    expect(putHint({ dueThisMonthMinor: 5_000, remainingMinor: 20_000 }, 1_200)).toBe(1_200);
  });
  it('sin fecha no hay cuota que proponer', () => {
    expect(putHint({ dueThisMonthMinor: null, remainingMinor: 20_000 }, 100_000)).toBe(0);
  });
});
