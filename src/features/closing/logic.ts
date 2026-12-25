// De lo que falta para cerrar a las filas que se hacen: cada una con su cosa, su botón y a dónde lleva. Sin React: se
// prueba en logic.test.ts. Las palabras de cada asunto son las de Pendientes (app/data/attention).
import type { AttentionItem, CloseStep, Id, IsoDate, MonthClose, Signal, SignalRule } from '../../core';
import { attentionLines, type AttentionLine, type Landing } from '../../app/data/attention';

export interface PendingLine {
  step: CloseStep['key'];
  line: AttentionLine;
}

/** Todo lo que falta, en el orden en que se hace. Las señales van aparte: se contestan una a una. */
export function pendingLines(review: Pick<MonthClose, 'steps'>, ws: Id, landing: Landing, today: IsoDate, minorDigits: number): PendingLine[] {
  return review.steps
    .filter((s) => !s.done && s.key !== 'signals')
    .flatMap((s) => attentionLines(ws, s.items, landing, today, minorDigits).map((line) => ({ step: s.key, line })));
}

/** Qué dice el botón de una fila y a dónde va. `post`: se anota aquí mismo, sin salir. */
export interface LineAction {
  /** Clave de `closing.do.*`; `null`: la palabra que ya trae la línea. */
  word: 'reconcile' | 'count' | 'classify' | 'import' | null;
  href: string;
  post: boolean;
}

export function lineAction(line: AttentionLine, ws: Id): LineAction {
  // Con varias en una sola línea no hay un formulario que abrir: se abre la lista.
  const ref = line.items.length === 1 ? line.items[0]?.ref : null;
  if (line.kind === 'account_unreconciled' && ref?.type === 'account') return { word: 'reconcile', href: `/e/${ws}/cuentas/${ref.id}/conciliar`, post: false };
  if (line.kind === 'cash_uncounted' && ref?.type === 'account') return { word: 'count', href: `/e/${ws}/cuentas/${ref.id}/contar`, post: false };
  if (line.kind === 'movement_unclassified') return { word: 'classify', href: line.href, post: false };
  if (line.kind === 'book_missing') return { word: 'import', href: line.href, post: false };
  return { word: null, href: line.step.href, post: line.step.does === 'post' };
}

/** Las señales que faltan por contestar, con lo que hace falta para decirlas. */
export function pendingSignals(review: Pick<MonthClose, 'steps'>): (Pick<Signal, 'key' | 'rule' | 'facts'> & { item: AttentionItem })[] {
  const step = review.steps.find((s) => s.key === 'signals');
  return (step?.items ?? []).map((item) => ({ key: item.ref?.id ?? item.key, rule: item.facts['rule'] as SignalRule, facts: item.facts as Signal['facts'], item }));
}

/** Lo que queda por hacer, para la nota del cierre: cuántas cosas son. */
export const pendingCount = (lines: readonly PendingLine[], signals: number): number => lines.length + (signals > 0 ? 1 : 0);

/** Los pasos que hablan de cosas con nombre: cuentas, cajas y fijos. */
const NAMED: ReadonlySet<CloseStep['key']> = new Set(['banks', 'cash', 'schedules']);

/** Nombres de lo que falta («Popular y BHD»), sin repetir. Vacío en los pasos que solo se cuentan. */
export function stepNames(step: CloseStep): string[] {
  if (!NAMED.has(step.key)) return [];
  return [...new Set(step.items.flatMap((i) => i.facts['name'] ?? i.facts['description'] ?? []).map(String))];
}

/** ¿Es el último día de su mes? Entonces el cierre se llama por el mes; si no, por el día. */
export function isMonthEnd(iso: string): boolean {
  const next = new Date(`${iso}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCDate() === 1;
}
