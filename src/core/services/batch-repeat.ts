// Repetir un lote: sus filas con lo que sigue valiendo y los montos como propuesta, y qué lotes merece la pena ofrecer.
// Solo lee. Lo que ya no se puede usar no se arrastra: se deja fuera y se dice. Nunca viajan el comprobante, las notas,
// las fechas ni el total de control: son del papel de aquella vez.
import { DomainError } from '../errors';
import type { PaperMode } from '../paper-sum';
import type { SqlExecutor } from '../ports';
import { batchRowsSql } from '../sql/filter';
import { toFieldValue, type FieldValueRecord } from '../sql/rows';
import type { TaxInput } from '../tax-math';
import type { FieldValues, Id, IsoDate, Minor, TxKind } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { controlMeta, paperRule } from './batch-paper';
import type { BatchRow } from './batch-save';
import { loadWorkspaceContext, type WorkspaceContext } from './validation';

/** Lo que una fila (o el lote) traía y ya no vale tal cual. */
export type RepeatIssue =
  /** La cuenta (o el destino de una transferencia) está archivada: hay que elegir otra. */
  | { what: 'account' | 'to'; accountId: Id }
  /** El campo o la opción (categoría, persona…) ya no se ofrece: la fila va sin ella. */
  | { what: 'value'; reason: 'inactive'; fieldId: Id; optionId?: Id }
  /** La opción se fusionó con otra: la fila lleva la otra. */
  | { what: 'value'; reason: 'merged'; fieldId: Id; optionId: Id; intoId: Id }
  | { what: 'tax'; taxId: Id };

export interface RepeatRow extends BatchRow {
  kind: 'income' | 'expense' | 'transfer';
  /** El de la otra vez: no suma ni se guarda hasta que alguien lo confirme. */
  amount: Minor;
  proposed: true;
  description: string;
  issues: RepeatIssue[];
}

export interface BatchRepeat {
  batchId: Id;
  label: string;
  /** null: el lote no tenía cuenta, o la que tenía está archivada (`issues`). */
  accountId: Id | null;
  /** Si todas las filas son de la misma clase. */
  kind?: 'income' | 'expense';
  mode: PaperMode;
  /** La fecha pedida cae en un periodo cerrado: con ella no se podrá guardar. */
  closed: boolean;
  /** Sin `accountId`, una fila va a la cuenta del lote. */
  rows: RepeatRow[];
  issues: RepeatIssue[];
}

export interface RecurringBatch {
  /** El nombre del más reciente. */
  name: string;
  lastBatchId: Id;
  /** Cuántos lotes con ese nombre hay en el libro. */
  times: number;
  /** Fecha del último movimiento del más reciente. */
  lastDate: IsoDate;
  /** Cuántas filas traería repetirlo. */
  rows: number;
}

const MONTHS = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre';
const SHORT_MONTHS = 'ene|feb|mar|abr|may|jun|jul|ago|sept|sep|set|oct|nov|dic';

/**
 * Lo que queda de un nombre de lote al quitarle de cuándo era: dos lotes con lo mismo son «el mismo» que se repite.
 * «Nómina 15 nov» y «Nómina diciembre (2)» dan `nomina`. Vacío: no tiene nombre propio.
 */
export function batchNameStem(label: string): string {
  const stem = label
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    // Una abreviatura de mes solo lo es junto a un número: «mar» y «set» también son palabras.
    .replace(new RegExp(`\\d+\\s*(de\\s+)?(${SHORT_MONTHS})\\b\\.?|\\b(${SHORT_MONTHS})\\b\\.?\\s*(?=\\d)`, 'g'), ' ')
    .replace(/[^\s,;.:/-]*\d[^\s,;.:/-]*/g, ' ')
    .replace(new RegExp(`\\b(${MONTHS})\\b`, 'g'), ' ')
    .replace(/[^\p{L}]+/gu, ' ')
    .trim()
    .replace(/( +(del|de|la|las|el|los|al|y))+$/, '');
  // «Lote 27 nov, 14:32» es el nombre que pone la app (`capture.batch.defaultLabel`): no nombra nada.
  return stem === 'lote' ? '' : stem;
}

type TxRow = { id: Id; kind: TxKind; account_id: Id; other: Id | null; amount_minor: number; description: string };

/** Los movimientos de un lote que se repiten: los vivos, una transferencia una vez y sin lo que no es del papel. */
const repeatable = (batch: string, alias: string): string =>
  `${alias}.id IN (${batchRowsSql(batch)}) AND ${alias}.status = 'active' AND ${alias}.kind <> 'opening' AND NOT (${alias}.kind = 'transfer' AND ${alias}.direction = 'in')
   AND NOT EXISTS (SELECT 1 FROM batches bb, json_each(bb.meta, '$.control.aside') apart WHERE bb.id = ${batch} AND apart.value = ${alias}.id)`;

function valuesOf(ws: WorkspaceContext, kind: TxKind, records: readonly FieldValueRecord[], issues: RepeatIssue[]): FieldValues {
  const side = kind === 'income' ? 'in' : 'out';
  const fits = (applies: string) => applies === 'both' || applies === side;
  const values: FieldValues = {};
  for (const r of records) {
    const field = ws.fields.get(r.field_id);
    // El número de comprobante es de aquel papel, y la marca de conciliado, de aquel estado de cuenta.
    if (field === undefined || field.role === 'reference' || field.role === 'reconciled') continue;
    const value = toFieldValue(r);
    const usable = field.deactivated_at === null && fits(field.applies_to);
    if (value.type !== 'list') {
      if (usable) values[field.id] = value;
      else issues.push({ what: 'value', reason: 'inactive', fieldId: field.id });
      continue;
    }
    const option = ws.options.get(value.optionId);
    const into = option?.merged_into_id ?? null;
    const target = into === null ? option : ws.options.get(into);
    if (!usable || target === undefined || target.deactivated_at !== null || !fits(target.applies_to)) {
      issues.push({ what: 'value', reason: 'inactive', fieldId: field.id, optionId: value.optionId });
      continue;
    }
    if (into !== null) issues.push({ what: 'value', reason: 'merged', fieldId: field.id, optionId: value.optionId, intoId: into });
    values[field.id] = { type: 'list', optionId: target.id };
  }
  return values;
}

export async function repeatBatch(deps: CoreDeps, batchId: Id, opts: { date?: IsoDate } = {}): Promise<BatchRepeat> {
  return readTx(deps, async (tx) => {
    const batch = await tx.get<{ workspace_id: Id; account_id: Id | null; source: string; label: string; control_total_minor: number | null; meta: string | null }>(
      'SELECT workspace_id, account_id, source, label, control_total_minor, meta FROM batches WHERE id = ?',
      [batchId],
    );
    if (batch === undefined || batch.source !== 'capture') throw new DomainError('not_found', { batchId });
    const ws = await loadWorkspaceContext(tx, batch.workspace_id);
    const found = await rowsOf(tx, batchId);
    const date = opts.date ?? deps.clock.today();
    const usable = (accountId: Id) => ws.accounts.get(accountId)?.archived_at === null;

    const accountId = batch.account_id !== null && usable(batch.account_id) ? batch.account_id : null;
    const rows = found.txs.map((t): RepeatRow => {
      const kind = t.kind as RepeatRow['kind'];
      const issues: RepeatIssue[] = [];
      const row: RepeatRow = { kind, amount: Number(t.amount_minor), proposed: true, description: t.description, issues };
      // La que era la cuenta del lote no se escribe: sigue a la que se elija arriba.
      if (t.account_id !== batch.account_id) {
        if (usable(t.account_id)) row.accountId = t.account_id;
        else issues.push({ what: 'account', accountId: t.account_id });
      }
      if (kind === 'transfer') {
        if (t.other !== null && usable(t.other)) row.toAccountId = t.other;
        else if (t.other !== null) issues.push({ what: 'to', accountId: t.other });
        return row;
      }
      const values = valuesOf(ws, kind, found.values.get(t.id) ?? [], issues);
      if (Object.keys(values).length > 0) row.values = values;
      const taxes: TaxInput[] = [];
      for (const taxId of found.taxes.get(t.id) ?? []) {
        const tax = ws.taxes.get(taxId);
        const inDate = tax !== undefined && (tax.from === null || tax.from <= date) && (tax.to === null || date <= tax.to);
        if (inDate && tax.active && (tax.appliesTo === 'both' || tax.appliesTo === (kind === 'income' ? 'in' : 'out'))) taxes.push({ taxId });
        else issues.push({ what: 'tax', taxId });
      }
      if (taxes.length > 0) row.taxes = taxes;
      return row;
    });

    const kinds = new Set(rows.map((r) => r.kind));
    const only = kinds.size === 1 ? rows[0]!.kind : 'transfer';
    const rule = paperRule(controlMeta(batch.meta), batch.control_total_minor);
    return {
      batchId,
      label: batch.label,
      accountId,
      ...(only === 'transfer' ? {} : { kind: only }),
      mode: rule === 'unsigned' ? 'net' : rule,
      closed: ws.closedThrough !== null && date <= ws.closedThrough,
      rows,
      issues: batch.account_id !== null && accountId === null ? [{ what: 'account', accountId: batch.account_id }] : [],
    };
  });
}

/** Las filas que se repiten, con sus valores e impuestos, en el orden en que se escribieron. */
async function rowsOf(tx: SqlExecutor, batchId: Id): Promise<{ txs: TxRow[]; values: Map<Id, FieldValueRecord[]>; taxes: Map<Id, Id[]> }> {
  const where = repeatable(':batch', 't');
  const txs = await tx.all<TxRow>(
    `SELECT t.id, t.kind, t.account_id, o.account_id AS other, t.amount_minor, t.description FROM transactions t
     LEFT JOIN transactions o ON o.transfer_group_id = t.transfer_group_id AND o.direction = 'in' AND t.kind = 'transfer'
     WHERE ${where} ORDER BY t.id`,
    { batch: batchId },
  );
  const values = new Map<Id, FieldValueRecord[]>();
  for (const v of await tx.all<FieldValueRecord>(`SELECT v.* FROM transaction_field_values v JOIN transactions t ON t.id = v.transaction_id WHERE ${where}`, { batch: batchId })) {
    values.set(v.transaction_id, [...(values.get(v.transaction_id) ?? []), v]);
  }
  const taxes = new Map<Id, Id[]>();
  for (const x of await tx.all<{ transaction_id: Id; tax_id: Id }>(`SELECT x.transaction_id, x.tax_id FROM transaction_taxes x JOIN transactions t ON t.id = x.transaction_id WHERE ${where}`, { batch: batchId })) {
    taxes.set(x.transaction_id, [...(taxes.get(x.transaction_id) ?? []), x.tax_id]);
  }
  return { txs, values, taxes };
}

/** Los lotes anotados a mano que se repiten por su nombre, del usado más hace poco al menos. */
export async function recurringBatches(deps: CoreDeps, workspaceId: Id, opts: { limit?: number } = {}): Promise<RecurringBatch[]> {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 4), 1), 50);
  return readTx(deps, async (tx) => {
    const batches = await tx.all<{ id: Id; label: string; n: number; last: IsoDate }>(
      `SELECT b.id, b.label, COUNT(*) AS n, MAX(t.date) AS last
       FROM batches b JOIN transactions t ON t.batch_id = b.id AND t.status = 'active' AND t.kind <> 'opening' AND NOT (t.kind = 'transfer' AND t.direction = 'in')
         AND NOT EXISTS (SELECT 1 FROM json_each(b.meta, '$.control.aside') apart WHERE apart.value = t.id)
       WHERE b.workspace_id = ? AND b.source = 'capture'
       GROUP BY b.id ORDER BY b.created_at DESC, b.id DESC`,
      [workspaceId],
    );
    const byName = new Map<string, RecurringBatch>();
    for (const b of batches) {
      const stem = batchNameStem(b.label);
      if (stem === '') continue;
      const seen = byName.get(stem);
      if (seen) seen.times += 1;
      else byName.set(stem, { name: b.label, lastBatchId: b.id, times: 1, lastDate: b.last, rows: Number(b.n) });
    }
    return [...byName.values()].filter((b) => b.times > 1).slice(0, limit);
  });
}
