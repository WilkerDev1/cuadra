import { describe, expect, it } from 'vitest';
import { createRng } from '../demo/prng';
import { addDays } from '../dates';
import { matchStatement, type MatchLine, type MatchMovement } from './match';

let n = 0;
const line = (date: string, amountMinor: number, description = '', reference = ''): MatchLine => ({ id: `l${(n += 1)}`, ord: n, date, amountMinor, description, reference });
const mov = (id: string, date: string, amountMinor: number, description = '', extra = '', transfer = false): MatchMovement => ({ id, date, amountMinor, description, extra, transfer });
const run = (lines: MatchLine[], movements: MatchMovement[]) => {
  const r = matchStatement(lines, movements);
  return { ...r, pairs: r.matches.map((m) => [m.lineIds.length, m.movementIds.join('+'), m.level]) };
};

describe('uno a uno', () => {
  it('el banco tarda unos días: es seguro si no hay otro igual', () => {
    const r = run([line('2026-06-05', -1_125_25, 'COMPRA TARJETA SUPERMERC EL SOL')], [mov('a', '2026-06-03', -1_125_25, 'Supermercado')]);
    expect(r.pairs).toEqual([[1, 'a', 'sure']]);
    expect(r.matches[0]!.reasons).toEqual([{ code: 'same_amount' }, { code: 'days_later', days: 2 }, { code: 'same_text', text: 'supermerc' }]);
  });
  it('dos anotados iguales y una sola línea: no es seguro, y se dice', () => {
    const r = run([line('2026-06-05', -500_00)], [mov('a', '2026-06-04', -500_00, 'Gasolina'), mov('b', '2026-06-05', -500_00, 'Farmacia')]);
    expect(r.pairs).toEqual([[1, 'b', 'likely']]);
    expect(r.matches[0]!.reasons).toContainEqual({ code: 'several_alike', count: 2 });
    expect(r.movementIds).toEqual(['a']);
  });
  it('dos iguales y dos líneas: da lo mismo cuál es cuál, así que es seguro', () => {
    const r = run([line('2026-06-05', -512_30), line('2026-06-05', -512_30)], [mov('a', '2026-06-05', -512_30), mov('b', '2026-06-05', -512_30)]);
    expect(r.pairs).toEqual([[1, 'a', 'sure'], [1, 'b', 'sure']]);
  });
  it('la descripción desempata', () => {
    const r = run([line('2026-06-05', -500_00, 'FARMACIA SAN JOSE')], [mov('a', '2026-06-05', -500_00, 'Gasolina'), mov('b', '2026-06-04', -500_00, 'Farmacia San José')]);
    expect(r.pairs).toEqual([[1, 'b', 'sure']]);
  });
  it('un cheque cobrado al mes: por la referencia es seguro, sin ella solo probable, y a los tres meses nada', () => {
    const cheque = mov('a', '2026-05-04', -2_350_75, 'Cheque 321 al plomero');
    expect(run([line('2026-06-05', -2_350_75, 'CHEQUE', '000321')], [cheque]).pairs).toEqual([[1, 'a', 'sure']]);
    expect(run([line('2026-06-05', -2_350_75, 'CHEQUE')], [cheque]).pairs).toEqual([[1, 'a', 'likely']]);
    expect(run([line('2026-09-05', -2_350_75, 'CHEQUE', '000321')], [cheque]).pairs).toEqual([]);
  });
  it('a igualdad, va antes el movimiento corriente que la pata de una transferencia', () => {
    expect(run([line('2026-06-05', -500_00)], [mov('a', '2026-06-05', -500_00, '', '', true), mov('b', '2026-06-05', -500_00)]).pairs[0]![1]).toBe('b');
  });
  it('entrada y salida no se confunden; el parecido se enseña aparte', () => {
    const r = run([line('2026-06-05', 800_00, 'REVERSO')], [mov('a', '2026-06-05', -800_00, 'Reverso')]);
    expect(r.matches).toEqual([]);
    expect(r.near).toEqual([{ lineId: r.lineIds[0], movementId: 'a', differenceMinor: 1_600_00, why: 'opposite' }]);
  });
  it('cifras cambiadas de sitio y montos casi iguales se señalan, no se emparejan', () => {
    const r = run([line('2026-06-05', -1_540_00, 'EDEESTE'), line('2026-06-09', -990_00, 'FERRETERIA LA TUERCA')], [mov('a', '2026-06-04', -1_450_00, 'Luz'), mov('b', '2026-06-09', -950_00, 'Ferretería')]);
    expect(r.matches).toEqual([]);
    expect(r.near.map((x) => [x.movementId, x.why, x.differenceMinor])).toEqual([['a', 'digits', -90_00], ['b', 'close', -40_00]]);
  });
});

describe('sumas', () => {
  it('un depósito que junta las ventas de tres días', () => {
    const r = run([line('2026-06-08', 9_450_75, 'DEPOSITO EN EFECTIVO')], [mov('a', '2026-06-05', 3_100_25, 'Ventas'), mov('b', '2026-06-06', 2_900_00, 'Ventas'), mov('c', '2026-06-07', 3_450_50, 'Ventas'), mov('d', '2026-06-02', 1_000_00, 'Ventas')]);
    expect(r.pairs).toEqual([[1, 'a+b+c', 'likely']]);
    expect(r.matches[0]!.reasons).toEqual([{ code: 'sum', count: 3 }, { code: 'days_later', days: 1 }]);
    expect(r.movementIds).toEqual(['d']);
  });
  it('sueltos entre otros, si no puede ser casualidad', () => {
    const r = run([line('2026-06-08', 4_333_33)], [mov('a', '2026-06-05', 1_111_11), mov('x', '2026-06-05', 987_65), mov('b', '2026-06-06', 3_222_22), mov('y', '2026-06-07', 3_000_01)]);
    expect(r.pairs).toEqual([[1, 'a+b', 'likely']]);
  });
  it('con montos redondos y muchos candidatos no se inventa una suma de tres', () => {
    const movements = Array.from({ length: 20 }, (_, i) => mov(`m${String(i).padStart(2, '0')}`, addDays('2026-06-01', i % 7), (700 + i * 100) * 100));
    expect(run([line('2026-06-08', 3_050_00)], movements).matches).toEqual([]);
  });
  it('varias líneas para un movimiento', () => {
    const r = run([line('2026-06-08', -1_200_50, 'CUOTA 1'), line('2026-06-09', -1_300_25, 'CUOTA 2')], [mov('a', '2026-06-08', -2_500_75, 'Seguro')]);
    expect(r.pairs).toEqual([[2, 'a', 'likely']]);
  });
  it('si hay dos sumas posibles, se dice', () => {
    const r = run([line('2026-06-08', 3_000_03)], [mov('a', '2026-06-04', 1_000_01), mov('q', '2026-06-05', 77_77), mov('b', '2026-06-06', 2_000_02), mov('r', '2026-06-07', 55_55), mov('c', '2026-06-07', 1_000_01)]);
    expect(r.matches[0]!.reasons).toContainEqual({ code: 'several_alike', count: 2 });
  });
});

describe('propiedades', () => {
  const cases = Array.from({ length: 150 }, (_, seed) => {
    const rng = createRng(seed + 1);
    const int = (min: number, max: number) => rng.int(min, max);
    // Pocos montos y pocos días: que choquen mucho.
    const amount = () => (int(0, 1) === 0 ? -1 : 1) * int(1, 12) * (int(0, 2) === 0 ? 100_00 : 33_33);
    const words = ['luz', 'farmacia', 'ventas', 'gasolina', 'colmado', ''];
    const lines = Array.from({ length: int(0, 30) }, (_, i): MatchLine => ({ id: `l${i}`, ord: i, date: addDays('2026-06-01', int(0, 12)), amountMinor: amount(), description: words[int(0, 5)]!, reference: int(0, 5) === 0 ? String(int(1000, 1010)) : '' }));
    const movements = Array.from({ length: int(0, 40) }, (_, i): MatchMovement => ({ id: `m${String(i).padStart(2, '0')}`, date: addDays('2026-06-01', int(0, 12)), amountMinor: amount(), description: `${words[int(0, 5)]!} ${int(1000, 1010)}`, extra: '', transfer: int(0, 4) === 0 }));
    return { seed, lines, movements, rng };
  });
  it('nunca se usa dos veces una línea ni un movimiento, no se pierde ninguno y las sumas son exactas', () => {
    for (const { seed, lines, movements } of cases) {
      const r = matchStatement(lines, movements);
      const usedLines = [...r.matches.flatMap((m) => m.lineIds), ...r.lineIds];
      const usedMovements = [...r.matches.flatMap((m) => m.movementIds), ...r.movementIds];
      expect(new Set(usedLines).size, `líneas, semilla ${seed}`).toBe(usedLines.length);
      expect(usedLines).toHaveLength(lines.length);
      expect(new Set(usedMovements).size, `movimientos, semilla ${seed}`).toBe(usedMovements.length);
      expect(usedMovements).toHaveLength(movements.length);
      const lineOf = new Map(lines.map((l) => [l.id, l.amountMinor]));
      const movementOf = new Map(movements.map((m) => [m.id, m.amountMinor]));
      for (const m of r.matches) {
        const sum = (ids: string[], of: Map<string, number>) => ids.reduce((t, id) => t + of.get(id)!, 0);
        expect(sum(m.lineIds, lineOf), `semilla ${seed}`).toBe(sum(m.movementIds, movementOf));
        expect(Math.min(m.lineIds.length, m.movementIds.length)).toBe(1);
        if (m.level === 'sure') expect([m.lineIds.length, m.movementIds.length]).toEqual([1, 1]);
      }
      expect(new Set(r.near.map((x) => x.movementId)).size).toBe(r.near.length);
    }
  });
  it('da igual el orden en que lleguen', () => {
    for (const { lines, movements, rng } of cases) {
      const shuffled = <T>(list: readonly T[]) => list.map((v) => ({ v, k: rng.int(0, 1_000_000) })).sort((a, b) => a.k - b.k).map((x) => x.v);
      expect(matchStatement(shuffled(lines), shuffled(movements))).toEqual(matchStatement(lines, movements));
    }
  });
});
