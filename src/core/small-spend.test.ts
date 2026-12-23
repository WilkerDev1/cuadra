// Gastos hormiga: qué es pequeño para cada quien, qué es lo mismo aunque se escriba distinto y si va a más.
import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import { autoCap, groupOf, smallSpend, type SmallTx } from './small-spend';
import { prng } from '../test/prng';

let n = 0;
const tx = (date: string, amountMinor: number, description: string, extra: Partial<SmallTx> = {}): SmallTx => ({ id: `t${(n += 1)}`, date, amountMinor, description, categoryId: null, ...extra });
/** `times` compras iguales, una cada `step` días hacia atrás desde `last`. */
const every = (last: string, step: number, times: number, amountMinor: number, description: string): SmallTx[] => Array.from({ length: times }, (_, i) => tx(addDays(last, -i * step), amountMinor, description));
const TODAY = '2026-06-15';
const JUNE = { from: '2026-06-01', to: '2026-06-30' };
/** Tres meses de gastos grandes de casa: unos RD$45,000 al mes. */
const HOUSE = ['2026-03-20', '2026-04-20', '2026-05-20', '2026-06-10'].flatMap((d) => [tx(d, 2_500_000, 'Alquiler'), tx(d, 2_000_000, 'Supermercado')]);

describe('qué es pequeño', () => {
  it('sale de lo que gasta cada quien: el uno por ciento de su mes, en cifra redonda', () => {
    expect(autoCap(HOUSE, TODAY)).toBe(45_000); // RD$450
    expect(autoCap(HOUSE.map((t) => ({ ...t, amountMinor: t.amountMinor / 3 })), TODAY)).toBe(15_000);
    expect(autoCap(HOUSE.map((t) => ({ ...t, amountMinor: t.amountMinor * 4 })), TODAY)).toBe(200_000);
  });
  it('una compra enorme un mes no lo dispara', () => {
    expect(autoCap([...HOUSE, tx('2026-05-02', 80_000_000, 'Motor nuevo')], TODAY)).toBe(45_000);
  });
  it('con menos de dos semanas anotadas no se inventa', () => {
    expect(autoCap([tx('2026-06-10', 5_000_000, 'Compra')], TODAY)).toBeNull();
    expect(autoCap([], TODAY)).toBeNull();
  });
});

describe('qué es lo mismo', () => {
  it.each([
    [['Café', 'cafe', 'CAFECITO', 'Café con leche', 'un cafesito', 'capuchino'], 'coffee'],
    [['Refresco', 'refrescos', 'Refresco y galletas'], 'drinks'],
    [['Empanada', '2 empanadas', 'pastelito'], 'pastries'],
    [['Concho', 'pasaje', 'guagua', 'motoconcho'], 'fares'],
    [['Uber', 'UBER *TRIP', 'InDrive'], 'rides'],
    [['Banca', 'quiniela', 'Loto'], 'lottery'],
    [['colmado', 'Colmado Doña Ana', 'colmao'], 'corner_store'],
  ])('%j', (texts, key) => expect(new Set((texts as string[]).map((t) => groupOf(t)?.key))).toEqual(new Set([key])));
  it('lo que no está en la lista se agrupa por su nombre, sin tildes, números ni plural', () => {
    const keys = ['Tostada de queso', 'tostadas de queso', 'TOSTADA DE QUESO 2', 'Tostada queso'].map((t) => groupOf(t)?.key);
    expect(new Set(keys).size).toBe(1);
    expect(groupOf('Yaniqueque')?.key).not.toBe(groupOf('Tostada')?.key);
  });
  it('un nombre que no dice nada no hace grupo', () => {
    for (const vague of ['Salida', 'compra', 'Gasto', 'varios', '123', '']) expect(groupOf(vague)).toBeNull();
  });
  it('una errata cae con las demás', () => {
    const found = smallSpend({ transactions: [...HOUSE, ...every('2026-06-14', 2, 3, 6_000, 'Yaniqueque'), ...every('2026-06-13', 2, 2, 6_000, 'yanikeke')], range: JUNE, today: TODAY });
    expect(found.groups).toMatchObject([{ label: 'Yaniqueque', count: 5 }]);
  });
});

describe('lo que se enseña', () => {
  const coffees = every('2026-06-15', 1, 15, 15_000, 'Café');
  it('cuántas veces, cuánto suma y su equivalente al año', () => {
    const r = smallSpend({ transactions: [...HOUSE, ...coffees], range: JUNE, today: TODAY });
    expect(r).toMatchObject({ capMinor: 45_000, capIsOwn: false, count: 15, totalMinor: 225_000 });
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({ key: 'coffee', count: 15, totalMinor: 225_000, averageMinor: 15_000 });
    expect(r.groups[0]!.transactionIds).toHaveLength(15);
    // 15 cafés en los 88 días que hay anotados → 225,000 × 365 ÷ 88 = 933,239: es una estimación y va redonda.
    expect(r.groups[0]!.yearlyMinor).toBe(930_000);
    expect(r.yearlyMinor).toBe(930_000);
  });
  it('solo cuenta lo pequeño que se repite: ni una vez suelta ni una cena', () => {
    const r = smallSpend({ transactions: [...HOUSE, tx('2026-06-02', 10_000, 'Helado'), tx('2026-06-03', 10_000, 'Helado'), ...every('2026-06-14', 3, 3, 250_000, 'Cena')], range: JUNE, today: TODAY });
    expect(r.groups).toEqual([]);
    expect(r.totalMinor).toBe(0);
  });
  it('en un año entero, lo de una vez al mes es un fijo y no sale', () => {
    const year = { from: '2025-07-01', to: '2026-06-30' };
    const monthly = Array.from({ length: 12 }, (_, i) => tx(addDays('2026-06-11', -30 * i), 20_000, 'Plataforma de series'));
    const s = smallSpend({ transactions: [...HOUSE, tx('2025-07-01', 2_500_000, 'Alquiler'), ...monthly, ...every('2026-06-14', 7, 30, 10_000, 'Café')], range: year, today: TODAY, capMinor: 45_000 });
    expect(s.groups.map((g) => g.key)).toEqual(['coffee']);
    // El período ya es de un año: proyectarlo diría dos veces casi lo mismo.
    expect([s.groups[0]!.yearlyMinor, s.yearlyMinor]).toEqual([null, null]);
  });
  it('el tope se puede poner a mano, y se dice', () => {
    const r = smallSpend({ transactions: [...HOUSE, ...coffees], range: JUNE, today: TODAY, capMinor: 10_000 });
    expect(r).toMatchObject({ capMinor: 10_000, capIsOwn: true, autoCapMinor: 45_000, groups: [] });
  });
  it('sin datos bastantes y sin tope propio, nada', () => {
    expect(smallSpend({ transactions: every('2026-06-15', 1, 5, 15_000, 'Café'), range: JUNE, today: TODAY })).toMatchObject({ capMinor: null, groups: [], totalMinor: 0 });
  });
  it('como mucho cinco grupos, los de más peso; el total es de todos', () => {
    const names = ['Café', 'Empanada', 'Refresco', 'Concho', 'Banca', 'Chicle', 'Colmado'];
    const list = names.flatMap((name, i) => every('2026-06-14', 2, 4, 1_000 * (i + 1), name));
    const r = smallSpend({ transactions: [...HOUSE, ...list], range: JUNE, today: TODAY });
    expect(r.groups.map((g) => g.totalMinor)).toEqual([28_000, 24_000, 20_000, 16_000, 12_000]);
    expect(r.moreGroups).toBe(2);
    expect(r.totalMinor).toBe(4 * 1_000 * (1 + 2 + 3 + 4 + 5 + 6 + 7));
  });
  it('la categoría es la que más se usó en el grupo', () => {
    const r = smallSpend({ transactions: [...HOUSE, ...coffees.map((t, i) => ({ ...t, categoryId: i < 9 ? 'out' : 'super' }))], range: JUNE, today: TODAY });
    expect(r.groups[0]!.categoryId).toBe('out');
  });
});

describe('si va subiendo', () => {
  const may = (times: number) => every('2026-05-14', 1, times, 10_000, 'Café');
  const june = (times: number) => every('2026-06-14', 1, times, 10_000, 'Café');
  const trend = (a: number, b: number) => smallSpend({ transactions: [...HOUSE, ...may(a), ...june(b)], range: JUNE, today: TODAY }).groups[0]?.trend;
  it('compara con los mismos días del mes anterior, no con el mes entero', () => {
    expect(trend(5, 12)).toEqual({ direction: 'up', previousMinor: 50_000 });
    expect(trend(12, 4)).toEqual({ direction: 'down', previousMinor: 120_000 });
    expect(trend(10, 11)).toEqual({ direction: 'same', previousMinor: 100_000 });
    // Doce cafés más tarde en mayo no cuentan: en junio aún no se ha llegado a esos días.
    const late = every('2026-05-31', 1, 12, 10_000, 'Café');
    expect(smallSpend({ transactions: [...HOUSE, ...late, ...june(4)], range: JUNE, today: TODAY }).groups[0]!.trend).toEqual({ direction: 'up', previousMinor: 0 });
  });
  it('sin un período anterior anotado no se dice nada', () => {
    const recent = [tx('2026-05-25', 4_500_000, 'Alquiler'), ...june(6)];
    expect(smallSpend({ transactions: recent, range: JUNE, today: TODAY }).groups[0]!.trend).toBeNull();
  });
});

it('propiedad: el orden no importa y los grupos suman lo que dicen sus movimientos', () => {
  const r = prng(11);
  const words = ['Café', 'cafe', 'Empanada', 'empanadas', 'Uber', 'Colmado', 'Yaniqueque', 'yaniqueques', 'Salida', 'Agua', 'Chicle'];
  for (let i = 0; i < 60; i++) {
    const list = [...HOUSE, ...Array.from({ length: r.int(0, 120) }, () => tx(addDays(TODAY, -r.int(0, 80)), r.int(1, 60_000), r.pick(words)))];
    const a = smallSpend({ transactions: list, range: JUNE, today: TODAY, limit: 99 });
    const b = smallSpend({ transactions: [...list].reverse(), range: JUNE, today: TODAY, limit: 99 });
    expect(b.groups.map((g) => [g.key, g.count, g.totalMinor])).toEqual(a.groups.map((g) => [g.key, g.count, g.totalMinor]));
    const byId = new Map(list.map((t) => [t.id, t]));
    for (const g of a.groups) {
      expect(g.transactionIds.reduce((s, id) => s + byId.get(id)!.amountMinor, 0)).toBe(g.totalMinor);
      expect(g.transactionIds.every((id) => byId.get(id)!.amountMinor <= a.capMinor!)).toBe(true);
    }
    expect(a.groups.reduce((s, g) => s + g.totalMinor, 0)).toBe(a.totalMinor);
  }
});
