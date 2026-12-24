import { describe, expect, it } from 'vitest';
import { balanceScale, landing, ladderSeries, linePath, niceCeil, ribbonPath, settleRows, sparkPoints, spreadMarks, stepPath, trendShape, turningPoints } from './chartMath';

describe('niceCeil', () => {
  it('redondea a un tope legible', () => {
    expect(niceCeil(0)).toBe(1);
    expect(niceCeil(87)).toBe(100);
    expect(niceCeil(120)).toBe(200);
    expect(niceCeil(4_100_000)).toBe(5_000_000);
    expect(niceCeil(250)).toBe(250);
  });
});

describe('ladderSeries', () => {
  it('acumula el saldo día a día a partir del inicial', () => {
    const s = ladderSeries(
      [
        { date: '2026-11-01', inMinor: 1000, outMinor: 300 },
        { date: '2026-11-02', inMinor: 0, outMinor: 200 },
      ],
      5000,
    );
    expect(s.map((d) => d.balance)).toEqual([5700, 5500]);
    expect(s[0]?.net).toBe(700);
  });
});

describe('trendShape', () => {
  it('el cero siempre está: lo que baja a la mitad se ve a la mitad', () => {
    const { line, area, dots } = trendShape([{ at: 0, minor: 1000 }, { at: 0.5, minor: 500 }], true);
    expect(dots).toEqual([{ x: 0, y: 0 }, { x: 50, y: 50 }]);
    expect(line).toBe('M0 0H50V50H100');
    expect(area).toBe('M0 0H50V50H100V100H0Z');
  });
  it('por debajo de cero, el relleno cuelga de la línea del cero', () => {
    expect(trendShape([{ at: 0, minor: 300 }, { at: 1, minor: -100 }], false).area).toBe('M0 0L100 100V75H0Z');
  });
  it('sin nada, o todo en cero, no se rompe', () => {
    expect(trendShape([], true).line).toBe('');
    expect(trendShape([{ at: 0, minor: 0 }], false).dots).toEqual([{ x: 0, y: 0 }]);
  });
});

describe('paths', () => {
  it('stepPath dibuja escalones (step-after)', () => {
    expect(stepPath([{ x: 0, y: 10 }, { x: 5, y: 20 }], 10)).toBe('M0 10H5V20H10');
  });
  it('linePath une puntos', () => {
    expect(linePath([{ x: 0, y: 1 }, { x: 2, y: 3 }])).toBe('M0 1L2 3');
  });
  it('sparkPoints ajusta a la caja', () => {
    expect(sparkPoints([0, 10], 64, 20, 2)).toEqual([
      { x: 0, y: 18 },
      { x: 64, y: 2 },
    ]);
  });
});

describe('balanceScale', () => {
  it('siempre lleva el cero dentro', () => {
    const high = balanceScale([480_000, 500_000], 100, 0);
    expect(high).toMatchObject({ top: 500_000, bottom: 0 });
    expect(high.y(0)).toBe(100);
    const under = balanceScale([400_000, -90_000], 100, 0);
    expect(under).toMatchObject({ top: 500_000, bottom: -100_000 });
    expect(under.y(500_000)).toBe(0);
    expect(under.y(-100_000)).toBe(100);
  });
  it('todo a cero no divide entre cero', () => {
    expect(balanceScale([0, 0], 100, 0).y(0)).toBe(0);
  });
});

describe('turningPoints', () => {
  it('se queda con los días en que cambia, los extremos y los pedidos', () => {
    const at = (date: string, balanceMinor: number) => ({ date, balanceMinor });
    const days = [at('2026-12-01', 5), at('2026-12-02', 5), at('2026-12-03', 3), at('2026-12-04', 3), at('2026-12-05', 3)];
    expect(turningPoints(days).map((d) => d.date)).toEqual(['2026-12-01', '2026-12-03', '2026-12-05']);
    expect(turningPoints(days, ['2026-12-04']).map((d) => d.date)).toEqual(['2026-12-01', '2026-12-03', '2026-12-04', '2026-12-05']);
  });
});

describe('spreadMarks', () => {
  const at = (x: number, weight: number) => ({ x, weight });
  it('si dos se pisan, queda la que más pesa', () => {
    expect(spreadMarks([at(0, 1), at(20, 5), at(60, 2)], 36, 5)).toEqual([at(20, 5), at(60, 2)]);
  });
  it('no pasa del tope, y salen de izquierda a derecha', () => {
    expect(spreadMarks([at(0, 3), at(100, 1), at(200, 2)], 36, 2)).toEqual([at(0, 3), at(200, 2)]);
  });
});

describe('las cintas', () => {
  it('cada renglón, lo más cerca de lo suyo sin pisar al de al lado ni salirse', () => {
    expect(settleRows([20, 25, 90], 20, 100)).toEqual([20, 40, 90]);
    expect(settleRows([80, 95, 99], 20, 100)).toEqual([50, 70, 90]);
    expect(settleRows([0], 20, 100)).toEqual([10]);
  });
  it('la cinta llega con su grueso si cabe, y nunca toca a su vecina', () => {
    expect(landing([20, 60], [10, 200], 100)).toEqual([10, 36]);
    expect(landing([50], [0], 100)).toEqual([2]);
  });
  it('va de una orilla a la otra con el grueso de cada una', () => {
    expect(ribbonPath(0, 10, 4, 20, 30, 8)).toBe('M0 8C10 8 10 26 20 26L20 34C10 34 10 12 0 12Z');
  });
});
