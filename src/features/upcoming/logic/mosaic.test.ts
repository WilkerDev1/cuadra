import { describe, expect, it } from 'vitest';
import { drawnWeight, gather, mosaic, readable, splitMonth } from './mosaic';

const self = (n: number) => n;
const area = (t: { w: number; h: number }) => t.w * t.h;

describe('el mosaico', () => {
  it('cada pieza ocupa lo que pesa y entre todas llenan la caja', () => {
    const tiles = mosaic([28, 12.5, 4.2, 3.6, 2.85, 1.5], self, 2.6);
    const total = 28 + 12.5 + 4.2 + 3.6 + 2.85 + 1.5;
    for (const t of tiles) expect(area(t)).toBeCloseTo(t.item / total, 6);
    expect(tiles.reduce((n, t) => n + area(t), 0)).toBeCloseTo(1, 6);
    for (const t of tiles) {
      expect(t.x + t.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(t.y + t.h).toBeLessThanOrEqual(1 + 1e-9);
    }
  });
  it('a la más pequeña se le deja sitio para su icono, y las demás apenas lo notan', () => {
    const list = [49_000, 45_000, 35_000, 9_800, 2_300, 850];
    const tiles = mosaic(list, drawnWeight(list, self), 1.35);
    expect(area(tiles.at(-1)!)).toBeGreaterThan(0.019);
    expect(area(tiles[0]!)).toBeGreaterThan((49_000 / 141_950) * 0.97);
    expect(tiles.reduce((n, t) => n + area(t), 0)).toBeCloseTo(1, 6);
  });
  it('ninguna pisa a otra', () => {
    const tiles = mosaic([9, 8, 7, 3, 3, 2, 1], self, 1.4);
    for (const [i, a] of tiles.entries())
      for (const b of tiles.slice(i + 1)) {
        const over = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const down = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        expect(over < 1e-9 || down < 1e-9).toBe(true);
      }
  });
  it('salen cuadradas, no en tiras', () => {
    // El ejemplo del artículo: una caja de 6 por 4.
    const shapes = mosaic([6, 6, 4, 3, 2, 2, 1], self, 1.5).map((t) => (t.w * 1.5) / t.h).map((r) => Math.max(r, 1 / r));
    expect(Math.max(...shapes)).toBeLessThan(3);
  });
  it('cabe en una parte de la caja, y sin peso no hay nada', () => {
    const [only] = mosaic([10], self, 2, { x: 0.25, y: 0, w: 0.5, h: 1 });
    expect(only).toMatchObject({ x: 0.25, y: 0, h: 1 });
    expect(only!.w).toBeCloseTo(0.5, 9);
    expect(mosaic([0, 0], self, 2)).toEqual([]);
    expect(mosaic([], self, 2)).toEqual([]);
  });
});

describe('lo que se dibuja', () => {
  it('lo que pesa poco va junto', () => {
    expect(gather([1_000, 500, 5, 4, 3], self)).toEqual({ shown: [1_000, 500], rest: [5, 4, 3] });
  });
  it('una sola suelta no se agrupa, y no pasan de una docena', () => {
    expect(gather([1_000, 500, 5], self).rest).toEqual([]);
    const { shown, rest } = gather(Array.from({ length: 200 }, (_, i) => 1_000 + i), self);
    expect(shown).toHaveLength(12);
    expect(rest).toHaveLength(188);
  });
});

describe('lo comprometido', () => {
  it('de lo que entra, qué parte ya tiene dueño', () => {
    expect(splitMonth(60, 120)).toEqual({ share: 0.5, more: false });
    expect(splitMonth(130, 120)).toEqual({ share: 1, more: false });
    expect(splitMonth(30, 0)).toEqual({ share: 1, more: false });
  });
  it('con cientos iguales no se entiende; con una docena y su cola, sí', () => {
    expect(readable(Array.from({ length: 200 }, () => 5), (n) => n)).toBe(false);
    expect(readable([90, 40, 30, ...Array.from({ length: 30 }, () => 1)], (n) => n)).toBe(true);
    expect(readable([90], (n) => n)).toBe(false);
  });
  it('si sale muy poco, se ve igual, y se sabe que lo libre sigue', () => {
    expect(splitMonth(6, 120)).toEqual({ share: 0.55, more: true });
    expect(splitMonth(36, 120)).toEqual({ share: 0.3, more: false });
    // En el teléfono, lo libre es una franja que se sabe que sigue.
    expect(splitMonth(60, 120, 'narrow')).toEqual({ share: 0.7, more: true });
    expect(splitMonth(96, 120, 'narrow')).toEqual({ share: 0.8, more: false });
  });
});
