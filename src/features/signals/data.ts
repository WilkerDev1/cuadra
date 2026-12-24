// Las señales se calculan al pedirlas: miran casi todo lo anotado, sus cambios y los conteos.
import { def, LINKED_TABLES, tablesOf, TX_TABLES } from '../../app/data/queryDefs';
import type { Id } from '../../core';

export const signalDefs = {
  /** Todas, también las ya contestadas. */
  list: (ws: Id) =>
    def(['signals.list', ws], tablesOf(TX_TABLES, LINKED_TABLES, 'audit_log', 'signal_reviews', 'cash_counts'), (c) => c.signals.list(ws, { includeReviewed: true })),
};
