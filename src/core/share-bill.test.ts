// Partir una cuenta: mi parte es gasto; la de los demás, lo que me deben.
import { describe, expect, it } from 'vitest';
import { evenShares, sharesOf } from './share-bill';

describe('a partes iguales', () => {
  it('suma siempre el total; los centavos que sobran los pongo yo primero', () => {
    expect(evenShares(100_000, 1)).toEqual({ mineMinor: 50_000, others: [50_000] });
    expect(evenShares(100_000, 2)).toEqual({ mineMinor: 33_334, others: [33_333, 33_333] });
    expect(evenShares(101, 1)).toEqual({ mineMinor: 51, others: [50] });
    for (let total = 1; total < 200; total += 7) for (let n = 1; n < 9; n++) {
      const s = evenShares(total, n);
      expect(s.mineMinor + s.others.reduce((a, b) => a + b, 0)).toBe(total);
      expect(s.mineMinor).toBeGreaterThanOrEqual(Math.max(...s.others));
    }
  });
});

describe('con montos escritos', () => {
  it('lo mío es lo que queda; puede ser cero (todo era de otro)', () => {
    expect(sharesOf(100_000, [30_000, 20_000])).toEqual({ mineMinor: 50_000, others: [30_000, 20_000] });
    expect(sharesOf(100_000, [100_000])).toEqual({ mineMinor: 0, others: [100_000] });
  });
  it('no se reparte más de lo que costó, ni partes vacías, ni entre nadie', () => {
    expect(sharesOf(100, [60, 50])).toBeNull();
    expect(sharesOf(100, [0])).toBeNull();
    expect(sharesOf(100, [])).toBeNull();
    expect(sharesOf(100, [10.5])).toBeNull();
  });
});
