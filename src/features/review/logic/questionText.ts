// Las preguntas como texto para mandar por mensaje a quien no tiene Cuadra. La respuesta se pega luego en la pregunta.
import { Money, type Currency, type Question } from '../../../core';
import { getLocale } from '../../../i18n/format';

export interface QuestionTextCtx {
  date: (iso: string) => string;
  /** Las cifras van a la vista aunque la pantalla las esconda: es lo que se entrega. */
  currency: Currency;
  /** «y 5 más» */
  more: (n: number) => string;
  untitled: string;
}

/** Más movimientos que estos en una pregunta no se leen en un mensaje. */
const SHOWN = 5;

/** `1. 12 dic 2026, RD$4,500.00, «Transferencia J. P.»: ¿De qué fue esto?` */
export function questionsText(title: string, questions: readonly Question[], ctx: QuestionTextCtx): string {
  const movement = (m: Question['movements'][number]) => `${ctx.date(m.date)}, ${Money.format(m.amountMinor, { locale: getLocale(), currency: ctx.currency })}, «${m.description.trim() || ctx.untitled}»`;
  const lines = questions.map((q, i) => {
    const [first, ...rest] = q.movements;
    if (first === undefined) return `${i + 1}. ${q.text}`;
    if (rest.length === 0) return `${i + 1}. ${movement(first)}: ${q.text}`;
    const left = q.movements.length - SHOWN;
    return [`${i + 1}. ${q.text}`, ...q.movements.slice(0, SHOWN).map((m) => `   ${movement(m)}`), ...(left > 0 ? [`   ${ctx.more(left)}`] : [])].join('\n');
  });
  return [title, ...lines].join('\n\n');
}
