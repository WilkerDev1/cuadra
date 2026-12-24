// Lo que suman las filas y lo que falta para el papel. TODA la hoja pregunta aquí: cuando el núcleo traiga su cuenta del
// lote (plan/CAPTURA-NUCLEO.md), esto pasa a llamarla y nada más cambia.
import type { Id, Minor } from '../../../core';
import type { SheetResult } from './sheet';

/** Qué cuenta contra el papel: todo, o solo lo que entró o lo que salió. */
export type CountMode = 'all' | 'in' | 'out';

export interface Count {
  /** Lo que hay que comparar con el papel. */
  sumMinor: Minor;
  inMinor: Minor;
  outMinor: Minor;
  /** Lo que las transferencias mueven en la cuenta de la hoja: negativo si sale. No es un gasto ni una venta. */
  movedMinor: Minor;
  hasMoves: boolean;
  /** Todas las que cuentan son de un lado: la suma va sin signo. */
  oneSide: boolean;
  ready: number;
  lacks: number;
  bad: number;
  asks: number;
}

const toMinor = (v: bigint): Minor => {
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  return Number(v > max ? max : v < -max ? -max : v);
};

export function countSheet(results: readonly SheetResult[], accountId: Id, mode: CountMode = 'all'): Count {
  let into = 0n;
  let out = 0n;
  let moved = 0n;
  let hasMoves = false;
  const n = { ok: 0, lacks: 0, bad: 0, ask: 0, blank: 0 };
  for (const r of results) {
    n[r.state] += 1;
    if (r.state !== 'ok' || r.minor === null) continue;
    const minor = BigInt(r.minor);
    if (r.kind === 'income') into += minor;
    else if (r.kind === 'expense') out += minor;
    else {
      hasMoves = true;
      if (r.accountId === accountId) moved -= minor;
      if (r.toId === accountId) moved += minor;
    }
  }
  const oneSide = mode !== 'all' || (!hasMoves && (into === 0n || out === 0n));
  const sum = mode === 'in' ? into : mode === 'out' ? out : oneSide ? into + out : into - out + moved;
  return { sumMinor: toMinor(sum), inMinor: toMinor(into), outMinor: toMinor(out), movedMinor: toMinor(moved), hasMoves, oneSide, ready: n.ok, lacks: n.lacks, bad: n.bad, asks: n.ask };
}

export interface Gap {
  /** `none`: no hay papel que comparar, o nada escrito. `pending`: da lo mismo, pero quedan filas sin terminar. */
  state: 'none' | 'over' | 'short' | 'pending' | 'square';
  minor: Minor;
}

export function gapOf(count: Count, paperMinor: Minor | null): Gap {
  if (paperMinor === null || count.ready === 0) return { state: 'none', minor: 0 };
  const diff = count.sumMinor - paperMinor;
  if (diff !== 0) return { state: diff > 0 ? 'over' : 'short', minor: Math.abs(diff) };
  return { state: count.lacks + count.bad + count.asks > 0 ? 'pending' : 'square', minor: 0 };
}

/**
 * Cómo se dice al núcleo lo que suma el papel. Hoy el núcleo suma sin mirar el tipo de cada fila: solo se le da para
 * comparar cuando su suma y esta son la misma; si no, va apuntado en el lote sin que lo dé por descuadrado.
 */
export function paperOfBatch(count: Count, paperMinor: Minor | null, mode: CountMode): { controlTotalMinor?: Minor; controlMismatchAccepted?: boolean; meta?: Record<string, unknown> } {
  if (paperMinor === null) return {};
  const same = !count.hasMoves && count.sumMinor === count.inMinor + count.outMinor;
  return same ? { controlTotalMinor: paperMinor, controlMismatchAccepted: count.sumMinor !== paperMinor } : { meta: { paper: { totalMinor: paperMinor, sumMinor: count.sumMinor, mode } } };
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
  const parts = new Map<string, Part>();
  for (const r of results) {
    if (r.state !== 'ok' || r.minor === null) continue;
    const value = categoryId === undefined ? undefined : r.values[categoryId];
    const optionId = value?.type === 'list' ? value.optionId : null;
    const side = r.kind === 'income' ? 'in' : r.kind === 'expense' ? 'out' : 'moved';
    // La otra cuenta: a la que va o, si llega a la de la hoja, de la que viene.
    const other = side !== 'moved' ? null : r.toId === accountId ? r.accountId : r.toId;
    const signed = side === 'in' ? r.minor : side === 'out' ? -r.minor : r.accountId === accountId ? -r.minor : r.toId === accountId ? r.minor : 0;
    const key = `${side}:${other ?? optionId ?? ''}`;
    const part = parts.get(key) ?? { key, optionId, toId: other, side, minor: 0, rowIds: [] };
    part.minor += signed;
    part.rowIds.push(r.id);
    parts.set(key, part);
  }
  const order = { in: 0, out: 1, moved: 2 };
  return [...parts.values()].sort((a, b) => order[a.side] - order[b.side] || Math.abs(b.minor) - Math.abs(a.minor));
}
