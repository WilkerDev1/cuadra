// La diferencia de una conciliación y qué la explica. Puro y exacto: las partes suman siempre la diferencia.
import type { Id, Minor } from '../types';

export interface BalanceInput {
  /** Según el banco. */
  openingMinor: Minor | null;
  closingMinor: Minor;
  /** Lo conciliado en las terminadas de esta cuenta. */
  beforeMinor: Minor;
  /** Lo marcado en esta sin línea del banco. */
  marked: ReadonlyArray<{ id: Id; amountMinor: Minor }>;
  /** Suma ya calculada de `marked` activos (cuando solo se cargaron candidatos a pista). */
  markedMinor?: Minor;
  lines: ReadonlyArray<{ id: Id; amountMinor: Minor; state: LineState; matchedMinor: Minor }>;
  /** Los que se podrían marcar. */
  free: ReadonlyArray<{ id: Id; amountMinor: Minor }>;
}
/** differs: tiene pareja, pero le cambiaron el monto después. */
export type LineState = 'pending' | 'matched' | 'differs' | 'ignored';

/**
 *   lines_pending   líneas del banco sin pareja
 *   lines_ignored   líneas que se dejaron fuera a propósito
 *   amounts_differ  parejas en las que cambió el monto anotado
 *   opening_gap     el banco empieza con un saldo y lo conciliado hasta ahí da otro
 *   file_gap        el propio archivo no cuadra: su saldo inicial más sus líneas no da su saldo final
 *   unmarked        a mano: lo que falta por marcar
 */
export type DifferencePartCode = 'lines_pending' | 'lines_ignored' | 'amounts_differ' | 'opening_gap' | 'file_gap' | 'unmarked';
export interface DifferencePart {
  code: DifferencePartCode;
  amountMinor: Minor;
  /** Líneas que la forman, si son líneas. */
  count: number;
}
/** Un movimiento que por sí solo explica la diferencia: basta marcarlo, quitarle la marca, o está al revés. */
export interface DifferenceHint {
  code: 'mark' | 'unmark' | 'opposite';
  transactionId: Id;
}
export interface StatementBalance {
  closingMinor: Minor;
  reconciledMinor: Minor;
  /** Saldo del banco menos lo conciliado. */
  differenceMinor: Minor;
  parts: DifferencePart[];
  hints: DifferenceHint[];
}

const sum = (list: ReadonlyArray<{ amountMinor: Minor }>): Minor => list.reduce((t, x) => t + x.amountMinor, 0);

export function balanceOf(input: BalanceInput): StatementBalance {
  const { lines, marked, closingMinor } = input;
  const matched = lines.reduce((t, l) => t + l.matchedMinor, 0);
  const manual = input.markedMinor ?? sum(marked);
  const reconciledMinor = input.beforeMinor + matched + manual;
  const differenceMinor = closingMinor - reconciledMinor;
  const parts: DifferencePart[] = [];
  const add = (code: DifferencePartCode, amountMinor: Minor, count = 0) => {
    if (amountMinor !== 0 || count > 0) parts.push({ code, amountMinor, count });
  };
  const of = (state: LineState) => lines.filter((l) => l.state === state);
  if (lines.length === 0) add('unmarked', differenceMinor);
  else {
    const opening = input.openingMinor ?? closingMinor - sum(lines);
    const paired = [...of('matched'), ...of('differs')];
    add('lines_pending', sum(of('pending')) - of('pending').reduce((t, l) => t + l.matchedMinor, 0), of('pending').length);
    add('lines_ignored', sum(of('ignored')), of('ignored').length);
    add('amounts_differ', sum(paired) - paired.reduce((t, l) => t + l.matchedMinor, 0), of('differs').length);
    add('opening_gap', opening - input.beforeMinor - manual);
    add('file_gap', closingMinor - opening - sum(lines));
  }
  const hints: DifferenceHint[] = [];
  if (differenceMinor !== 0) {
    const hint = (code: DifferenceHint['code'], list: BalanceInput['free'], amount: Minor) => {
      // Más de tres que servirían no son una pista.
      const found = list.filter((x) => x.amountMinor === amount);
      if (found.length <= 3) hints.push(...found.map((x) => ({ code, transactionId: x.id })));
    };
    hint('mark', input.free, differenceMinor);
    hint('unmark', marked, -differenceMinor);
    if (differenceMinor % 2 === 0) hint('opposite', marked, -differenceMinor / 2);
  }
  return { closingMinor, reconciledMinor, differenceMinor, parts, hints };
}
