// Cerrar el mes con lista: qué falta, dónde se resuelve y cuánto suma. Avisa y nunca impide.
//
// Los pasos salen de `AttentionSource.closing`, que es la forma que tendrá `attention.closing()` (docs/ARCHITECTURE.md
// 3.12). Mientras ese servicio no esté, la fuente es la de este archivo; cambiarla no toca ni los pasos ni la pantalla.
import { monthKey } from '../dates';
import type { ObligationKey } from '../fiscal/do/obligations';
import { isFiled, obligationsOfMonth, readFiled, readPending, readProfiles, receiptsMissing } from '../clients/pending';
import { requireWorkspace } from './workspaces';
import { readTx, type CoreDeps } from '../uow';
import type { Id, IsoDate, Minor, TxFilter } from '../types';
import type { ClosingPreview, ClosingsService } from './closings';

export type AttentionKind =
  | 'book_missing' | 'account_unreconciled' | 'cash_uncounted' | 'movement_unclassified' | 'receipt_missing'
  | 'question_open' | 'schedule_due' | 'signal' | 'filing_due';

export interface AttentionItem {
  /** Estable: `${kind}:${id}`. */
  key: string;
  kind: AttentionKind;
  /** 1, o cuántos agrupa. */
  count: number;
  /** Suma con signo de lo que agrupa. null: no es dinero. */
  amountMinor: Minor | null;
  date: IsoDate | null;
  /** Lo que hay que abrir: lo que se cuenta aquí es exactamente lo que sale allí. */
  target:
    | { to: 'movements'; filter: TxFilter }
    | { to: 'movements_of'; ids: Id[] }
    | { to: 'account'; id: Id }
    | { to: 'schedule'; id: Id }
    | { to: 'signals' }
    | { to: 'questions' }
    | { to: 'taxes'; obligation: ObligationKey; period: string }
    | { to: 'import' };
  /** Lo que la interfaz necesita para escribir la frase. */
  facts: Record<string, string | number>;
}
export interface AttentionSource {
  /** Solo lo que falta. `applies`: qué clases tienen sentido en este espacio, falte algo o no. */
  closing(workspaceId: Id, period: { from: IsoDate | null; to: IsoDate }): Promise<{ items: AttentionItem[]; applies: ReadonlySet<AttentionKind> }>;
}

export type CloseStepKey = 'papers' | 'banks' | 'cash' | 'categories' | 'receipts' | 'questions' | 'schedules' | 'signals' | 'taxes';
const STEPS: ReadonlyArray<readonly [CloseStepKey, AttentionKind]> = [
  ['papers', 'book_missing'],
  ['banks', 'account_unreconciled'],
  ['cash', 'cash_uncounted'],
  ['schedules', 'schedule_due'],
  ['categories', 'movement_unclassified'],
  ['receipts', 'receipt_missing'],
  ['questions', 'question_open'],
  ['signals', 'signal'],
  ['taxes', 'filing_due'],
];

export interface CloseStep {
  key: CloseStepKey;
  done: boolean;
  count: number;
  amountMinor: Minor | null;
  items: AttentionItem[];
}
export interface MonthClose {
  fromDate: IsoDate | null;
  throughDate: IsoDate;
  preview: Omit<ClosingPreview, 'attention'>;
  /** Solo los que le tocan a este espacio, en el orden en que se hacen. */
  steps: CloseStep[];
  /** Pasos sin terminar. Cerrar se puede igual. */
  pending: number;
}
export interface MonthCloseService {
  /** Qué falta para cerrar hasta ese día. No escribe nada; cerrar es `closings.close`. */
  review(workspaceId: Id, throughDate: IsoDate): Promise<MonthClose>;
}

const sumOf = (items: readonly AttentionItem[]): Minor | null => {
  const amounts = items.flatMap((i) => (i.amountMinor === null ? [] : [i.amountMinor]));
  return amounts.length === 0 ? null : amounts.reduce((a, b) => a + b, 0);
};

export function createMonthCloseService(deps: CoreDeps, closings: Pick<ClosingsService, 'preview'>, source?: AttentionSource): MonthCloseService {
  return {
    async review(workspaceId, throughDate) {
      const { attention, ...preview } = await closings.preview(workspaceId, throughDate);
      const from = preview.fromDate;
      const { items, applies } = await (source ?? provisional(deps, attention)).closing(workspaceId, { from, to: throughDate });
      const steps = STEPS.flatMap(([key, kind]): CloseStep[] => {
        const own = items.filter((i) => i.kind === kind);
        if (own.length === 0 && !applies.has(kind)) return [];
        return [{ key, done: own.length === 0, count: own.reduce((n, i) => n + i.count, 0), amountMinor: sumOf(own), items: own }];
      });
      return { fromDate: from, throughDate, preview, steps, pending: steps.filter((s) => !s.done).length };
    },
  };
}

/** Fuente provisional: `closings.preview` más lo profesional. La sustituye `services/attention.ts`. */
function provisional(deps: CoreDeps, known: ClosingPreview['attention']): AttentionSource {
  return {
    closing: (workspaceId, { from, to }) =>
      readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const month = monthKey(to);
        const pending = (await readPending(tx, [{ workspaceId, from, to }])).get(workspaceId)!;
        const profile = (await readProfiles(tx, [workspaceId], to)).get(workspaceId);
        const filed = (await readFiled(tx, [workspaceId])).get(workspaceId)!;
        const has = await tx.get<{ month: number; cash: number; bank: number; taxed: number; asked: number; schedules: number }>(
          `SELECT EXISTS (SELECT 1 FROM transactions WHERE workspace_id = :ws AND status = 'active' AND kind <> 'opening' AND date BETWEEN :first AND :to) AS month,
             EXISTS (SELECT 1 FROM cash_counts WHERE workspace_id = :ws) AS cash,
             EXISTS (SELECT 1 FROM statements WHERE workspace_id = :ws AND status = 'done') AS bank,
             EXISTS (SELECT 1 FROM transaction_taxes x JOIN taxes k ON k.id = x.tax_id WHERE k.workspace_id = :ws) AS taxed,
             EXISTS (SELECT 1 FROM questions WHERE workspace_id = :ws AND closed_at IS NULL) AS asked,
             EXISTS (SELECT 1 FROM schedules WHERE workspace_id = :ws AND ended_at IS NULL) AS schedules`,
          { ws: workspaceId, first: `${month}-01`, to },
        );
        const items: AttentionItem[] = [];
        const add = (kind: AttentionKind, id: string, item: Omit<AttentionItem, 'key' | 'kind'>) => items.push({ key: `${kind}:${id}`, kind, ...item });
        if (Number(has!.month) === 0) add('book_missing', month, { count: 1, amountMinor: null, date: to, target: { to: 'import' }, facts: { month } });
        for (const a of pending.unreconciled) {
          add('account_unreconciled', a.accountId, { count: 1, amountMinor: null, date: a.lastThrough, target: { to: 'account', id: a.accountId }, facts: { name: a.name } });
        }
        for (const a of known.uncountedAccounts) {
          add('cash_uncounted', a.accountId, { count: 1, amountMinor: null, date: a.lastCountDate, target: { to: 'account', id: a.accountId }, facts: { name: a.name } });
        }
        for (const s of known.schedules) {
          add('schedule_due', `${s.scheduleId}:${s.dueDate ?? ''}`, { count: 1, amountMinor: null, date: s.dueDate, target: { to: 'schedule', id: s.scheduleId }, facts: { name: s.description } });
        }
        const loose = pending.unclassified;
        if (loose.count > 0) {
          const filter: TxFilter = {
            period: { ...(from === null ? {} : { from }), to }, kinds: ['income', 'expense'], fields: [{ fieldId: pending.categoryFieldId!, op: 'empty' }],
          };
          add('movement_unclassified', month, {
            count: loose.count, amountMinor: loose.inMinor - loose.outMinor, date: null, target: { to: 'movements', filter }, facts: { inMinor: loose.inMinor, outMinor: loose.outMinor },
          });
        }
        if (pending.receipts.count > 0) {
          const ids = await receiptsMissing(tx, { workspaceId, from, to });
          add('receipt_missing', month, { count: pending.receipts.count, amountMinor: -pending.receipts.totalMinor, date: null, target: { to: 'movements_of', ids }, facts: {} });
        }
        if (pending.questions > 0) add('question_open', workspaceId, { count: pending.questions, amountMinor: null, date: null, target: { to: 'questions' }, facts: {} });
        if (known.signals.length > 0) add('signal', month, { count: known.signals.length, amountMinor: null, date: null, target: { to: 'signals' }, facts: {} });
        const obligations = profile === undefined ? [] : obligationsOfMonth(profile, month);
        for (const o of obligations) {
          if (isFiled(filed, o)) continue;
          add('filing_due', `${o.key}:${o.period}`, {
            count: 1, amountMinor: null, date: o.dueDate, target: { to: 'taxes', obligation: o.key, period: o.period }, facts: { obligation: o.key, period: o.period, confirmed: o.confirmed ? 1 : 0 },
          });
        }
        const applies = new Set<AttentionKind>(['book_missing', 'signal']);
        if (Number(has!.bank) === 1) applies.add('account_unreconciled');
        if (Number(has!.cash) === 1) applies.add('cash_uncounted');
        if (Number(has!.schedules) === 1) applies.add('schedule_due');
        if (pending.categoryFieldId !== null) applies.add('movement_unclassified');
        if (Number(has!.taxed) === 1) applies.add('receipt_missing');
        if (Number(has!.asked) === 1) applies.add('question_open');
        if (obligations.length > 0) applies.add('filing_due');
        return { items, applies };
      }),
  };
}
