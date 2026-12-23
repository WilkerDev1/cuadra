import { describe, expect, it } from 'vitest';
import { MAX_MINOR } from './money';
import { prng } from './services/ledger.fixture';
import { codeOf } from './services/movements.testkit';
import { assertParts, shareOut, splitBalance } from './split';

describe('shareOut', () => {
  it('reparte en proporción y el resto va a quien más perdió al redondear', () => {
    expect(shareOut(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(shareOut(10, [3, 1])).toEqual([8, 2]);
    expect(shareOut(1_800, [7_000, 4_800])).toEqual([1_068, 732]);
    expect(shareOut(0, [5, 5])).toEqual([0, 0]);
    expect(shareOut(7, [0, 0])).toEqual([4, 3]);
    expect(shareOut(9, [])).toEqual([]);
  });

  it('nunca pierde ni inventa un centavo, también con montos enormes', () => {
    const rnd = prng(41);
    for (let i = 0; i < 500; i++) {
      const total = Math.floor(rnd() * (i % 5 === 0 ? MAX_MINOR : 100_000));
      const weights = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => Math.floor(rnd() * (i % 7 === 0 ? MAX_MINOR : 5_000)));
      const parts = shareOut(total, weights);
      expect(parts.reduce((s, x) => s + BigInt(x), 0n)).toBe(BigInt(total));
      expect(parts.every((x) => Number.isSafeInteger(x) && x >= 0)).toBe(true);
    }
  });
});

describe('splitBalance y assertParts', () => {
  it('dice lo que falta mientras se escribe', () => {
    expect(splitBalance(1_000, [600, null])).toEqual({ totalMinor: 1_000, assignedMinor: 600, differenceMinor: 400, ready: false });
    expect(splitBalance(1_000, [600, 500])).toMatchObject({ differenceMinor: -100, ready: false });
    expect(splitBalance(1_000, [600, 400]).ready).toBe(true);
    expect(splitBalance(1_000, [1_000]).ready).toBe(false);
    expect(splitBalance(1_000, [1_000, 0]).ready).toBe(false);
  });

  it('rechaza con el motivo', async () => {
    const why = (total: number, parts: number[]) => codeOf(Promise.resolve().then(() => assertParts(total, parts)));
    expect(() => assertParts(100, [60, 40])).not.toThrow();
    expect(await why(100, [60, 39])).toBe('split_mismatch');
    expect(await why(100, [100])).toBe('split_mismatch');
    expect(await why(100, [100, 0])).toBe('split_mismatch');
    expect(await why(100, [150, -50])).toBe('invalid_amount');
    expect(await why(100, [99.5, 0.5])).toBe('invalid_amount');
    expect(await why(MAX_MINOR, [MAX_MINOR, MAX_MINOR])).toBe('split_mismatch');
  });
});
