// Compilador de filtros (ARCHITECTURE.md 3.4): TxFilter → fragmento WHERE con parámetros con nombre.
// Todos los criterios se combinan con AND (F-62). Los valores siempre van como parámetros; el único texto
// interpolado es el alias de la tabla, que se valida.
//
// Parámetros: el SQL usa `:f0`, `:f1`…; el objeto `params` usa las claves sin prefijo ('f0'), que es lo
// que aceptan los adaptadores (node:sqlite y sqlite-wasm aceptan ambas formas).
import type { Clock, SqlValue } from '../ports';
import { resolvePeriod } from '../recipes';
import { escapeLike } from '../text';
import type { FieldCondition, Id, TxFilter } from '../types';
import { reconciledSql } from './statements';
import { ledgerAccountSql } from './ledger-account-filter';
import { textConditions } from './text-filter';

export interface CompiledFilter {
  where: string;
  params: Record<string, SqlValue>;
}

export interface CompileFilterContext {
  workspaceId: Id;
  clock: Clock;
  /** Alias de la tabla transactions en la consulta (por defecto 't'). */
  alias?: string;
  /** Prefijo de los nombres de parámetro (por defecto 'f'), para combinar dos filtros en una consulta. */
  paramPrefix?: string;
  /** El buscador ya miró que nada se llama como lo escrito entero (`textConditions`). */
  unnamed?: boolean;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Los movimientos de un lote (`batch`: su id, en SQL): los que creó y el saldo inicial que revivió (`meta.adopted`: una
 * cuenta solo tiene uno y `batch_id` no se cambia). Con `own`, sin los que ya son de un lote posterior (`meta.released`).
 */
export function batchRowsSql(batch: string, own = true): string {
  const listed = (key: string) => `SELECT value FROM json_each((SELECT meta FROM batches WHERE id = ${batch}), '$.${key}')`;
  return `SELECT id FROM transactions WHERE batch_id = ${batch} UNION ${listed('adopted')}${own ? ` EXCEPT ${listed('released')}` : ''}`;
}

class Params {
  readonly values: Record<string, SqlValue> = {};
  private n = 0;
  constructor(private readonly prefix: string) {}
  /** Registra un valor y devuelve su marcador (':f3'). */
  add(value: SqlValue): string {
    const name = `${this.prefix}${this.n++}`;
    this.values[name] = value;
    return `:${name}`;
  }
  list(values: readonly SqlValue[]): string {
    return values.map((v) => this.add(v)).join(', ');
  }
}

function fieldCondition(cond: FieldCondition, t: string, p: Params): string | null {
  // Condiciones vacías no restringen ni registran parámetros (node:sqlite rechaza parámetros sobrantes).
  if (cond.op === 'any_of' && cond.optionIds.length === 0) return null;
  if (cond.op === 'contains' && cond.value.trim() === '') return null;
  const field = p.add(cond.fieldId);
  const value = (extra: string) =>
    `EXISTS (SELECT 1 FROM transaction_field_values v WHERE v.transaction_id = ${t}.id AND v.field_id = ${field}${extra})`;
  switch (cond.op) {
    case 'any_of':
      // Con las que absorbió: fusionar no toca lo cerrado, que sigue con la opción de antes (canonical.ts).
      // La lista de movimientos se lee una vez, por el índice de la opción, y no fila a fila: con 50 000 eran 100 ms por
      // pasada. El «+» deja que el periodo y el orden sigan mandando en la consulta.
      return `+${t}.id IN (SELECT v.transaction_id FROM transaction_field_values v WHERE v.field_id = ${field} AND v.value_option_id IN (SELECT o.id FROM field_options o WHERE COALESCE(o.merged_into_id, o.id) IN (${p.list(cond.optionIds)})))`;
    case 'empty':
      return `NOT ${value('')}`;
    case 'not_empty':
      return value('');
    case 'is':
      // Sí/no: sin valor cuenta como "No" (F-65).
      return cond.value ? value(' AND v.value_bool = 1') : `NOT ${value(' AND v.value_bool = 1')}`;
    case 'contains': {
      const text = cond.value.trim();
      return value(` AND v.value_text LIKE ${p.add(`%${escapeLike(text)}%`)} ESCAPE '\\'`);
    }
    case 'between': {
      const parts: string[] = [];
      if (cond.min !== undefined) parts.push(` AND v.value_number >= ${p.add(cond.min)}`);
      if (cond.max !== undefined) parts.push(` AND v.value_number <= ${p.add(cond.max)}`);
      return parts.length === 0 ? value('') : value(parts.join(''));
    }
    case 'date_between': {
      const parts: string[] = [];
      if (cond.from !== undefined) parts.push(` AND v.value_date >= ${p.add(cond.from)}`);
      if (cond.to !== undefined) parts.push(` AND v.value_date <= ${p.add(cond.to)}`);
      return parts.length === 0 ? value('') : value(parts.join(''));
    }
  }
}

const attachedSql = (t: string): string => `EXISTS (SELECT 1 FROM attachments x WHERE x.transaction_id = ${t}.id AND x.removed_at IS NULL)`;

/**
 * Por completar: entrada o salida sin categoría. Es la misma regla que «sin clasificar» en los libros (books/check.ts):
 * lo ligado a una deuda ya dijo de qué era al fiarse, y el ajuste de un arqueo es sobrante o faltante. Además hace falta
 * un campo de categoría que se pueda llenar en ese sentido; si no, el aviso no tendría arreglo.
 */
const incompleteSql = (t: string, ws: string): string => {
  // Qué campos son y qué ajustes hay es igual para todas las filas: esas subconsultas se leen una sola vez.
  const category = `FROM fields cf WHERE cf.workspace_id = ${ws} AND cf.role = 'category'`;
  const fillable = (direction: 'in' | 'out') => `EXISTS (SELECT 1 ${category} AND cf.deactivated_at IS NULL AND cf.applies_to IN ('both', '${direction}'))`;
  return `(((${t}.kind = 'income' AND ${fillable('in')}) OR (${t}.kind = 'expense' AND ${fillable('out')}))
    AND NOT EXISTS (SELECT 1 FROM transaction_field_values cv WHERE cv.transaction_id = ${t}.id AND cv.field_id IN (SELECT cf.id ${category}))
    AND NOT EXISTS (SELECT 1 FROM debt_entries de WHERE de.transaction_id = ${t}.id AND de.voided_at IS NULL)
    AND ${t}.id NOT IN (SELECT cc.adjustment_transaction_id FROM cash_counts cc WHERE cc.workspace_id = ${ws} AND cc.adjustment_transaction_id IS NOT NULL))`;
};

/**
 * Sin comprobante: una salida que debe llevarlo (tiene ITBIS, o su categoría va en el 606) y a la que nadie se lo ha puesto.
 * Otros impuestos no cuentan: una retención o el 0.15 % del banco no traen comprobante. Vale el del propio movimiento, el de
 * otra parte de la misma compra, el de la deuda que abre y el número escrito en el campo de referencia. «No tiene» (un
 * comprobante sin número) también es una respuesta; uno anulado, no. Pagar lo que se compró a crédito no lo pide: el
 * comprobante es de la compra, que es el cargo de la deuda.
 */
export const receiptMissingSql = (t: string, also?: string): string => {
  const voucher = (link: string) => `EXISTS (SELECT 1 FROM voucher_links vl JOIN vouchers vc ON vc.id = vl.voucher_id WHERE vc.voided_at IS NULL AND ${link})`;
  // Lo primero no depende de la fila: en un libro sin nada fiscal, que es el de casi todos, se mira una vez y ya.
  const fiscal = also === undefined ? `(EXISTS (SELECT 1 FROM taxes k WHERE k.kind = 'vat') OR EXISTS (SELECT 1 FROM option_fiscal o WHERE o.purchase_type IS NOT NULL))` : '1';
  // `also`: categorías que todavía no van en el 606, para contar antes de ponérselo cuántos pasarían a pedirlo.
  const proposed = also === undefined ? '' : ` OR EXISTS (SELECT 1 FROM transaction_field_values av WHERE av.transaction_id = ${t}.id AND av.value_option_id IN (${also}))`;
  return `(${fiscal}
    AND ${t}.kind = 'expense'
    AND (EXISTS (SELECT 1 FROM transaction_taxes x JOIN taxes k ON k.id = x.tax_id WHERE x.transaction_id = ${t}.id AND k.kind = 'vat')
      OR EXISTS (SELECT 1 FROM transaction_field_values cv JOIN option_fiscal o ON o.option_id = cv.value_option_id WHERE cv.transaction_id = ${t}.id AND o.purchase_type IS NOT NULL)${proposed})
    AND NOT EXISTS (SELECT 1 FROM debt_entries pe WHERE pe.transaction_id = ${t}.id AND pe.kind = 'payment' AND pe.voided_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM transaction_field_values rv JOIN fields rf ON rf.id = rv.field_id WHERE rv.transaction_id = ${t}.id AND rf.role = 'reference' AND trim(rv.value_text) <> '')
    AND NOT ${voucher(`vl.transaction_id = ${t}.id`)}
    AND NOT ${voucher(`vl.transaction_id IN (SELECT go.transaction_id FROM transaction_groups g JOIN transaction_groups go ON go.group_id = g.group_id WHERE g.transaction_id = ${t}.id)`)}
    AND NOT ${voucher(`vl.debt_entry_id IN (SELECT de.id FROM debt_entries de WHERE de.transaction_id = ${t}.id AND de.voided_at IS NULL)`)})`;
};

/**
 * Lo mismo para una compra a crédito (`e`: su línea de la deuda, `d`: la deuda): el cargo de lo que debo que no movió
 * dinero, con ITBIS o con una categoría del 606. No es un movimiento, así que no sale en Movimientos: se cuenta aparte.
 */
export const creditReceiptMissingSql = (e: string, d: string): string => `(${d}.side = 'owe' AND ${e}.kind = 'charge' AND ${e}.transaction_id IS NULL AND ${e}.voided_at IS NULL
    AND (EXISTS (SELECT 1 FROM debt_entry_taxes x JOIN taxes k ON k.id = x.tax_id WHERE x.debt_entry_id = ${e}.id AND k.kind = 'vat')
      OR EXISTS (SELECT 1 FROM option_fiscal o WHERE o.option_id = ${e}.category_option_id AND o.purchase_type IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM voucher_links vl JOIN vouchers vc ON vc.id = vl.voucher_id WHERE vc.voided_at IS NULL AND vl.debt_entry_id = ${e}.id))`;

/** De una cifra a sus movimientos (docs/ARCHITECTURE.md 3.4): lo que liga un movimiento con otra cosa. */
function linkConditions(f: TxFilter, t: string, ws: string, p: Params): string[] {
  const out: string[] = [];
  const among = (subquery: string) => out.push(`${t}.id IN (${subquery})`);
  // En un solo parámetro: una selección puede tener más ids que parámetros admite SQLite.
  if (f.ids !== undefined) among(`SELECT value FROM json_each(${p.add(JSON.stringify(f.ids))})`);
  if (f.taxIds && f.taxIds.length > 0) among(`SELECT x.transaction_id FROM transaction_taxes x WHERE x.tax_id IN (${p.list(f.taxIds)})`);
  if (f.groupId !== undefined) among(`SELECT x.transaction_id FROM transaction_groups x WHERE x.group_id = ${p.add(f.groupId)}`);
  if (f.statementId !== undefined) among(`SELECT x.transaction_id FROM statement_items x WHERE x.statement_id = ${p.add(f.statementId)}`);
  if (f.debtId !== undefined) {
    among(`SELECT x.transaction_id FROM debt_entries x WHERE x.debt_id = ${p.add(f.debtId)} AND x.transaction_id IS NOT NULL AND x.voided_at IS NULL`);
  }
  if (f.invoiceId !== undefined) {
    among(`SELECT x.transaction_id FROM invoice_payments ip JOIN debt_entries x ON x.id = ip.debt_entry_id
      WHERE ip.invoice_id = ${p.add(f.invoiceId)} AND x.transaction_id IS NOT NULL AND x.voided_at IS NULL`);
  }
  if (f.scheduleId !== undefined) among(`SELECT x.transaction_id FROM schedule_occurrences x WHERE x.schedule_id = ${p.add(f.scheduleId)} AND x.transaction_id IS NOT NULL`);
  if (f.ledgerAccountId !== undefined) out.push(ledgerAccountSql(t, f.ledgerAccountId, (v) => p.add(v)));
  const flag = (value: boolean | undefined, sql: string) => {
    if (value !== undefined) out.push(value ? sql : `NOT ${sql}`);
  };
  flag(f.reconciled, reconciledSql(t));
  flag(f.hasAttachment, attachedSql(t));
  flag(f.incomplete, incompleteSql(t, ws));
  flag(f.receiptMissing, receiptMissingSql(t));
  return out;
}

/**
 * Compila un filtro. Siempre incluye el espacio; el estado por defecto es 'active'.
 * Listas vacías (accountIds: [], kinds: [], taxIds: [], optionIds: []) significan "sin restricción" (chip limpio). `ids`
 * es la excepción: una selección vacía no trae nada.
 */
export function compileFilter(filter: TxFilter, ctx: CompileFilterContext): CompiledFilter {
  const t = ctx.alias ?? 't';
  const prefix = ctx.paramPrefix ?? 'f';
  if (!IDENT.test(t)) throw new RangeError(`alias inválido: ${t}`);
  if (!IDENT.test(prefix)) throw new RangeError(`prefijo inválido: ${prefix}`);
  const p = new Params(prefix);
  const ws = p.add(ctx.workspaceId);
  // Con uno de estos criterios se va directo a sus movimientos. SQLite no sabe que son pocos y recorrería el espacio
  // entero por su índice: el + le quita esa salida.
  const few = [filter.ids, filter.taxIds?.[0], filter.groupId, filter.statementId, filter.debtId, filter.invoiceId, filter.scheduleId].some((x) => x !== undefined);
  const where: string[] = [`${few ? '+' : ''}${t}.workspace_id = ${ws}`];

  const status = filter.status ?? 'active';
  if (status !== 'all') where.push(`${t}.status = ${p.add(status)}`);

  const period = resolvePeriod(filter.period, ctx.clock);
  if (period.from !== null) where.push(`${t}.date >= ${p.add(period.from)}`);
  if (period.to !== null) where.push(`${t}.date <= ${p.add(period.to)}`);

  if (filter.accountIds && filter.accountIds.length > 0) {
    where.push(`${t}.account_id IN (${p.list(filter.accountIds)})`);
  }
  if (filter.kinds && filter.kinds.length > 0) where.push(`${t}.kind IN (${p.list(filter.kinds)})`);
  if (filter.amount?.min !== undefined) where.push(`${t}.amount_minor >= ${p.add(filter.amount.min)}`);
  if (filter.amount?.max !== undefined) where.push(`${t}.amount_minor <= ${p.add(filter.amount.max)}`);

  if (filter.text !== undefined && filter.text.trim() !== '') {
    where.push(...textConditions(filter.text, { t, ws, today: ctx.clock.today(), rules: ctx.clock.rules, add: (v) => p.add(v), unnamed: ctx.unnamed }));
  }
  if (filter.batchId !== undefined) where.push(`${t}.id IN (${batchRowsSql(p.add(filter.batchId))})`);
  where.push(...linkConditions(filter, t, ws, p));

  for (const cond of filter.fields ?? []) {
    const sql = fieldCondition(cond, t, p);
    if (sql !== null) where.push(sql);
  }
  return { where: where.join(' AND '), params: p.values };
}
