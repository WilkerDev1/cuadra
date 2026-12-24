// Lo que se teclea de un papel y a dónde lleva cada problema. Sin React: se prueba en logic.test.ts.
import { normalizeCode, type EntityRef, type IntegrityProblem } from '../../core';

/** `paper`: el código de un informe, un libro o un cierre (12). `today`: la huella del libro (8). */
export interface Typed {
  kind: 'paper' | 'today';
  code: string;
}

/** Como se compara: en mayúsculas, sin guiones ni espacios, y lo que se confunde al copiar, puesto en su sitio. */
export const plainCode = (text: string): string => text.toUpperCase().replace(/[\s\p{Pd}]/gu, '').replace(/O/g, '0').replace(/[IL]/g, '1');

export function readCode(text: string): Typed | null {
  const paper = normalizeCode(text);
  if (paper !== null) return { kind: 'paper', code: paper };
  const short = plainCode(text);
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(short) ? { kind: 'today', code: short } : null;
}

/** La ficha de lo que cambió, si aún la tiene: lo que ya no está no lleva a ningún sitio. */
export function problemRef(p: IntegrityProblem): EntityRef | null {
  switch (p.code) {
    case 'movement_changed':
    case 'movement_unsealed':
      return { type: 'movement', id: p.transactionId };
    case 'attachment_changed':
      return { type: 'movement', id: p.transactionId };
    case 'seq_gap':
      return { type: 'account', id: p.accountId };
    case 'count_changed':
      return { type: 'count', id: p.cashCountId };
    case 'journal_changed':
      return { type: 'journal', id: p.journalEntryId };
    case 'statement_changed':
      return { type: 'statement', id: p.statementId };
    case 'invoice_changed':
    case 'collection_changed':
      return { type: 'invoice', id: p.invoiceId };
    case 'closing_drift':
      return { type: 'closing', id: p.closingId };
    default:
      return null;
  }
}
