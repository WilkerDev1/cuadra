// De qué es cada asunto, antes de leerlo: una persona por su inicial; lo demás, por su icono, el mismo que en su pantalla.
import { Copy, CreditCard, Inbox, Save, TrendingDown } from 'lucide-react';
import type { AttentionLine } from '../../../app/data/attention';
import { thingMark, type ThingMark } from '../../../app/registry/marks';
import type { AgendaItem, AttentionKind } from '../../../core';
import { PersonMark, TintMark } from '../../../ui';

/** De qué cosa va cada asunto. Lo que no es de ninguna trae lo suyo. */
const LOOK: Partial<Record<AttentionKind, ThingMark>> = {
  schedule_due: thingMark('schedule'),
  schedule_held: thingMark('schedule'),
  debt_due: thingMark('debt'),
  invoice_overdue: thingMark('invoice'),
  card_due: { icon: CreditCard, tint: 7 },
  filing_due: thingMark('filing'),
  account_negative: thingMark('account'),
  question_open: thingMark('question'),
  proposal_waiting: { icon: Inbox, tint: 7 },
  forecast_short: { icon: TrendingDown, tint: 7 },
  goal_over_balance: thingMark('goal'),
  statement_open: thingMark('statement'),
  batch_unbalanced: thingMark('batch'),
  duplicate: { icon: Copy, tint: 8 },
  period_open: thingMark('closing'),
  backup_overdue: { icon: Save, tint: 8 },
};
const OTHER = thingMark('');

/** La misma marca para una fecha que aún no pide nada: de dónde sale. */
const SOURCE: Record<AgendaItem['source'], ThingMark> = {
  schedule: thingMark('schedule'),
  bonus: thingMark('schedule'),
  debt: thingMark('debt'),
  invoice: thingMark('invoice'),
  transaction: thingMark('transaction'),
  card: LOOK.card_due!,
};
export const SourceMark = ({ source }: { source: AgendaItem['source'] }) => <TintMark {...SOURCE[source]} />;

/** Sin color: una tarea del libro que puede esperar. */
export function PendingIcon({ kind }: { kind: AttentionKind }) {
  const { icon: Icon } = LOOK[kind] ?? OTHER;
  return <span className="pend-icon"><Icon aria-hidden="true" /></span>;
}

export function PendingMark({ line, large = false }: { line: Pick<AttentionLine, 'kind' | 'who'>; large?: boolean }) {
  if (line.who !== null) return <PersonMark id={line.who.id} name={line.who.name} {...(large ? { size: 'lg' } : {})} />;
  return <TintMark {...(LOOK[line.kind] ?? OTHER)} {...(large ? { size: '3.5rem' } : {})} />;
}
