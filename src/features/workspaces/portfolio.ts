// Cartera: qué se lee de cada cliente. Sin React: se prueba en portfolio.test.ts.
import { TX_TABLES } from '../../app/data/queryDefs';
import type { ClientRow, IsoDate, TableName } from '../../core';

/** De qué tablas sale lo que le falta a cada cliente: un cambio en cualquiera vuelve a leer la cartera. */
export const CLIENT_TABLES: TableName[] = [
  ...TX_TABLES, 'workspaces', 'questions', 'period_closings', 'statements', 'cash_counts', 'fiscal_profiles', 'filings', 'vouchers', 'voucher_links', 'settings',
];

/** El mes en que se trabaja: el que ya terminó. */
export function workMonth(today: IsoDate): string {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
}

/** «10 dic», y con el año solo si no es el de hoy. `date` es el formato de la app. */
export function shortDate(iso: IsoDate, today: IsoDate, date: (iso: IsoDate) => string): string {
  const year = iso.slice(0, 4);
  return year === today.slice(0, 4) ? date(iso).replace(` ${year}`, '') : date(iso);
}

export type PendingPart = { key: 'receivedSince' | 'lastMovement'; date: IsoDate } | { key: 'empty' } | { key: 'questions' | 'unclassified' | 'receipts' | 'banks' | 'cash'; n: number };

/** Lo que le falta, de lo que más frena a lo que menos. Dos cosas: el resto se ve al entrar. */
export function pendingParts(row: ClientRow, month: string): PendingPart[] {
  const parts: PendingPart[] = [];
  if (row.step === 'filed' || row.step === 'closed') return parts;
  if (row.step === 'waiting') {
    if (row.bookReceivedAt !== null) parts.push({ key: 'receivedSince', date: row.bookReceivedAt.slice(0, 10) });
    else if (row.lastMovementDate !== null && row.lastMovementDate < `${month}-01`) parts.push({ key: 'lastMovement', date: row.lastMovementDate });
    else if (row.lastMovementDate === null) parts.push({ key: 'empty' });
  }
  const counts = [['questions', row.openQuestions], ['unclassified', row.unclassified], ['receipts', row.receiptsMissing], ['banks', row.unreconciled], ['cash', row.uncounted]] as const;
  for (const [key, n] of counts) if (n > 0) parts.push({ key, n });
  return parts.slice(0, 2);
}
