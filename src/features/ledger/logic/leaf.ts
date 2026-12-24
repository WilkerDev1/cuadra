// La hoja de la libreta: los pocos que ya hay, en el orden en que se escribieron, y lo que se va escribiendo debajo.
import { parseQuickText, type IsoDate, type Minor, type QuickKind, type QuickTextContext, type TransactionRow } from '../../../core';
import { collapseTransfers, groupByDay, type RowItem } from './days';

export interface LeafLine {
  minor: Minor;
  kind: QuickKind;
}

/** Uno por renglón; `null` donde no hay monto, o hay varios y no está claro cuál. */
export function readLeaf(text: string, ctx: QuickTextContext): Array<LeafLine | null> {
  const lines: Array<LeafLine | null> = text.split('\n').map(() => null);
  const twice = new Set<number>();
  for (const { span, amountMinor, kind } of parseQuickText(text, ctx).drafts) {
    if (amountMinor === null) continue;
    const at = text.slice(0, span.start).split('\n').length - 1;
    if (lines[at] !== null) twice.add(at);
    lines[at] = { minor: amountMinor.value, kind: kind?.value ?? 'expense' };
  }
  return lines.map((line, i) => (twice.has(i) ? null : line));
}

export interface LeafDay {
  date: IsoDate;
  rows: RowItem[];
}

/** Por días y al derecho: lo último, abajo, justo encima del renglón en blanco. Hoy va siempre, y siempre al final. */
export function leafDays(rows: readonly TransactionRow[], today: IsoDate): LeafDay[] {
  const days = new Map<IsoDate, LeafDay>();
  for (const item of groupByDay(collapseTransfers(rows, undefined), { hasMore: false }).reverse()) {
    if (item.type !== 'row') continue;
    const { date } = item.row;
    const day = days.get(date) ?? { date, rows: [] };
    day.rows.push(item);
    days.set(date, day);
  }
  const now = days.get(today) ?? { date: today, rows: [] };
  days.delete(today);
  return [...days.values(), now];
}
