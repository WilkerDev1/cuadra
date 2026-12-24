// Cómo se coloca lo pendiente. Sin React: qué va primero, qué va en cada grupo, qué puede esperar y qué se acaba de resolver.
import type { AttentionGroup, AttentionLine } from '../../../app/data/attention';

export type Side = 'in' | 'out';

export interface Arranged {
  /** Lo primero que hay que hacer: va solo, arriba. */
  first: AttentionLine | null;
  /** El resto de lo que tiene su día, por cuándo toca. `all` incluye lo primero, si es del mismo grupo. */
  groups: { id: AttentionGroup; rows: AttentionLine[]; all: AttentionLine[] }[];
  /** Lo que no apura: tareas del libro, sin día. */
  chores: AttentionLine[];
}

/** Con `side`, solo lo que hay por cobrar o por pagar. El libro dañado no entra: lo dice el marco, en todas las pantallas. */
export function arrange(lines: readonly AttentionLine[], side: Side | null): Arranged {
  const seen = lines.filter((l) => l.group !== 'first' && (side === null || l.side === side));
  const dated = seen.filter((l) => l.group !== 'whenever');
  const first = dated[0] ?? null;
  const groups = (['late', 'today', 'soon'] as const).map((id) => {
    const all = dated.filter((l) => l.group === id);
    return { id, all, rows: all.filter((l) => l !== first) };
  });
  return { first, groups: groups.filter((g) => g.rows.length > 0), chores: seen.filter((l) => l.group === 'whenever') };
}

/** Un lado se suma arriba cuando son varias cosas: con una sola, su cifra ya está a la vista. */
export const isWorthTotalling = (lines: readonly AttentionLine[]): boolean => (['in', 'out'] as const).some((side) => lines.filter((l) => l.side === side && l.minor !== null).length > 1);

/**
 * Los cambios que son contestar: anotar, cobrar, pagar, enlazar, cerrar, contar, conciliar, revisar, presentar y respaldar.
 * Lo demás que quita una fila (omitir, cambiar la fecha, perdonar, anular, terminar el fijo) no es haberlo hecho.
 * Por servicio y función, no como `servicio.función`: eso es un motivo, no una llamada (`test/convergence.test.ts`).
 */
const ANSWERS: Readonly<Record<string, readonly string[]>> = {
  schedules: ['post', 'postMany', 'link', 'runDue'],
  transactions: ['create', 'createMany', 'createSplit'],
  batches: ['capture', 'save'],
  share: ['split'],
  transferTax: ['pay'],
  debts: ['addPayment'],
  invoices: ['collect', 'applyPayment'],
  closings: ['close'],
  reconciliation: ['finish'],
  cash: ['count'],
  questions: ['answer', 'close'],
  signals: ['review'],
  vouchers: ['attach'],
  attachments: ['add'],
  filings: ['file'],
  backup: ['markVerified'],
};
export const isAnswer = (reason: string): boolean => {
  const [service = '', change = ''] = reason.split('.');
  return ANSWERS[service]?.includes(change) ?? false;
};

/** Lo que estaba y ya no pide nada. Lo pospuesto no cuenta, ni un grupo que se separa al bajar de cuántos junta. */
export function resolvedBetween(before: readonly AttentionLine[], now: readonly AttentionLine[], later: readonly AttentionLine[]): AttentionLine[] {
  const left = new Set([...now, ...later].flatMap((l) => l.items.map((it) => it.key)));
  return before.filter((l) => l.items.every((it) => !left.has(it.key)));
}

/** Lo resuelto, en el sitio que tenía: detrás de la línea que llevaba delante. */
export function inPlace(now: readonly AttentionLine[], done: readonly AttentionLine[], before: readonly AttentionLine[]): AttentionLine[] {
  const out = [...now];
  for (const line of done) {
    const ahead = before.slice(0, before.findIndex((l) => l.id === line.id)).reverse();
    const near = ahead.find((l) => out.some((x) => x.id === l.id));
    out.splice(near === undefined ? 0 : out.findIndex((x) => x.id === near.id) + 1, 0, line);
  }
  return out;
}

/** Lo que se ve: lo que sigue pendiente y, en su sitio, lo que se está despidiendo. */
export interface Shown {
  lines: readonly AttentionLine[];
  done: readonly AttentionLine[];
}

/**
 * Se va lo que se despedía en `asked`. La animación cambia la lista un momento después de pedirlo: si en ese hueco
 * llegó otra (se pospuso algo, entró un pago), manda la nueva, y la de antes no trae de vuelta lo que ya no está.
 */
export function sendOff(shown: Shown, asked: Shown): Shown {
  return shown === asked ? { lines: shown.lines.filter((l) => !shown.done.includes(l)), done: [] } : shown;
}
