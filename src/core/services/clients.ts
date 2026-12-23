// Cartera: los libros de los clientes, con lo que les falta y lo que vence antes. Todo se calcula; nada se guarda.
import { addDays, monthRange } from '../dates';
import type { Obligation } from '../fiscal/do/obligations';
import { isClientSql, isFiled, obligationsOfMonth, readFiled, readPending, readProfiles } from '../clients/pending';
import { shiftMonth } from '../fiscal/do/holidays';
import type { Id, IsoDate, Timestamp } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { DomainError } from '../errors';

/**
 * - waiting: faltan papeles. sorting: hay algo que ordenar aquí. asking: solo falta que conteste el cliente.
 * - ready: listo para presentar. filed: presentado. closed: mes cerrado.
 */
export type MonthStep = 'waiting' | 'sorting' | 'asking' | 'ready' | 'filed' | 'closed';
const STEP_ORDER: readonly MonthStep[] = ['waiting', 'sorting', 'asking', 'ready', 'filed', 'closed'];

export interface ClientRow {
  workspaceId: Id;
  name: string;
  color: string;
  step: MonthStep;
  /** Lo primero sin presentar, de ese mes en adelante. Puede haber vencido ya. null: sin perfil fiscal o todo al día. */
  next: Obligation | null;
  unclassified: number;
  receiptsMissing: number;
  openQuestions: number;
  unreconciled: number;
  /** Cajas sin contar. No retrasa el paso: contarlas es cosa del cliente y no hace falta para presentar. */
  uncounted: number;
  /** Solo en las copias: cuándo llegó el último libro. */
  bookReceivedAt: Timestamp | null;
  lastMovementDate: IsoDate | null;
}
export interface ClientsService {
  /** Los libros que son de clientes, por urgencia. Con menos de dos no hay cartera. `month`: 'AAAA-MM'. */
  portfolio(month: string): Promise<ClientRow[]>;
}

/** Hasta dónde se mira lo próximo: lo anual no pasa de un año. */
const LOOK_AHEAD = 13;

export const isDone = (step: MonthStep): boolean => step === 'filed' || step === 'closed';

export function createClientsService(deps: CoreDeps): ClientsService {
  return {
    async portfolio(month) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new DomainError('invalid_date', { month });
      const { from: first, to } = monthRange(month);
      return readTx(deps, async (tx) => {
        const spaces = await tx.all<{ id: Id; name: string; color: string; sort: number; closed: IsoDate | null; copy: string | null; last: IsoDate | null; any: 0 | 1 }>(
          `SELECT w.id, w.name, w.color, w.sort_order AS sort,
             (SELECT MAX(p.through_date) FROM period_closings p WHERE p.workspace_id = w.id AND p.reopened_at IS NULL) AS closed,
             (SELECT s.value ->> '$.receivedAt' FROM settings s WHERE s.scope_id = w.id AND s.key = 'review.copy') AS copy,
             (SELECT t.date FROM transactions t WHERE t.workspace_id = w.id AND t.status = 'active' ORDER BY t.date DESC LIMIT 1) AS last,
             EXISTS (SELECT 1 FROM transactions t WHERE t.workspace_id = w.id AND t.status = 'active' AND t.kind <> 'opening' AND t.date BETWEEN ? AND ?) AS any
           FROM workspaces w WHERE w.archived_at IS NULL AND ${isClientSql('w')} ORDER BY w.sort_order, w.id`,
          [first, to],
        );
        if (spaces.length === 0) return [];
        const ids = spaces.map((s) => s.id);
        const pending = await readPending(
          tx,
          deps.clock,
          // Lo mismo que cerraría la lista de cierre: desde el último cierre hasta el fin del mes.
          spaces.map((s) => ({ workspaceId: s.id, from: s.closed === null ? null : s.closed >= to ? first : addDays(s.closed, 1), to })),
        );
        const profiles = await readProfiles(tx, ids, to);
        const filed = await readFiled(tx, ids);
        const rows = spaces.map((s): ClientRow & { sort: number } => {
          const p = pending.get(s.id)!;
          const done = filed.get(s.id)!;
          const profile = profiles.get(s.id);
          let next: Obligation | null = null;
          for (let i = 0; profile !== undefined && next === null && i < LOOK_AHEAD; i += 1) {
            next = obligationsOfMonth(profile, shiftMonth(month, i)).find((o) => !isFiled(done, o)) ?? null;
          }
          const due = profile === undefined ? [] : obligationsOfMonth(profile, month);
          const closed = s.closed !== null && s.closed >= to;
          const waiting = Number(s.any) === 0 && !(s.copy !== null && s.copy.slice(0, 10) > to);
          const step: MonthStep = closed
            ? 'closed'
            : due.length > 0 && due.every((o) => isFiled(done, o))
              ? 'filed'
              : waiting
                ? 'waiting'
                : p.unclassified.count + p.receipts.count + p.unreconciled.length > 0
                  ? 'sorting'
                  : p.questions > 0
                    ? 'asking'
                    : 'ready';
          return {
            workspaceId: s.id, name: s.name, color: s.color, step, next, unclassified: p.unclassified.count, receiptsMissing: p.receipts.count, openQuestions: p.questions,
            unreconciled: p.unreconciled.length, uncounted: p.uncounted.length, bookReceivedAt: s.copy, lastMovementDate: s.last, sort: Number(s.sort),
          };
        });
        // Lo que vence antes, arriba; a igual fecha, lo que está más verde. Lo presentado o cerrado, al final.
        const dueOf = (r: ClientRow) => r.next?.dueDate ?? '9999';
        rows.sort(
          (a, b) =>
            Number(isDone(a.step)) - Number(isDone(b.step)) ||
            (dueOf(a) < dueOf(b) ? -1 : dueOf(a) > dueOf(b) ? 1 : 0) ||
            STEP_ORDER.indexOf(a.step) - STEP_ORDER.indexOf(b.step) ||
            a.sort - b.sort,
        );
        return rows.map(({ sort: _sort, ...r }) => r);
      });
    },
  };
}
