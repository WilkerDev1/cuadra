import { describe, expect, it } from 'vitest';
import { MAX_MINOR } from './money';
import { paperGap, paperHint, paperSum, type PaperHintRow, type PaperItem, type PaperRule } from './paper-sum';

const inn = (amountMinor: number, accountId = 'caja'): PaperItem => ({ kind: 'income', accountId, amountMinor });
const out = (amountMinor: number, accountId = 'caja'): PaperItem => ({ kind: 'expense', accountId, amountMinor });
const move = (fromAccountId: string, toAccountId: string, amountMinor: number): PaperItem => ({ kind: 'transfer', fromAccountId, toAccountId, amountMinor });
const sum = (items: PaperItem[], accountId: string | null = 'caja', rule: PaperRule = 'net') => paperSum(items, accountId, rule);

describe('lo que suma el papel', () => {
  it('solo salidas o solo entradas: su suma', () => {
    expect(sum([out(500), out(250)])).toEqual({ sumMinor: 750, sense: 'out', inMinor: 0, outMinor: 750 });
    expect(sum([inn(500), inn(250)])).toEqual({ sumMinor: 750, sense: 'in', inMinor: 750, outMinor: 0 });
    expect(sum([])).toEqual({ sumMinor: 0, sense: 'none', inMinor: 0, outMinor: 0 });
  });

  it('con mezcla, entradas menos salidas, y puede quedar en negativo', () => {
    expect(sum([inn(1_000), out(300)])).toMatchObject({ sumMinor: 700, sense: 'mixed' });
    expect(sum([inn(300), out(1_000)])).toMatchObject({ sumMinor: -700, sense: 'mixed' });
  });

  it('un papel con dos totales: solo las entradas o solo las salidas', () => {
    const paper = [inn(1_000), out(300), move('caja', 'banco', 400)];
    expect(sum(paper)).toMatchObject({ sumMinor: 300, sense: 'mixed' });
    expect(sum(paper, 'caja', 'in')).toMatchObject({ sumMinor: 1_000, sense: 'in' });
    expect(sum(paper, 'caja', 'out')).toMatchObject({ sumMinor: 700, sense: 'out' });
  });

  it('una transferencia cuenta con el signo que tiene en la cuenta del lote', () => {
    expect(sum([out(100), move('caja', 'banco', 400)])).toMatchObject({ sumMinor: 500, sense: 'out' });
    expect(sum([out(100), move('banco', 'caja', 400)])).toMatchObject({ sumMinor: 300, sense: 'mixed' });
    // Un papel de depósitos: todo sale de la caja y la cifra es lo depositado.
    expect(sum([move('caja', 'banco', 400), move('caja', 'banco', 100)])).toMatchObject({ sumMinor: 500, sense: 'out' });
    // Entre otras dos cuentas, a la del lote no le pasa nada.
    expect(sum([move('banco', 'ahorro', 400)])).toMatchObject({ sumMinor: 0, sense: 'none' });
  });

  it('entre dos cuentas del papel no cambia nada; sin cuenta, las del papel son las de sus entradas y salidas', () => {
    expect(sum([out(100, 'caja'), out(50, 'banco'), move('banco', 'caja', 400)], null)).toMatchObject({ sumMinor: 150, sense: 'out' });
    expect(sum([out(100, 'caja'), move('banco', 'caja', 400)], null)).toMatchObject({ sumMinor: 300, sense: 'mixed' });
  });

  it('un lote sin cuenta y solo de transferencias dice cuánto se pasó', () => {
    for (const rule of ['net', 'in', 'out', 'unsigned'] as const) {
      expect(sum([move('caja', 'banco', 400), move('banco', 'ahorro', 100)], null, rule)).toMatchObject({ sumMinor: 500, sense: 'moved' });
    }
  });

  it('lo apartado (el cargo del banco) no está en el papel', () => {
    expect(sum([out(1_000), { kind: 'expense', accountId: 'caja', amountMinor: 2, aside: true }])).toMatchObject({ sumMinor: 1_000, outMinor: 1_000 });
  });

  it('los lotes de antes del modo suman sin signo', () => {
    expect(sum([inn(1_000), out(300), move('caja', 'banco', 400)], 'caja', 'unsigned')).toMatchObject({ sumMinor: 1_700, sense: 'mixed' });
  });

  it('un saldo inicial cuenta con su sentido', () => {
    expect(sum([{ kind: 'opening', direction: 'out', accountId: 'caja', amountMinor: 90 }, inn(100)])).toMatchObject({ sumMinor: 10, sense: 'mixed' });
  });

  it('las cifras son exactas y no se salen del máximo', () => {
    expect(sum([inn(MAX_MINOR - 1), inn(MAX_MINOR - 1), out(MAX_MINOR - 1), out(MAX_MINOR - 3)])).toMatchObject({ sumMinor: 2, inMinor: MAX_MINOR });
    expect(sum([inn(9_007_199_254_740_000), inn(990), out(9_007_199_254_740_000)])).toMatchObject({ sumMinor: 990 });
  });

  it('cuánto falta o sobra, también contra un total en negativo', () => {
    expect(paperGap(900, 1_000)).toEqual({ status: 'missing', gapMinor: 100 });
    expect(paperGap(1_100, 1_000)).toEqual({ status: 'extra', gapMinor: 100 });
    expect(paperGap(-600, -500)).toEqual({ status: 'extra', gapMinor: 100 });
    expect(paperGap(-400, -500)).toEqual({ status: 'missing', gapMinor: 100 });
    expect(paperGap(0, 0)).toEqual({ status: 'balanced', gapMinor: 0 });
  });
});

describe('la pista de por qué no cuadra', () => {
  const rows = (...items: Array<PaperItem | [PaperItem, string]>): PaperHintRow[] =>
    items.map((it, index) => (Array.isArray(it) ? { item: it[0], index, key: it[1] } : { item: it, index, key: `fila ${index}` }));
  const hint = (list: PaperHintRow[], control: number, rule: PaperRule = 'net') => paperHint(list, 'caja', rule, control);

  it('dos cifras cambiadas de sitio en una sola fila', () => {
    expect(hint(rows(out(100_000), out(460_000), out(7_700)), 747_700)).toEqual({ kind: 'swap', index: 1, amountMinor: 460_000, suggestedMinor: 640_000 });
  });

  it('una fila repetida: se señala la segunda', () => {
    expect(hint(rows([out(50_000), 'Hielo'], out(1_300), [out(50_000), 'Hielo']), 51_300)).toEqual({ kind: 'duplicate', index: 2, amountMinor: 50_000 });
  });

  it('una anotada con el signo al revés, aunque sin ella la cifra fuera la de un solo lado', () => {
    expect(hint(rows(out(100_000), out(50_000), inn(3_300)), 153_300)).toEqual({ kind: 'sign', index: 2, amountMinor: 3_300 });
    expect(hint(rows(move('banco', 'caja', 3_300), out(100_000), out(20_000)), 123_300)).toEqual({ kind: 'sign', index: 0, amountMinor: 3_300 });
    // Aquí también cuadraría girando la otra fila: son dos, y no se dice.
    expect(hint(rows(move('banco', 'caja', 3_300), out(100_000)), 103_300)).toBeNull();
  });

  it('dos explicaciones: no se dice ninguna', () => {
    expect(hint(rows(out(1_200), out(7_700)), 9_800)).toMatchObject({ kind: 'swap', index: 0 });
    // Cambiar las cifras de cualquiera de las dos lo arregla.
    expect(hint(rows(out(1_200), out(3_400)), 5_500)).toBeNull();
    expect(hint(rows([out(1_200), 'a'], [out(1_200), 'b']), 3_300)).toBeNull();
    // Dos filas que son la misma cosa dan una sola explicación.
    expect(hint(rows([out(1_200), 'a'], [out(1_200), 'a']), 3_300)).toMatchObject({ kind: 'swap', index: 0 });
  });

  it('si cuadra, o nada lo explica, no hay pista', () => {
    expect(hint(rows(out(100), out(200)), 300)).toBeNull();
    expect(hint(rows(out(100), out(200)), 999_999)).toBeNull();
    expect(hint([], 100)).toBeNull();
  });
});
