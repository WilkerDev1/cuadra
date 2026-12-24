// Lo que suman las filas y lo que falta para el papel. La cuenta es la del núcleo (`paperSum`, ARCHITECTURE.md 3.5): aquí
// solo se le dan las filas de la hoja y se cuentan las que aún no entran.
import { paperGap, paperSum, type Id, type Minor, type PaperItem, type PaperMode } from '../../../core';
import type { SheetResult } from './sheet';

export interface Count {
  /** Lo que hay que comparar con el papel: lo ya guardado del lote que se completa más las filas listas. */
  sumMinor: Minor;
  /** De las filas listas de la hoja: lo que entró y lo que salió, sin lo que solo cambia de cuenta. */
  inMinor: Minor;
  outMinor: Minor;
  /** Lo que las transferencias mueven en la cuenta de la hoja: negativo si sale. */
  movedMinor: Minor;
  /** La suma es de un solo lado: se dice «suman» y no «queda». */
  oneSide: boolean;
  /** Líneas que entran en la suma, contando las ya guardadas. */
  counted: number;
  ready: number;
  /** Con monto, pero les falta algo. */
  lacks: number;
  /** Con algo escrito y sin monto. */
  noAmount: number;
  bad: number;
  asks: number;
}

/** La línea del papel que es una fila, si ya se sabe cuánto y a dónde. */
export function lineOf(r: SheetResult): PaperItem[] {
  if (r.minor === null) return [];
  if (r.kind !== 'transfer') return [{ kind: r.kind, accountId: r.accountId, amountMinor: r.minor }];
  return r.toId === null ? [] : [{ kind: 'transfer', fromAccountId: r.accountId, toAccountId: r.toId, amountMinor: r.minor }];
}

/** Las de las filas listas son las que entran en la suma. */
const itemsOf = (r: SheetResult): PaperItem[] => (r.state === 'ok' ? lineOf(r) : []);

/** Lo que unas filas cambian en la cuenta de la hoja, con su signo. */
export function changeOf(results: readonly SheetResult[], accountId: Id, line: (r: SheetResult) => PaperItem[] = itemsOf): Minor {
  const sum = paperSum(results.flatMap(line), accountId, 'net');
  return sum.inMinor - sum.outMinor;
}

export function countSheet(results: readonly SheetResult[], accountId: Id, mode: PaperMode = 'net', saved: readonly PaperItem[] = []): Count {
  const items = [...saved, ...results.flatMap(itemsOf)];
  const paper = paperSum(items, accountId, mode);
  const n = { ok: 0, lacks: 0, bad: 0, ask: 0, blank: 0 };
  let noAmount = 0;
  for (const r of results) {
    if (r.state === 'lacks' && r.minor === null) noAmount += 1;
    else n[r.state] += 1;
  }
  const of = (kind: SheetResult['kind']) => changeOf(results.filter((r) => r.kind === kind), accountId);
  return {
    sumMinor: paper.sumMinor, inMinor: of('income'), outMinor: 0 - of('expense'), movedMinor: of('transfer'),
    oneSide: paper.sense !== 'mixed' || mode !== 'net',
    counted: items.length, ready: n.ok, lacks: n.lacks, noAmount, bad: n.bad, asks: n.ask,
  };
}

/** Las que aún no están terminadas: ni entran en la suma ni se guardan. */
export const unfinished = (count: Count): number => count.lacks + count.noAmount + count.bad;

export interface Gap {
  /** `none`: no hay papel que comparar, o nada que sume. `pending`: da lo mismo, pero quedan filas sin terminar. */
  state: 'none' | 'over' | 'short' | 'pending' | 'square';
  minor: Minor;
}

export function gapOf(count: Count, paperMinor: Minor | null): Gap {
  if (paperMinor === null || count.counted === 0) return { state: 'none', minor: 0 };
  const gap = paperGap(count.sumMinor, paperMinor);
  if (gap.status !== 'balanced') return { state: gap.status === 'extra' ? 'over' : 'short', minor: gap.gapMinor };
  return { state: unfinished(count) + count.asks > 0 ? 'pending' : 'square', minor: 0 };
}

export interface Part {
  key: string;
  /** `null`: sin categoría. */
  optionId: Id | null;
  toId: Id | null;
  side: 'in' | 'out' | 'moved';
  /** Con el signo que tiene en la cuenta de la hoja. */
  minor: Minor;
  rowIds: string[];
}

/** De qué es lo que va, de más a menos en cada lado: por categoría lo que entró y lo que salió; por cuenta lo que se pasó. */
export function partsOf(results: readonly SheetResult[], accountId: Id, categoryId: Id | undefined): Part[] {
  const parts = new Map<string, { part: Omit<Part, 'minor' | 'rowIds'>; of: SheetResult[] }>();
  for (const r of results) {
    if (r.state !== 'ok' || r.minor === null) continue;
    const value = categoryId === undefined ? undefined : r.values[categoryId];
    const optionId = value?.type === 'list' ? value.optionId : null;
    const side = r.kind === 'income' ? 'in' : r.kind === 'expense' ? 'out' : 'moved';
    // La otra cuenta: a la que va o, si llega a la de la hoja, de la que viene.
    const other = side !== 'moved' ? null : r.toId === accountId ? r.accountId : r.toId;
    const key = `${side}:${other ?? optionId ?? ''}`;
    const found = parts.get(key) ?? { part: { key, optionId, toId: other, side }, of: [] };
    found.of.push(r);
    parts.set(key, found);
  }
  const order = { in: 0, out: 1, moved: 2 };
  return [...parts.values()]
    .map(({ part, of }): Part => ({ ...part, minor: changeOf(of, accountId), rowIds: of.map((r) => r.id) }))
    .sort((a, b) => order[a.side] - order[b.side] || Math.abs(b.minor) - Math.abs(a.minor));
}
