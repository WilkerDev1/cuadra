// Lo que Cierres lee. El repaso del mes mira casi todo lo que puede quedar pendiente.
import { def } from '../../app/data/queryDefs';
import type { Id, IsoDate } from '../../core';

export const closingDefs = {
  list: (ws: Id) => def(['closings.list', ws], ['period_closings'], (c) => c.closings.list(ws)),
  /** `through` null: todavía no se sabe hasta cuándo (la consulta va apagada). */
  review: (ws: Id, through: IsoDate | null) =>
    def(
      ['monthClose.review', ws, through],
      ['audit_log', 'transactions', 'questions', 'period_closings', 'signal_reviews', 'statements', 'cash_counts', 'schedules', 'filings', 'vouchers', 'voucher_links', 'debt_entries'],
      (c) => c.monthClose.review(ws, through!),
    ),
};
