// Lo que Cierres lee. El repaso del mes mira casi todo lo que puede quedar pendiente.
import { CLOSING_TABLES, def, LINKED_TABLES, tablesOf, TX_TABLES } from '../../app/data/queryDefs';
import type { Id, IsoDate } from '../../core';

export const closingDefs = {
  /** El año mes a mes. `year` null: el del mes que toca cerrar. */
  year: (ws: Id, year: number | null) => def(['closings.year', ws, year], ['period_closings', 'transactions', 'accounts', 'workspaces'], (c) => c.closings.year(ws, year ?? undefined)),
  list: (ws: Id) => def(['closings.list', ws], CLOSING_TABLES, (c) => c.closings.list(ws)),
  get: (ws: Id, id: Id) => def(['closings.get', ws, id], CLOSING_TABLES, (c) => c.closings.get(id)),
  /** `through` null: todavía no se sabe hasta cuándo (la consulta va apagada). */
  review: (ws: Id, through: IsoDate | null) =>
    def(
      ['monthClose.review', ws, through],
      tablesOf(TX_TABLES, LINKED_TABLES, 'option_fiscal', 'audit_log', 'period_closings', 'questions', 'signal_reviews', 'schedules', 'schedule_field_values', 'filings', 'fiscal_profiles', 'debts', 'debt_entry_taxes', 'invoices'),
      (c) => c.monthClose.review(ws, through!),
    ),
};
