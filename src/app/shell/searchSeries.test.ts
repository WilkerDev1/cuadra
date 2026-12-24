import { describe, expect, it } from 'vitest';
import { addDays, type SummaryGroup } from '../../core';
import { around, columnLabels, daysOf, monthsOf, pathOf, timesLike, type Time } from './searchSeries';

const time = (id: string, date: string, extra: Partial<Time> = {}): Time => ({ id, date, seq: Number(id.slice(1)) || 0, direction: 'out', description: 'Luz, agua e internet', amountMinor: 1000, ...extra });
const monthly = Array.from({ length: 14 }, (_, i) => time(`t${i}`, `${i < 2 ? 2025 : 2026}-${String(i < 2 ? i + 11 : i - 1).padStart(2, '0')}-08`));
const ids = (rows: readonly Time[] | null) => rows?.map((r) => r.id);

describe('las últimas veces', () => {
  it('las que se llaman igual, sin las que solo contienen el nombre, de la más vieja a la más nueva', () => {
    const rows = [time('t3', '2026-12-08'), time('t2', '2026-11-08', { description: 'LUZ, agua e  internet' }), time('t9', '2026-12-01', { description: 'Luz, agua e internet, atraso' }), time('t3', '2026-12-08')];
    expect(ids(timesLike(rows, 'Luz, agua e internet', 't3'))).toEqual(['t2', 't3']);
  });
  it('ocho como mucho, con la marcada dentro y algo de lo que vino después', () => {
    expect(ids(around(monthly, null))).toEqual(['t6', 't7', 't8', 't9', 't10', 't11', 't12', 't13']);
    expect(ids(around(monthly, 't13'))!.at(-1)).toBe('t13');
    expect(ids(around(monthly, 't5'))).toEqual(['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8']);
    expect(ids(around(monthly, 't0'))).toEqual(['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7']);
  });
  it('una sola vez no se dibuja, ni si la marcada no está', () => {
    expect(around([time('t1', '2026-12-08')], 't1')).toBeNull();
    expect(around(monthly, 'otra')).toBeNull();
  });
  it('de una transferencia se cuenta un lado', () => {
    const both = ['2026-11-15', '2026-12-15'].flatMap((d, i) => [time(`t${i * 2}`, d), time(`t${i * 2 + 1}`, d, { direction: 'in' })]);
    expect(ids(timesLike(both, 'Luz, agua e internet', 't3'))).toEqual(['t1', 't3']);
    expect(ids(timesLike(both, 'Luz, agua e internet', null))).toEqual(['t0', 't2']);
  });
  it('el rótulo es el mes si cada una es de un mes; si no, el día sobre su mes, y lo repetido una vez', () => {
    expect(columnLabels(['2026-11-08', '2026-12-08'])).toEqual([{ label: 'nov' }, { label: 'dic' }]);
    expect(columnLabels(['2026-11-30', '2026-12-08', '2026-12-24', '2026-12-24']).map((l) => [l.label, l.under])).toEqual([['30', 'nov'], ['8', 'dic'], ['24', ''], ['', '']]);
    expect(columnLabels(['2025-12-08', '2026-12-08', '2026-12-24']).map((l) => l.under)).toEqual(['dic', 'dic', '']);
  });
});

describe('un saldo', () => {
  it('a saltos: cada cambio en su fecha y hasta hoy', () => {
    const p = pathOf([{ date: '2026-12-04', minor: 100 }, { date: '2026-12-14', minor: 300 }, { date: '2027-01-01', minor: 0 }], '2026-12-24')!;
    expect(p.points.map((x) => [x.at, x.minor])).toEqual([[0, 100], [0.5, 300]]);
    expect([p.from, p.to]).toEqual(['2026-12-04', '2026-12-24']);
  });
  it('lo de un mismo día se dibuja como quedó', () => {
    const p = pathOf([{ date: '2026-07-05', minor: 196 }, { date: '2026-07-05', minor: 189 }, { date: '2026-08-05', minor: 182 }], '2026-12-24')!;
    expect(p.points.map((x) => x.minor)).toEqual([189, 182]);
  });
  it('lo saldado acaba el día que quedó en cero', () => {
    expect(pathOf([{ date: '2026-03-01', minor: 100 }, { date: '2026-03-31', minor: 0 }], '2026-12-24')).toMatchObject({ to: '2026-03-31', points: [{ at: 0 }, { at: 1 }] });
  });
  it('si no cambió, o todo es de hoy, no hay camino', () => {
    expect(pathOf([{ date: '2026-12-04', minor: 100 }], '2026-12-24')).toBeNull();
    expect(pathOf([{ date: '2026-12-24', minor: 100 }, { date: '2026-12-24', minor: 200 }], '2026-12-24')).toBeNull();
    expect(pathOf([], '2026-12-24')).toBeNull();
  });
  it('día a día, desde que la cuenta tiene algo', () => {
    const p = daysOf([0, 0, 500, 500, 200].map((balanceMinor, i) => ({ key: `2026-12-0${i + 1}`, balanceMinor })))!;
    expect(p.points.map((x) => x.minor)).toEqual([500, 500, 200]);
    expect([p.from, p.points.at(-1)!.at]).toEqual(['2026-12-03', 1]);
    expect(daysOf([{ key: '2026-12-01', balanceMinor: 5 }, { key: '2026-12-02', balanceMinor: 5 }])).toBeNull();
  });
  it('con muchos cambios, cómo cerró cada semana, y el último punto sigue siendo hoy', () => {
    const series = Array.from({ length: 90 }, (_, i) => ({ key: addDays('2026-09-26', i), balanceMinor: 1000 + i }));
    const p = daysOf(series)!;
    expect(p.points.map((x) => x.date).slice(-3)).toEqual(['2026-12-10', '2026-12-17', '2026-12-24']);
    expect([p.points.length, p.points[0]!.date, p.points.at(-1)!.minor, p.points.at(-1)!.at]).toEqual([14, '2026-09-26', 1089, 1]);
    // Cuarenta cambios todavía se leen día a día.
    expect(daysOf(series.slice(0, 41))!.points).toHaveLength(41);
  });
});

describe('los meses de una categoría', () => {
  const month = (key: string, inMinor: number, outMinor: number) => ({ key, inMinor, outMinor }) as SummaryGroup;
  it('del lado en que se mueve, desde el primero con algo', () => {
    const groups = [month('2026-09', 0, 0), month('2026-10', 0, 500), month('2026-11', 50, 0), month('2026-12', 0, 300)];
    expect(monthsOf(groups, { inMinor: 50, outMinor: 800 })).toEqual({ tone: 'out', months: [{ key: '2026-10', minor: 500 }, { key: '2026-11', minor: 0 }, { key: '2026-12', minor: 300 }] });
    expect(monthsOf([month('2026-11', 90, 0), month('2026-12', 80, 0)], { inMinor: 170, outMinor: 0 })!.tone).toBe('in');
    expect(monthsOf([month('2026-11', 0, 0), month('2026-12', 0, 300)], { inMinor: 0, outMinor: 300 })).toBeNull();
  });
});
