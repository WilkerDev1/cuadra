// Gastos hormiga sobre el libro (la regla está en core/small-spend.ts). Se leen solo las compras pequeñas de las fechas que
// hacen falta: el tope sale de sumar los meses en SQL, sin traer el libro.
import { periodKeySql } from '../dates';
import { DomainError } from '../errors';
import { Money } from '../money';
import { capFrom, smallSpend, smallSpendWindow, type SmallGroup, type SmallSpend } from '../small-spend';
import type { Id, IsoDate, Minor } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { receiptHeadSql, receiptMinorSql } from './receipts';
import { createSettingsService } from './settings';
import { spaceClock } from './space-clock';
import { assertDate } from './validation';
import { requireWorkspace } from './workspaces';

export interface SmallMovement {
  id: Id;
  date: IsoDate;
  description: string;
  amountMinor: Minor;
  accountId: Id;
}
export interface SmallSpendView extends Omit<SmallSpend, 'groups'> {
  groups: Array<SmallGroup & { movements: SmallMovement[] }>;
}
export interface SmallSpendService {
  get(workspaceId: Id, range: { from: IsoDate; to: IsoDate }, opts?: { limit?: number }): Promise<SmallSpendView>;
  /** Hasta cuánto es pequeño. null: el que sale de lo que gasta cada quien. */
  setCap(workspaceId: Id, capMinor: Minor | null): Promise<void>;
}

export function createSmallSpendService(deps: CoreDeps): SmallSpendService {
  const settings = createSettingsService(deps);
  return {
    async get(workspaceId, range, opts = {}) {
      assertDate(range.from, { field: 'from' });
      assertDate(range.to, { field: 'to' });
      const own = await settings.getWs(workspaceId, 'smallSpend.capMinor');
      return readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const today = deps.clock.today();
        const { rules } = await spaceClock(tx, deps.clock, workspaceId);
        // Cuenta por cuenta sale entero del índice (tx_ws_book), como los saldos: sin él abre cada movimiento del libro.
        const months = await tx.all<{ month: string; total: number; first: string }>(
          `SELECT ${periodKeySql('t.date', 'month', rules)} AS month, SUM(t.amount_minor) AS total, MIN(t.date) AS first
           FROM accounts a CROSS JOIN transactions t ON t.workspace_id = a.workspace_id AND t.account_id = a.id
           WHERE a.workspace_id = ? AND t.status = 'active' AND t.kind = 'expense' AND t.date <= ? GROUP BY 1 ORDER BY 1`,
          [workspaceId, today],
        );
        const stats = { first: months[0]?.first ?? null, months: months.map((m) => ({ month: m.month, totalMinor: Number(m.total) })) };
        const capMinor = own ?? capFrom(stats, today, rules);
        const window = smallSpendWindow(range, today, rules);
        const rows =
          capMinor === null
            ? []
            : await tx.all<{ id: string; date: string; description: string; amount: number; account_id: string; category: string | null }>(
                `SELECT t.id, t.date, t.description, t.amount_minor AS amount, t.account_id,
                   (SELECT v.value_option_id FROM fields f CROSS JOIN transaction_field_values v ON v.transaction_id = t.id AND v.field_id = f.id WHERE f.workspace_id = t.workspace_id AND f.role = 'category' LIMIT 1) AS category
                 FROM transactions t LEFT JOIN transaction_groups g ON g.transaction_id = t.id
                 WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind = 'expense' AND t.date BETWEEN ? AND ? AND t.amount_minor BETWEEN 1 AND ?
                   AND (g.group_id IS NULL OR (${receiptHeadSql('t')} AND ${receiptMinorSql('t')} <= ?))
                   AND NOT EXISTS (SELECT 1 FROM schedule_occurrences o WHERE o.transaction_id = t.id)`,
                [workspaceId, window.from, window.to, capMinor, capMinor],
              );
        const transactions = rows.map((r) => ({ id: r.id, date: r.date, amountMinor: Number(r.amount), description: r.description, categoryId: r.category, accountId: r.account_id }));
        const byId = new Map(transactions.map((t) => [t.id, t]));
        const result = smallSpend({ transactions, range, today, capMinor: own, stats, rules, ...(opts.limit === undefined ? {} : { limit: opts.limit }) });
        return {
          ...result,
          groups: result.groups.map((g) => ({
            ...g,
            movements: g.transactionIds.map((id) => {
              const { categoryId: _c, ...movement } = byId.get(id)!;
              return movement;
            }),
          })),
        };
      });
    },
    async setCap(workspaceId, capMinor) {
      if (capMinor !== null && (!Money.isValidAmount(capMinor) || capMinor === 0)) throw new DomainError('invalid_amount', { amount: capMinor });
      await settings.setWs(workspaceId, 'smallSpend.capMinor', capMinor);
    },
  };
}
