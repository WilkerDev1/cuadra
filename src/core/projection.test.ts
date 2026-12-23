import { describe, expect, it } from 'vitest';
import { MAX_MINOR } from './money';
import { projectDays, type DayMove } from './projection';

const moves = (...rows: Array<[string, number, number]>): Map<string, DayMove> => new Map(rows.map(([date, i, o]) => [date, { in: i, out: o }]));

describe('projectDays', () => {
  it('da un punto por día, sin huecos y con el saldo acumulado', () => {
    const p = projectDays('2027-01-30', 3, 1_000, moves(['2027-01-31', 0, 400], ['2027-02-02', 250, 50]));
    expect(p.points).toEqual([
      { date: '2027-01-30', balanceMinor: 1_000, inMinor: 0, outMinor: 0 },
      { date: '2027-01-31', balanceMinor: 600, inMinor: 0, outMinor: 400 },
      { date: '2027-02-01', balanceMinor: 600, inMinor: 0, outMinor: 0 },
      { date: '2027-02-02', balanceMinor: 800, inMinor: 250, outMinor: 50 },
    ]);
    expect(p.endMinor).toBe(800);
  });

  it('dice el día más justo y el primero en que falta dinero', () => {
    const p = projectDays('2027-01-01', 30, 10_000, moves(['2027-01-12', 0, 15_000], ['2027-01-15', 17_000, 0], ['2027-01-20', 0, 12_500]));
    expect(p.firstNegative).toBe('2027-01-12');
    expect(p.lowest).toEqual({ date: '2027-01-12', balanceMinor: -5_000 });
  });

  it('si alcanza, no hay día en falta; con empate manda el primero', () => {
    const p = projectDays('2027-01-01', 4, 500, moves(['2027-01-02', 0, 500], ['2027-01-04', 100, 100]));
    expect(p.firstNegative).toBeNull();
    expect(p.lowest).toEqual({ date: '2027-01-02', balanceMinor: 0 });
  });

  it('entrar y salir el mismo día cuenta junto: el orden dentro del día no se sabe', () => {
    const p = projectDays('2027-01-15', 0, 0, moves(['2027-01-15', 17_500, 15_000]));
    expect(p).toMatchObject({ endMinor: 2_500, firstNegative: null });
  });

  it('un monto absurdo se queda en el tope', () => {
    expect(projectDays('2027-01-01', 0, MAX_MINOR, moves(['2027-01-01', MAX_MINOR, 0])).endMinor).toBe(MAX_MINOR);
  });
});
