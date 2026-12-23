import { describe, expect, it } from 'vitest';
import { linesOf, linesOfDraft, problemOf, restOf, toParts, type PartLine } from './split';

const line = (key: string, minor: number | null, optionId: string | null = null): PartLine => ({ key, minor, optionId });
const category = { id: 'cat' };

describe('repartir una compra', () => {
  it('la primera se queda con lo que falta y baja sola', () => {
    const lines = [line('a', 999, 'comida'), line('b', 120_000, 'limpieza'), line('c', 55_050)];
    expect(restOf(325_000, lines)).toBe(149_950);
    expect(problemOf(325_000, lines)).toBeNull();
    expect(toParts(325_000, lines, category).map((p) => p.amountMinor)).toEqual([149_950, 120_000, 55_050]);
    expect(toParts(325_000, lines, category).reduce((s, p) => s + p.amountMinor, 0)).toBe(325_000);
  });
  it('dice lo que falta para poder guardar', () => {
    expect(problemOf(1_000, [line('a', null)])).toBe('few');
    expect(problemOf(1_000, [line('a', null), line('b', null)])).toBe('empty');
    expect(problemOf(1_000, [line('a', null), line('b', 1_000)])).toBe('empty');
    expect(problemOf(1_000, [line('a', null), line('b', 1_001)])).toBe('over');
    expect(problemOf(1_000, [line('a', null), line('b', 999)])).toBeNull();
  });
  it('lo que ya estaba dividido vuelve con su movimiento; lo entero, con una línea por llenar', () => {
    const tx = (id: string, amountMinor: number, optionId?: string) => ({ id, amountMinor, values: optionId === undefined ? {} : { cat: { type: 'list' as const, optionId } } });
    expect(linesOf([tx('m1', 700, 'x'), tx('m2', 300)], category)).toEqual([{ key: 'm1', id: 'm1', optionId: 'x', minor: 700 }, { key: 'm2', id: 'm2', optionId: null, minor: 300 }]);
    expect(linesOf([tx('m1', 700)], category)).toEqual([{ key: 'm1', id: 'm1', optionId: null, minor: 700 }, { key: 'new-1', optionId: null, minor: null }]);
  });
  it('duplicar una compra dividida trae sus partes, que todavía no son de nadie', () => {
    const lines = linesOfDraft([{ amountMinor: 700, values: { cat: { type: 'list', optionId: 'x' } } }, { amountMinor: 300, values: { cat: null } }], category);
    expect(lines).toEqual([{ key: 'part-0', optionId: 'x', minor: 700 }, { key: 'part-1', optionId: null, minor: 300 }]);
    expect(problemOf(1_000, lines)).toBeNull();
  });
  it('quitar la categoría de una parte se guarda; sin campo de categoría no se toca nada', () => {
    const lines = [line('a', null, 'x'), { ...line('b', 300), id: 'm2' }];
    expect(toParts(1_000, lines, category)).toEqual([
      { amountMinor: 700, values: { cat: { type: 'list', optionId: 'x' } } },
      { id: 'm2', amountMinor: 300, values: { cat: null } },
    ]);
    expect(toParts(1_000, lines, undefined)).toEqual([{ amountMinor: 700 }, { id: 'm2', amountMinor: 300 }]);
  });
});
