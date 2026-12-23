// De qué es cada asunto, antes de leerlo: una persona por su inicial; lo demás, por su icono, el mismo que en su pantalla.
import { BookLock, CircleDashed, Copy, CreditCard, FileCheck2, FileText, Handshake, Layers, MessageCircleQuestion, PiggyBank, Repeat, Save, Scale, TrendingDown, Wallet, type LucideIcon } from 'lucide-react';
import type { AttentionLine } from '../../../app/data/attention';
import type { AttentionKind } from '../../../core';
import { PersonMark, TintMark, type Tint } from '../../../ui';

const LOOK: Partial<Record<AttentionKind, { icon: LucideIcon; tint: Tint }>> = {
  schedule_due: { icon: Repeat, tint: 4 },
  schedule_held: { icon: Repeat, tint: 4 },
  debt_due: { icon: Handshake, tint: 5 },
  invoice_overdue: { icon: FileText, tint: 5 },
  card_due: { icon: CreditCard, tint: 7 },
  filing_due: { icon: FileCheck2, tint: 3 },
  account_negative: { icon: Wallet, tint: 2 },
  question_open: { icon: MessageCircleQuestion, tint: 2 },
  forecast_short: { icon: TrendingDown, tint: 7 },
  goal_over_balance: { icon: PiggyBank, tint: 1 },
  statement_open: { icon: Scale, tint: 8 },
  batch_unbalanced: { icon: Layers, tint: 8 },
  duplicate: { icon: Copy, tint: 8 },
  period_open: { icon: BookLock, tint: 8 },
  backup_overdue: { icon: Save, tint: 8 },
};
const OTHER = { icon: CircleDashed, tint: 8 } as const;

/** Sin color: una tarea del libro que puede esperar. */
export function PendingIcon({ kind }: { kind: AttentionKind }) {
  const { icon: Icon } = LOOK[kind] ?? OTHER;
  return <span className="pend-icon"><Icon aria-hidden="true" /></span>;
}

export function PendingMark({ line, large = false }: { line: Pick<AttentionLine, 'kind' | 'who'>; large?: boolean }) {
  if (line.who !== null) return <PersonMark id={line.who.id} name={line.who.name} {...(large ? { size: 'lg' } : {})} />;
  return <TintMark {...(LOOK[line.kind] ?? OTHER)} {...(large ? { size: '3.5rem' } : {})} />;
}
