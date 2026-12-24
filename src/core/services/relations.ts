// Qué tiene alrededor cada cosa (la deuda que paga, el fijo del que salió, la conciliación donde está) y qué no se le
// puede hacer. Lo segundo no es otra lista de reglas: se le pregunta a la misma guarda que lo impediría
// (movement-guard.ts), así la pantalla y el guardado no pueden decir cosas distintas.
import { addDays } from '../dates';
import { DomainError, isDomainError, type ErrorCode } from '../errors';
import type { SqlExecutor } from '../ports';
import type { Direction, EntityRef, Id, IsoDate, Minor, TxKind } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { DEBT_LINE_AMOUNT } from './debts';
import { NOT_BLANK } from './invoice-store';
import { linksOf, rulesFor, type MovementChange, type MovementLinks, type MovementState } from './movement-guard';
import { kinSql } from './receipts';
import { localDay } from './schedule-store';

/** El vínculo entre los dos, se mire desde donde se mire: el abono `pays` la deuda, y la deuda enseña ese abono con `pays`. */
export type RelationRole =
  | 'pays'
  | 'charges'
  | 'posted_from'
  | 'reconciled_in'
  | 'invoiced_in'
  | 'adjusts'
  | 'split_with'
  | 'other_side'
  | 'in_batch'
  | 'converted_from'
  | 'reported_in'
  | 'belongs_to';

export interface Related {
  ref: EntityRef;
  role: RelationRole;
  /** Su nombre, sin traducir ni adornar: concepto, persona o cuenta. Vacío si no tiene. */
  label: string;
  /** Número de factura, si lo tiene. */
  number: number | null;
  amountMinor: Minor | null;
  date: IsoDate | null;
  /** Solo de un movimiento: si ese dinero entró o salió. */
  direction: Direction | null;
  /** Anulado; en un fijo, terminado. */
  voided: boolean;
}

export type LockedOp = 'amount' | 'date' | 'kind' | 'void' | 'restore';

export interface Lock {
  op: LockedOp;
  code: ErrorCode;
  /** Quién lo impide, para abrirlo desde el aviso. */
  ref: EntityRef | null;
  /** El mes cerrado en que se declara su comprobante, cuando lo que impide es eso y no su fecha. */
  paperMonth?: string;
}

export interface Relations {
  related: Related[];
  /** Solo de un movimiento. Vacío: se puede todo. */
  locks: Lock[];
}

export interface RelationsService {
  /** Un movimiento que no existe es `not_found`; de lo demás, lo que se encuentre. */
  of(ref: EntityRef): Promise<Relations>;
}

/** Más filas que estas ya son una lista con su filtro, no «lo relacionado». Se quedan las más recientes. */
export const MAX_RELATED = 100;

type Row = {
  role: string;
  type: string;
  id: string;
  label: string | null;
  number: number | null;
  amount: number | null;
  date: string | null;
  voided: number;
  /** De un fijo, la fecha que cumplió; de un movimiento de la familia, en qué sentido va. */
  extra: string | null;
};

const columns = (c: { role: string; type: string; id: string; label: string; number?: string; amount?: string; date?: string; voided?: string; extra?: string }): string =>
  `SELECT ${c.role} AS role, ${c.type} AS type, ${c.id} AS id, ${c.label} AS label, ${c.number ?? 'NULL'} AS number, ${c.amount ?? 'NULL'} AS amount,
     ${c.date ?? 'NULL'} AS date, ${c.voided ?? '0'} AS voided, ${c.extra ?? 'NULL'} AS extra`;
const latest = (sql: string, by: string): string => `SELECT * FROM (${sql} ORDER BY ${by} DESC LIMIT ${MAX_RELATED})`;

/** La persona de una deuda o una factura; si se fusionó, la que quedó. */
const personSql = (from: string): string =>
  `${columns({ role: "'belongs_to'", type: "'contact'", id: 'p.id', label: 'p.label' })}
   FROM ${from} x JOIN field_options o ON o.id = x.contact_option_id JOIN field_options p ON p.id = COALESCE(o.merged_into_id, o.id) WHERE x.id = :id`;
const accountSql = (from: string): string =>
  `${columns({ role: "'belongs_to'", type: "'account'", id: 'a.id', label: 'a.name' })} FROM ${from} x JOIN accounts a ON a.id = x.account_id WHERE x.id = :id`;
const scheduleCols = (role: string): string =>
  columns({ role, type: "'schedule'", id: 's.id', label: 's.description', amount: 's.amount_minor', voided: 's.ended_at IS NOT NULL' });
const invoiceCols = (role: string, amount = 'i.total_minor'): string =>
  columns({
    role, type: "'invoice'", id: 'i.id', number: 'i.number', amount, date: 'i.issue_date', voided: "i.status = 'voided'",
    label: "COALESCE((SELECT p.label FROM field_options o JOIN field_options p ON p.id = COALESCE(o.merged_into_id, o.id) WHERE o.id = i.contact_option_id), '')",
  });
/** Un abono o un cargo con dinero, visto desde la deuda o la factura. */
const entryMovementCols = (role: string, amount: string): string =>
  columns({ role, type: "'movement'", id: 't.id', label: 't.description', amount, date: 't.date', voided: "t.status = 'voided'", extra: 't.direction' });

const ENTRY_ROLE = "CASE e.kind WHEN 'payment' THEN 'pays' ELSE 'charges' END";
/** Lo que puso en la deuda, con lo retenido: la misma cuenta que su saldo. */
const ENTRY_MINOR = DEBT_LINE_AMOUNT;

/** El mes en que se informa el comprobante de algo. */
const reportedSql = (from: string, column: 'transaction_id' | 'debt_entry_id'): string =>
  `${columns({ role: "'reported_in'", type: "'tax_month'", id: 'v.report_month', label: "''" })}
    FROM ${from} x JOIN voucher_links l ON l.${column} = x.id JOIN vouchers v ON v.id = l.voucher_id AND v.voided_at IS NULL AND v.number IS NOT NULL`;

const MOVEMENT_SQL = `WITH kin AS (SELECT * FROM transactions WHERE id IN (${kinSql(':id')})),
  entry AS (SELECT e.*, ${ENTRY_MINOR} AS settles FROM kin t JOIN debt_entries e ON e.transaction_id = t.id AND e.voided_at IS NULL)
  ${columns({ role: "'kin'", type: 't.kind', id: 't.id', label: "CASE t.kind WHEN 'transfer' THEN a.name ELSE t.description END", number: 't.seq', amount: 't.amount_minor', date: 't.date', voided: "t.status = 'voided'", extra: 't.direction' })}
    FROM kin t JOIN accounts a ON a.id = t.account_id
  UNION ALL SELECT * FROM (${columns({ role: "'closed'", type: "'closing'", id: 'c.id', label: "''", date: 'c.through_date' })}
    FROM period_closings c WHERE c.workspace_id = (SELECT workspace_id FROM kin LIMIT 1) AND c.reopened_at IS NULL ORDER BY c.through_date DESC LIMIT 1)
  UNION ALL ${columns({ role: ENTRY_ROLE, type: "'debt'", id: 'd.id', label: 'd.name', amount: 'e.settles', date: 'e.date' })}
    FROM entry e JOIN debts d ON d.id = e.debt_id
  UNION ALL ${invoiceCols("'pays'", 'p.amount_minor')} FROM entry e JOIN invoice_payments p ON p.debt_entry_id = e.id JOIN invoices i ON i.id = p.invoice_id
  UNION ALL ${invoiceCols("'invoiced_in'")} FROM entry e JOIN invoices i ON i.debt_entry_id = e.id
  UNION ALL ${columns({ role: "'posted_from'", type: "'schedule'", id: 's.id', label: 's.description', amount: 's.amount_minor', date: 'o.due_date', voided: 's.ended_at IS NOT NULL', extra: 'o.due_date' })}
    FROM kin t JOIN schedule_occurrences o ON o.transaction_id = t.id JOIN schedules s ON s.id = o.schedule_id
  UNION ALL ${columns({ role: "'reconciled_in'", type: "'statement'", id: 's.id', label: 'a.name', amount: 's.closing_minor', date: 's.through_date' })}
    FROM kin t JOIN statement_items x ON x.transaction_id = t.id JOIN statements s ON s.id = x.statement_id AND s.status <> 'discarded' JOIN accounts a ON a.id = s.account_id
  UNION ALL ${columns({ role: "'adjusts'", type: "'count'", id: 'c.id', label: 'a.name', amount: 'c.counted_minor', date: 'c.date' })}
    FROM kin t JOIN cash_counts c ON c.account_id = t.account_id AND c.adjustment_transaction_id = t.id JOIN accounts a ON a.id = c.account_id
  UNION ALL ${reportedSql('kin', 'transaction_id')}
  UNION ALL ${reportedSql('entry', 'debt_entry_id')}
  UNION ALL ${columns({ role: "'in_batch'", type: "'batch'", id: 'b.id', label: 'b.label', date: 'b.created_at' })}
    FROM kin t JOIN batches b ON b.id = t.batch_id WHERE t.id = :id`;

const DEBT_SQL = `${personSql('debts')}
  UNION ALL ${invoiceCols("'charges'")} FROM debt_entries e JOIN invoices i ON i.debt_entry_id = e.id WHERE e.debt_id = :id
  UNION ALL ${scheduleCols("'pays'")} FROM schedules s WHERE s.debt_id = :id
  UNION ALL ${latest(`${entryMovementCols(ENTRY_ROLE, ENTRY_MINOR)} FROM debt_entries e JOIN transactions t ON t.id = e.transaction_id WHERE e.debt_id = :id AND e.voided_at IS NULL`, 't.date')}`;

const INVOICE_SQL = `WITH own AS (SELECT * FROM invoices WHERE id = :id)
  ${personSql('own')}
  UNION ALL ${invoiceCols("'converted_from'")} FROM own x JOIN invoices i ON i.id = x.quote_id OR (i.workspace_id = x.workspace_id AND i.quote_id = x.id)
  UNION ALL ${invoiceCols("'adjusts'")} FROM own x JOIN invoices i ON i.id = x.related_invoice_id OR i.related_invoice_id = x.id
  UNION ALL ${columns({ role: "'charges'", type: "'debt'", id: 'd.id', label: 'd.name' })} FROM own x JOIN debt_entries e ON e.id = x.debt_entry_id JOIN debts d ON d.id = e.debt_id
  UNION ALL ${latest(`${entryMovementCols("'pays'", 'p.amount_minor')} FROM invoice_payments p JOIN debt_entries e ON e.id = p.debt_entry_id AND e.voided_at IS NULL
    JOIN transactions t ON t.id = e.transaction_id WHERE p.invoice_id = :id`, 't.date')}`;

const SCHEDULE_SQL = `${columns({ role: "'pays'", type: "'debt'", id: 'd.id', label: 'd.name' })} FROM schedules s JOIN debts d ON d.id = s.debt_id WHERE s.id = :id
  UNION ALL ${latest(`${entryMovementCols("'posted_from'", 't.amount_minor')} FROM schedule_occurrences o JOIN transactions t ON t.id = o.transaction_id WHERE o.schedule_id = :id`, 'o.due_date')}`;

// Lo de todas las que se juntaron en ella, también si se pregunta por una de las que ya no están.
const CONTACT_SQL = `WITH me AS (SELECT COALESCE(merged_into_id, id) AS id FROM field_options WHERE id = :id),
  same AS (SELECT o.id FROM me JOIN field_options o ON o.id = me.id OR o.merged_into_id = me.id)
  ${columns({ role: "'belongs_to'", type: "'debt'", id: 'd.id', label: 'd.name', date: 'd.due_date' })} FROM debts d WHERE d.contact_option_id IN (SELECT id FROM same)
  UNION ALL ${latest(`${invoiceCols("'belongs_to'")} FROM invoices i WHERE i.contact_option_id IN (SELECT id FROM same) AND ${NOT_BLANK}`, 'i.issue_date')}
  UNION ALL ${scheduleCols("'belongs_to'")} FROM schedules s WHERE s.id IN (SELECT schedule_id FROM schedule_field_values WHERE value_option_id IN (SELECT id FROM same))`;

const COUNT_SQL = `${accountSql('cash_counts')}
  UNION ALL ${entryMovementCols("'adjusts'", 't.amount_minor')} FROM cash_counts c JOIN transactions t ON t.id = c.adjustment_transaction_id WHERE c.id = :id`;

/** Sin `default`: una entidad nueva tiene que decir si tiene algo alrededor. */
function sqlFor(type: Exclude<EntityRef['type'], 'movement'>): string | null {
  switch (type) {
    case 'debt':
      return DEBT_SQL;
    case 'invoice':
      return INVOICE_SQL;
    case 'schedule':
      return SCHEDULE_SQL;
    case 'contact':
      return CONTACT_SQL;
    case 'count':
      return COUNT_SQL;
    case 'statement':
      return accountSql('statements');
    case 'goal':
      return accountSql('goals');
    case 'batch':
      return accountSql('batches');
    // Lo suyo es una lista (movimientos, asientos), y cada una ya tiene su pantalla.
    case 'account':
    case 'category':
    case 'closing':
    case 'journal':
    case 'ledger_account':
    case 'view':
    case 'tax_month':
    case 'signal':
      return null;
  }
}

const refOf = (r: Row): EntityRef =>
  r.type === 'schedule' && r.extra !== null ? { type: 'schedule', id: r.id, dueDate: r.extra as IsoDate } : ({ type: r.type, id: r.id } as EntityRef);
const relatedOf = (r: Row): Related => ({
  ref: refOf(r),
  role: r.role as RelationRole,
  label: r.label ?? '',
  number: r.number === null ? null : Number(r.number),
  amountMinor: r.amount === null ? null : Number(r.amount),
  date: r.date === null ? null : r.role === 'in_batch' ? localDay(r.date) : (r.date as IsoDate),
  direction: r.type === 'movement' ? (r.extra as Direction) : null,
  voided: Number(r.voided) === 1,
});

interface Kin extends MovementState {
  kind: TxKind;
  seq: number;
  label: string;
}
const kinOf = (r: Row): Kin => ({
  id: r.id, kind: r.type as TxKind, seq: Number(r.number), label: r.label ?? '', direction: r.extra as Direction,
  amountMinor: Number(r.amount), date: r.date as IsoDate, status: Number(r.voided) === 1 ? 'voided' : 'active',
});

/** Quién lo impide, según lo que dice el error de la guarda. */
function blockerOf(e: DomainError, closing: Row | undefined): EntityRef | null {
  const { statementId, debtId, transactionId } = (e.details ?? {}) as { statementId?: Id; debtId?: Id; transactionId?: Id };
  if (e.code === 'movement_moved') return { type: 'movement', id: transactionId! };
  if (e.code === 'period_closed') return closing === undefined ? null : { type: 'closing', id: closing.id };
  if (statementId !== undefined) return { type: 'statement', id: statementId };
  return debtId === undefined ? null : { type: 'debt', id: debtId };
}

function locksOf(self: Kin, legs: readonly Kin[], links: ReadonlyMap<Id, MovementLinks>, closing: Row | undefined): Lock[] {
  const divided = self.kind !== 'transfer' && legs.length > 1;
  /** Se prueba el cambio contra la guarda, sin escribir nada. */
  const attempt = (op: LockedOp, change: (m: Kin) => Partial<MovementState>): Lock[] => {
    const changes: MovementChange[] = legs.map((before) => ({ before, after: { ...before, ...change(before) } }));
    try {
      rulesFor(links, changes, closing === undefined ? null : (closing.date as IsoDate));
      return [];
    } catch (e) {
      if (!isDomainError(e)) throw e;
      const paper = e.details?.['reason'] === 'paper' ? { paperMonth: e.details['month'] as string } : {};
      return [{ op, code: e.code, ref: blockerOf(e, closing), ...paper }];
    }
  };
  if (self.status === 'voided') {
    // Una parte que se juntó no vuelve sola: su monto ya está en la primera.
    if (!legs.some((m) => m.id === self.id)) return [{ op: 'restore', code: 'split_mismatch', ref: null }];
    return attempt('restore', () => ({ status: 'active' }));
  }
  return [
    // El monto de una parte se cambia desde «Dividir», que cuadra el total.
    ...(divided ? [{ op: 'amount', code: 'split_mismatch', ref: null } satisfies Lock] : attempt('amount', (m) => ({ amountMinor: m.amountMinor + 1 }))),
    ...attempt('date', (m) => ({ date: addDays(m.date, 1) })),
    ...(self.kind === 'transfer' || self.kind === 'opening'
      ? [{ op: 'kind', code: 'kind_change_forbidden', ref: null } satisfies Lock]
      : attempt('kind', (m) => ({ direction: m.direction === 'in' ? 'out' : 'in' }))),
    ...attempt('void', () => ({ status: 'voided' })),
  ];
}

async function ofMovement(tx: SqlExecutor, id: Id): Promise<Relations> {
  const rows = await tx.all<Row>(MOVEMENT_SQL, { id });
  const kin = rows.filter((r) => r.role === 'kin').map(kinOf).sort((a, b) => a.seq - b.seq);
  const self = kin.find((m) => m.id === id);
  if (self === undefined) throw new DomainError('not_found', { entity: 'transaction', id });
  const links = await linksOf(tx, [id]);
  const transfer = self.kind === 'transfer';
  // Lo que se juntó (monto 0, y no es la primera) ya no es una parte.
  const legs = transfer || kin.length === 1 ? kin : kin.filter((m, i) => i === 0 || m.amountMinor > 0);
  const others = legs.filter((m) => m.id !== id).map(
    (m): Related => ({ ref: { type: 'movement', id: m.id }, role: transfer ? 'other_side' : 'split_with', label: m.label, number: null, amountMinor: m.amountMinor, date: m.date, direction: m.direction, voided: m.status === 'voided' }),
  );
  const seen = new Set<string>();
  const linked = rows
    .filter((r) => r.role !== 'kin' && r.role !== 'closed')
    .filter((r) => {
      // Las partes de una compra comparten conciliación: sale una vez.
      const key = `${r.role} ${r.type} ${r.id} ${r.extra ?? ''}`;
      return !seen.has(key) && seen.add(key) !== undefined;
    })
    .map(relatedOf);
  return { related: [...linked.filter((r) => r.role !== 'in_batch'), ...others, ...linked.filter((r) => r.role === 'in_batch')], locks: locksOf(self, legs, links, rows.find((r) => r.role === 'closed')) };
}

export function createRelationsService(deps: Pick<CoreDeps, 'driver'>): RelationsService {
  return {
    async of(ref) {
      if (ref.type === 'movement') return readTx(deps, (tx) => ofMovement(tx, ref.id));
      const sql = sqlFor(ref.type);
      return { related: sql === null ? [] : (await deps.driver.all<Row>(sql, { id: ref.id })).map(relatedOf), locks: [] };
    },
  };
}
