// Cerrar el mes con lista: agrupa en pasos lo que dice el registro (attention.closing). Qué falta y cuánto lo decide él.
import type { AttentionItem, AttentionKind, Id, IsoDate, Minor } from '../types';
import type { ClosingPreview, ClosingsService } from './closings';

export type CloseStepKey = 'papers' | 'banks' | 'cash' | 'categories' | 'receipts' | 'questions' | 'schedules' | 'signals' | 'taxes';
/** En el orden en que se hacen. */
const STEPS: ReadonlyArray<readonly [CloseStepKey, readonly AttentionKind[]]> = [
  ['papers', ['book_missing']],
  ['banks', ['account_unreconciled', 'statement_open']],
  ['cash', ['cash_uncounted']],
  ['schedules', ['schedule_due', 'schedule_held']],
  ['categories', ['movement_unclassified']],
  ['receipts', ['receipt_missing']],
  ['questions', ['question_open']],
  ['signals', ['signal']],
  ['taxes', ['filing_due']],
];
/** Pasos cuya suma dice algo: los que abren una lista de movimientos. */
const SUMS: ReadonlySet<CloseStepKey> = new Set(['categories', 'receipts']);

export interface CloseStep {
  key: CloseStepKey;
  done: boolean;
  count: number;
  /** Lo que suma la lista que abre. null: no abre movimientos. */
  amountMinor: Minor | null;
  items: AttentionItem[];
}
export interface MonthClose {
  fromDate: IsoDate | null;
  throughDate: IsoDate;
  preview: Omit<ClosingPreview, 'attention' | 'applies'>;
  /** Solo los que le tocan a este espacio, en el orden en que se hacen. */
  steps: CloseStep[];
  /** Pasos sin terminar. Cerrar se puede igual. */
  pending: number;
}
export interface MonthCloseService {
  /** Qué falta para cerrar hasta ese día. No escribe nada; cerrar es `closings.close`. */
  review(workspaceId: Id, throughDate: IsoDate): Promise<MonthClose>;
}

export function createMonthCloseService(closings: Pick<ClosingsService, 'preview'>): MonthCloseService {
  return {
    async review(workspaceId, throughDate) {
      const { attention, applies, ...preview } = await closings.preview(workspaceId, throughDate);
      const steps = STEPS.flatMap(([key, kinds]): CloseStep[] => {
        const items = attention.filter((i) => kinds.includes(i.kind));
        if (items.length === 0 && !kinds.some((k) => applies.includes(k))) return [];
        const amountMinor = SUMS.has(key) && items.length > 0 ? items.reduce((n, i) => n + (i.amountMinor ?? 0), 0) : null;
        return [{ key, done: items.length === 0, count: items.reduce((n, i) => n + i.count, 0), amountMinor, items }];
      });
      return { fromDate: preview.fromDate, throughDate, preview, steps, pending: steps.filter((s) => !s.done).length };
    },
  };
}
