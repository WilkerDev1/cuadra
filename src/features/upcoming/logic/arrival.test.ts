import { describe, expect, it } from 'vitest';
import { arrivesAt, layers, monthsSooner, shortBy, tryAmounts, wallMarks } from './arrival';

const beach = { savedMinor: 3_000, targetMinor: 12_000, remainingMinor: 9_000, thisMonthMinor: 1_000, paceMinor: 1_000, targetDate: '2027-03-09', months: [{ month: '2026-10', minor: 1_000 }, { month: '2026-11', minor: 1_000 }, { month: '2026-12', minor: 1_000 }] };

const free = { ...beach, targetDate: null };

describe('las marcas de la pared', () => {
  it('pocas, a la misma distancia, y la última es el borde; la que toca lo escrito arriba no va', () => {
    expect(wallMarks(free, 1_000, '2026-12')).toEqual([{ month: '2027-03', at: 0.5 }, { month: '2027-09', at: 1 }]);
    expect(wallMarks({ ...free, savedMinor: 0, remainingMinor: 12_000, thisMonthMinor: 1_000 }, 1_000, '2026-12').map((m) => m.at)).toEqual([0.25, 0.5, 1]);
  });
  it('apartando más se separan, y se llega antes', () => {
    expect(wallMarks(free, 3_000, '2026-12')).toEqual([{ month: '2027-01', at: 8 / 12 }, { month: '2027-03', at: 1 }]);
    expect(wallMarks(beach, 10_000, '2026-12')).toEqual([{ month: '2026-12', at: 1 }]);
  });
  it('la fecha que se quería va marcada donde estará entonces, y quita las que pisa', () => {
    expect(wallMarks(beach, 1_000, '2026-12')).toEqual([{ month: '2027-03', at: 0.5, due: true }, { month: '2027-09', at: 1 }]);
    expect(wallMarks({ ...beach, targetDate: '2027-04-30' }, 1_000, '2026-12').map((m) => m.month)).toEqual(['2027-04', '2027-09']);
    expect(wallMarks(beach, 2_500, '2026-12').some((m) => m.due)).toBe(false);
    expect(wallMarks({ ...beach, targetDate: '2026-10-01' }, 1_000, '2026-12').some((m) => m.due)).toBe(false);
  });
  it('en la otra pared, la fecha que se quería sale aunque caiga cerca del borde, y no quita ninguna', () => {
    expect(wallMarks({ ...beach, targetDate: '2027-07-09' }, 1_000, '2026-12').map((m) => m.month)).toEqual(['2027-03', '2027-09']);
    expect(wallMarks({ ...beach, targetDate: '2027-07-09' }, 1_000, '2026-12', { dueAside: true }).map((m) => [m.month, m.due ?? false])).toEqual([['2027-03', false], ['2027-07', true], ['2027-09', false]]);
  });
  it('a años vista, una por año', () => {
    const long = { savedMinor: 9_000, targetMinor: 80_000, remainingMinor: 71_000, thisMonthMinor: 1_500, targetDate: null };
    expect(wallMarks(long, 1_500, '2026-12').map((m) => m.yearly ?? false)).toEqual([true, true, false]);
    expect(wallMarks(long, 1_500, '2026-12').map((m) => m.month)).toEqual(['2027-12', '2028-12', '2030-12']);
  });
  it('sin meta, sin paso o ya lleno, la pared va lisa', () => {
    expect(wallMarks({ ...beach, targetMinor: null, remainingMinor: null }, 1_000, '2026-12')).toEqual([]);
    expect(wallMarks(beach, 0, '2026-12')).toEqual([]);
    expect(wallMarks({ ...beach, savedMinor: 12_000, remainingMinor: 0 }, 1_000, '2026-12')).toEqual([]);
  });
});

describe('las capas', () => {
  it('una por mes en que se metió algo; la de arriba es el nivel y no se repite', () => {
    expect(layers(beach)).toEqual([1_000 / 12_000, 2_000 / 12_000]);
  });
  it('sacar baja, y sin meta se mide contra lo que hay', () => {
    expect(layers({ ...beach, targetMinor: null, savedMinor: 4_000, months: [{ month: '2026-10', minor: 5_000 }, { month: '2026-11', minor: -2_000 }, { month: '2026-12', minor: 1_000 }] })).toEqual([1.25, 0.75]);
    expect(layers({ ...beach, targetMinor: null, savedMinor: 0, months: [] })).toEqual([]);
  });
});

describe('para la fecha', () => {
  it('cuántos meses antes o después', () => {
    expect(monthsSooner('2027-09', '2027-03')).toBe(6);
    expect(monthsSooner('2027-03', '2028-01')).toBe(-10);
    expect(monthsSooner(null, '2027-03')).toBe(0);
  });
  it('cuánto hace falta si a este paso no llega', () => {
    expect(shortBy(beach, 1_000, '2026-12')).toBe(2_500);
    expect(arrivesAt(beach, 2_500, '2026-12')).toBe('2027-03');
    expect(shortBy(beach, 2_500, '2026-12')).toBeNull();
    expect(shortBy(beach, null, '2026-12')).toBe(2_500);
  });
  it('sin fecha, o con la fecha pasada, no se exige nada', () => {
    expect(shortBy({ ...beach, targetDate: null }, 1_000, '2026-12')).toBeNull();
    expect(shortBy({ ...beach, targetDate: '2026-10-01' }, 1_000, '2026-12')).toBeNull();
  });
});

describe('lo que se puede probar', () => {
  it('montos que se dicen, desde la mitad del paso; con el de ahora y el que hace falta', () => {
    const { amounts, from } = tryAmounts({ ...beach, remainingMinor: 900_000, thisMonthMinor: 100_000, paceMinor: 100_000 }, '2026-12');
    expect(amounts[from]).toBe(100_000);
    expect(amounts).toEqual([50_000, 100_000, 150_000, 200_000, 250_000, 300_000, 350_000, 400_000, 450_000, 500_000]);
  });
  it('no pasa de lo que falta: el tope es llegar este mes', () => {
    const { amounts, from } = tryAmounts({ ...beach, remainingMinor: 120_000, thisMonthMinor: 0, paceMinor: 100_000, targetDate: null }, '2026-12');
    expect(amounts).toEqual([50_000, 100_000, 120_000]);
    expect(from).toBe(1);
  });
  it('todo son montos que se dicen: nada al centavo', () => {
    const { amounts, from } = tryAmounts({ ...beach, remainingMinor: 4_100_000, thisMonthMinor: 0, paceMinor: 553_333, targetDate: '2027-04-30' }, '2026-12');
    expect(amounts[from]).toBe(553_000);
    expect(amounts).toContain(820_000);
    expect(shortBy({ remainingMinor: 1_000_000, thisMonthMinor: 0, targetDate: '2027-02-10' }, 333_333, '2026-12')).toBe(334_000);
    expect(shortBy({ remainingMinor: 1_000_000, thisMonthMinor: 0, targetDate: '2027-02-10' }, 333_334, '2026-12')).toBeNull();
    const first = tryAmounts({ ...beach, remainingMinor: 350_000, thisMonthMinor: 0, paceMinor: null, targetDate: null }, '2026-12');
    expect(first.amounts[first.from]).toBe(30_000);
  });
  it('sin haber metido nada se parte de llegar en un año; completo, no hay nada que probar', () => {
    const { amounts, from } = tryAmounts({ ...beach, remainingMinor: 1_200_000, thisMonthMinor: 0, paceMinor: null, targetDate: null }, '2026-12');
    expect(amounts[from]).toBe(100_000);
    expect(tryAmounts({ ...beach, remainingMinor: 0 }, '2026-12')).toEqual({ amounts: [], from: 0 });
  });
});
