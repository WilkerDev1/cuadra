// Todo lo que cuelga de una opción de lista, además de los movimientos: fijos, ficha del contacto, deudas, facturas,
// comprobantes, presupuesto, enlace contable, impuestos y san. Lo usan borrar, desactivar, cambiar de papel y fusionar.
import { addDays } from '../dates';
import { DomainError } from '../errors';
import { loadBooks } from '../books/context';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, type ContactRecord, type LedgerLinkRecord } from '../sql/rows';
import type { Direction, FieldRole, Id, IsoDate, Warning } from '../types';
import type { TableName } from '../events';
import type { UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';

/**
 * Dónde puede estar una opción: [tabla, columna, condición]. Una prueba lo compara con las claves ajenas del esquema,
 * así que una tabla nueva que apunte a una opción no se puede olvidar.
 */
export const OPTION_USES: ReadonlyArray<readonly [table: TableName, column: string, where?: string]> = [
  ['transaction_field_values', 'value_option_id'],
  ['schedule_field_values', 'value_option_id'],
  ['field_options', 'merged_into_id'],
  ['contacts', 'option_id'],
  ['debts', 'contact_option_id'],
  ['debt_entries', 'category_option_id'],
  ['invoices', 'contact_option_id'],
  ['invoices', 'category_option_id'],
  ['vouchers', 'contact_option_id'],
  ['budget_lines', 'option_id'],
  ['option_taxes', 'option_id'],
  ['option_fiscal', 'option_id'],
  ['sans', 'holder_option_id'],
  ['ledger_links', 'source_id', "source IN ('option_in', 'option_out')"],
];
/** Las tablas de esos usos: cuando cambia una, puede cambiar lo que se deja borrar. */
export const OPTION_USE_TABLES: readonly TableName[] = [...new Set(OPTION_USES.map(([table]) => table))];
/** Lo que solo tiene sentido con el papel que tiene su campo: valores y fijos valen con cualquiera. */
const ROLE_USES = OPTION_USES.slice(3);

const countSql = (uses: typeof OPTION_USES, options: string): string =>
  uses.map(([table, column, where]) => `(SELECT COUNT(*) FROM ${table} WHERE ${column} IN (${options})${where === undefined ? '' : ` AND ${where}`})`).join(' + ');

/** Cuántas veces se usa una opción en todo el libro. */
export async function countOptionUses(tx: Pick<SqlExecutor, 'get'>, optionId: Id): Promise<number> {
  return Number((await tx.get<{ n: number }>(`SELECT ${countSql(OPTION_USES, ':id')} AS n`, { id: optionId }))?.n ?? 0);
}

/**
 * De esos usos, cuándo siguen contando para retirar una opción recién creada: lo anulado, terminado o cerrado ya no.
 * `null`: nunca (la ficha es suya). Lo que no está aquí cuenta siempre.
 */
const STANDS: Readonly<Partial<Record<TableName, string | null>>> = {
  transaction_field_values: "transaction_id IN (SELECT id FROM transactions WHERE status = 'active')",
  schedule_field_values: 'schedule_id IN (SELECT id FROM schedules WHERE ended_at IS NULL)',
  contacts: null,
  debts: `(settled_at IS NULL OR EXISTS (SELECT 1 FROM debt_entries e LEFT JOIN transactions t ON t.id = e.transaction_id
      WHERE e.debt_id = debts.id AND e.voided_at IS NULL AND t.status IS NOT 'voided'))`,
  debt_entries: 'voided_at IS NULL',
  vouchers: 'voided_at IS NULL',
  budget_lines: 'amount_minor > 0',
  sans: 'closed_at IS NULL',
};

/** Cuántas cosas en pie usan una opción. */
export async function countStandingUses(tx: Pick<SqlExecutor, 'get'>, optionId: Id): Promise<number> {
  const uses = OPTION_USES.flatMap(([table, column, where]) => {
    const stands = STANDS[table];
    return stands === null ? [] : [[table, column, [where, stands].filter((x) => x !== undefined).join(' AND ') || '1'] as const];
  });
  return Number((await tx.get<{ n: number }>(`SELECT ${countSql(uses, ':id')} AS n`, { id: optionId }))?.n ?? 0);
}

/** Las opciones de un campo que usa algo que no es un movimiento: un fijo, una ficha, una deuda, un tope, un impuesto… */
export async function optionsUsedElsewhere(tx: Pick<SqlExecutor, 'all'>, fieldId: Id): Promise<Id[]> {
  const used = OPTION_USES.slice(1).map(([table, column, where]) => `id IN (SELECT ${column} FROM ${table} WHERE ${column} IS NOT NULL${where === undefined ? '' : ` AND ${where}`})`);
  return (await tx.all<{ id: string }>(`SELECT id FROM field_options WHERE field_id = ? AND (${used.join(' OR ')})`, [fieldId])).map((r) => r.id);
}

/** Usos de las opciones de un campo que dependen de su papel (fichas, deudas, facturas, presupuesto, enlaces). */
export async function countRoleUses(tx: Pick<SqlExecutor, 'get'>, fieldId: Id): Promise<number> {
  return Number((await tx.get<{ n: number }>(`SELECT ${countSql(ROLE_USES, 'SELECT id FROM field_options WHERE field_id = :id')} AS n`, { id: fieldId }))?.n ?? 0);
}

/** Papeles que solo puede tener un campo activo: con dos, no se sabría cuál es «la categoría» o «la persona». */
const UNIQUE_ROLES: ReadonlySet<FieldRole> = new Set(['category', 'contact', 'payment_method', 'reference']);

/** Lo comprueba el servicio y no un índice: un libro de antes puede tener dos, y tiene que seguir abriendo. */
export async function assertRoleFree(tx: Pick<SqlExecutor, 'get'>, workspaceId: Id, role: FieldRole | null, exceptId: Id | null): Promise<void> {
  if (role === null || !UNIQUE_ROLES.has(role)) return;
  const other = await tx.get<{ id: string; label: string }>(
    'SELECT id, label FROM fields WHERE workspace_id = ? AND role = ? AND deactivated_at IS NULL AND id IS NOT ? LIMIT 1',
    [workspaceId, role, exceptId],
  );
  if (other) throw new DomainError('role_in_use', { role, fieldId: other.id, label: other.label });
}

/** Lo que seguirá mirando a una opción desactivada. null: nada. */
export async function optionLinksWarning(tx: Pick<SqlExecutor, 'get'>, optionId: Id): Promise<Warning | null> {
  const r = await tx.get<{ schedules: number; others: number }>(
    `SELECT (SELECT COUNT(DISTINCT s.id) FROM schedule_field_values v JOIN schedules s ON s.id = v.schedule_id WHERE v.value_option_id = :id AND s.ended_at IS NULL) AS schedules,
       EXISTS (SELECT 1 FROM budget_lines b WHERE b.option_id = :id AND b.amount_minor > 0 AND NOT EXISTS (
           SELECT 1 FROM budget_lines n WHERE n.option_id = b.option_id AND n.direction = b.direction AND n.from_month > b.from_month))
         OR EXISTS (SELECT 1 FROM option_taxes WHERE option_id = :id)
         OR EXISTS (SELECT 1 FROM ledger_links WHERE source_id = :id AND source IN ('option_in', 'option_out')) AS others`,
    { id: optionId },
  );
  const schedules = Number(r?.schedules ?? 0);
  return schedules === 0 && Number(r?.others ?? 0) === 0 ? null : { code: 'option_has_links', optionId, schedules };
}

type Changes = AuditRecordInput['changes'];

/**
 * La parte de fusionar que no son movimientos. Se mueve lo que sigue vivo (fijos, deudas, borradores, comprobantes de
 * meses abiertos) y no se toca lo cerrado, lo emitido ni los cargos: se leen por el destino (canonical.ts). El
 * presupuesto tampoco se escribe: budgets.ts ya suma, mes a mes, los topes de las que absorbió.
 */
export async function mergeOptionLinks(ctx: UowCtx, input: { workspaceId: Id; source: { id: Id }; target: { id: Id; label: string }; closed: IsoDate | null }): Promise<Changes> {
  const { workspaceId, source, target, closed } = input;
  const changes: Changes = [];
  const pair = { source: source.id, target: target.id };
  const move = async (table: 'debts' | 'invoices' | 'vouchers' | 'sans', column: string, where: string, params: Record<string, string | null> = {}) => {
    const rows = await ctx.tx.all<{ id: string }>(`SELECT id FROM ${table} WHERE ${column} = :source AND ${where} ORDER BY id`, { source: source.id, ...params });
    if (rows.length === 0) return;
    await ctx.tx.runMany(`UPDATE ${table} SET ${column} = ?, updated_at = ? WHERE id = ?`, rows.map((r) => [target.id, ctx.clock.now().toISOString(), r.id]));
    changes.push(...rows.map((r) => ({ entityId: r.id, path: column, old: source.id, new: target.id })));
    ctx.touch(table);
  };

  const contacts = await ctx.tx.all<ContactRecord>(`SELECT ${selectColumns('contacts')} FROM contacts WHERE option_id IN (:source, :target)`, pair);
  await mergeContact(ctx, workspaceId, contacts.find((c) => c.option_id === source.id), contacts.find((c) => c.option_id === target.id), target.id, changes);

  const schedules = await ctx.tx.all<{ schedule_id: string; field_id: string }>('SELECT schedule_id, field_id FROM schedule_field_values WHERE value_option_id = ? ORDER BY schedule_id', [source.id]);
  if (schedules.length > 0) {
    // También los terminados: si se reabre su deuda, lo próximo que registren sale con la opción nueva.
    await ctx.tx.run('UPDATE schedule_field_values SET value_option_id = :target WHERE value_option_id = :source', pair);
    changes.push(...schedules.map((s) => ({ entityId: s.schedule_id, path: `field:${s.field_id}`, old: source.id, new: target.id })));
    ctx.touch('schedule_field_values');
  }
  await move('debts', 'contact_option_id', '1');
  await move('sans', 'holder_option_id', '1');
  await move('invoices', 'contact_option_id', "status = 'draft'");
  await move('invoices', 'category_option_id', "status = 'draft'");
  // El de una factura propia es copia de ella: se queda como se emitió.
  await move('vouchers', 'contact_option_id', `source <> 'invoice' AND CASE WHEN substr(doc_date, 1, 7) = report_month THEN doc_date
      ELSE date(report_month || '-01', '+1 month', '-1 day') END > :closed`, { closed: closed ?? '' });
  if (await inheritAccounting(ctx, workspaceId, source.id, target.id, closed, changes)) {
    ctx.warn({ code: 'merge_links_differ', optionId: target.id, name: target.label });
  }
  return changes;
}

const FILLED = ['legal_name', 'phone', 'email', 'address', 'notes', 'credit_days', 'credit_limit_minor'] as const;
const CARD_COLUMNS: ReadonlySet<string> = new Set(['kind', 'tax_id_kind', 'tax_id', ...FILLED]);
const BLANK = { kind: 'other', legal_name: '', tax_id_kind: null, tax_id: null, phone: '', email: '', address: '', notes: '', credit_days: null, credit_limit_minor: null };

/** Una sola ficha: manda la del destino y lo que le falta sale de la otra. Dos documentos distintos son dos personas. */
async function mergeContact(ctx: UowCtx, workspaceId: Id, from: ContactRecord | undefined, to: ContactRecord | undefined, targetId: Id, changes: Changes): Promise<void> {
  if (from === undefined) return;
  if (from.tax_id !== null && to !== undefined && to.tax_id !== null && from.tax_id !== to.tax_id) {
    throw new DomainError('contact_exists', { reason: 'tax_id', contactId: targetId });
  }
  const now = ctx.clock.now().toISOString();
  const before: ContactRecord = to ?? { ...BLANK, option_id: targetId, workspace_id: workspaceId, created_at: now, updated_at: now };
  const next: ContactRecord = { ...before };
  for (const column of FILLED) if (next[column] === '' || next[column] === null) Object.assign(next, { [column]: from[column] });
  if (next.tax_id === null) Object.assign(next, { tax_id: from.tax_id, tax_id_kind: from.tax_id_kind });
  // Quien era cliente en una y suplidor en la otra es las dos cosas.
  if (next.kind === 'other') next.kind = from.kind;
  else if (from.kind !== 'other' && from.kind !== next.kind) next.kind = 'both';

  const changed = (['kind', 'tax_id_kind', 'tax_id', ...FILLED] as const).filter((c) => next[c] !== before[c]);
  if (to === undefined) await ctx.tx.run(insertSql('contacts'), recordValues('contacts', next));
  else if (changed.length > 0) {
    await ctx.tx.run(`UPDATE contacts SET ${changed.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE option_id = ?`, [...changed.map((c) => next[c]), now, targetId]);
  }
  changes.push(...changed.map((c) => ({ entityId: targetId, path: `contact:${c}`, old: before[c], new: next[c] })));
  // El documento es de una sola ficha: si no, al buscarlo saldrían dos personas.
  if (from.tax_id !== null) {
    await ctx.tx.run('UPDATE contacts SET tax_id = NULL, tax_id_kind = NULL, updated_at = ? WHERE option_id = ?', [now, from.option_id]);
    changes.push({ entityId: from.option_id, path: 'contact:tax_id', old: from.tax_id, new: null }, { entityId: from.option_id, path: 'contact:tax_id_kind', old: from.tax_id_kind, new: null });
  }
  if (to === undefined || changed.length > 0 || from.tax_id !== null) ctx.touch('contacts');
}

/**
 * Cuenta contable, impuestos propuestos y tipo fiscal: gana el destino; si no tiene, hereda. Con un periodo cerrado,
 * el enlace heredado vale desde el día siguiente. Devuelve si alguno era distinto y se quedó el del destino.
 */
async function inheritAccounting(ctx: UowCtx, workspaceId: Id, source: Id, target: Id, closed: IsoDate | null, changes: Changes): Promise<boolean> {
  let differ = false;
  const pair = { source, target };
  const links = await ctx.tx.all<LedgerLinkRecord>(
    `SELECT ${selectColumns('ledger_links')} FROM ledger_links WHERE workspace_id = :ws AND source_id IN (:source, :target) AND source IN ('option_in', 'option_out') ORDER BY from_date`,
    { ws: workspaceId, ...pair },
  );
  if (links.some((l) => l.source_id === source)) {
    const { chart } = await loadBooks(ctx.tx, workspaceId);
    const today = ctx.clock.today();
    for (const direction of ['in', 'out'] as const satisfies readonly Direction[]) {
      const of = (id: Id) => links.filter((l) => l.source_id === id && l.source === `option_${direction}`);
      const own = of(source);
      if (own.length === 0) continue;
      const mine = chart.linkOf({ to: 'option', id: target, direction }, today);
      if (of(target).length > 0 || mine.how !== 'none') {
        differ ||= mine.account.id !== chart.linkOf({ to: 'option', id: source, direction }, today).account.id;
        continue;
      }
      const start = closed === null ? null : addDays(closed, 1);
      const current = start === null ? undefined : own.filter((l) => l.from_date <= start).at(-1);
      const rows = start === null ? own : [...(current === undefined ? [] : [{ ...current, from_date: start }]), ...own.filter((l) => l.from_date > start)];
      for (const l of rows) {
        await ctx.tx.run(insertSql('ledger_links'), recordValues('ledger_links', { ...l, source_id: target }));
        changes.push({ entityId: target, path: `link:${l.source}:${l.from_date}`, new: l.ledger_account_id });
      }
      if (rows.length > 0) ctx.touch('ledger_links');
    }
  }

  const taxes = await ctx.tx.all<{ option_id: string; direction: Direction; tax_id: string }>('SELECT option_id, direction, tax_id FROM option_taxes WHERE option_id IN (:source, :target) ORDER BY tax_id', pair);
  for (const direction of ['in', 'out'] as const) {
    const of = (id: Id) => taxes.filter((x) => x.option_id === id && x.direction === direction).map((x) => x.tax_id);
    const [from, to] = [of(source), of(target)];
    if (from.length === 0) continue;
    if (to.length > 0) {
      differ ||= from.join() !== to.join();
      continue;
    }
    await ctx.tx.runMany(insertSql('option_taxes'), from.map((tax_id) => recordValues('option_taxes', { option_id: target, direction, tax_id })));
    changes.push({ entityId: target, path: `taxes:${direction}`, new: from });
    ctx.touch('option_taxes');
  }

  const fiscal = await ctx.tx.all<{ option_id: string; purchase_type: number | null; income_type: number | null }>('SELECT option_id, purchase_type, income_type FROM option_fiscal WHERE option_id IN (:source, :target)', pair);
  const from = fiscal.find((f) => f.option_id === source);
  if (from !== undefined) {
    const to = fiscal.find((f) => f.option_id === target);
    const clash = (['purchase_type', 'income_type'] as const).some((c) => to != null && to[c] !== null && from[c] !== null && to[c] !== from[c]);
    differ ||= clash;
    const next = { purchase_type: to?.purchase_type ?? from.purchase_type, income_type: to?.income_type ?? from.income_type };
    const fields = (['purchase_type', 'income_type'] as const).filter((c) => next[c] !== (to?.[c] ?? null));
    if (fields.length > 0) {
      await ctx.tx.run(
        `${insertSql('option_fiscal')} ON CONFLICT (option_id) DO UPDATE SET purchase_type = excluded.purchase_type, income_type = excluded.income_type, updated_at = excluded.updated_at`,
        recordValues('option_fiscal', { option_id: target, ...next, updated_at: ctx.clock.now().toISOString() }),
      );
      changes.push(...fields.map((c) => ({ entityId: target, path: `fiscal:${c}`, old: to?.[c] ?? null, new: next[c] })));
      ctx.touch('option_fiscal');
    }
  }
  return differ;
}

const TABLES_WITH: Readonly<Record<string, readonly string[]>> = {
  contact_option_id: ['debts', 'invoices', 'vouchers'],
  holder_option_id: ['sans'],
  category_option_id: ['invoices'],
};

/**
 * Devuelve a cada una lo suyo, leyendo del historial lo que pasó la fusión. Lo que se cambió después, y lo que quedó en un
 * periodo cerrado, se respeta: solo vuelve lo que sigue como la fusión lo dejó.
 */
export async function splitOptionLinks(ctx: UowCtx, input: { source: Id; target: Id; closed: IsoDate | null; merged: ReadonlyArray<{ entityId: Id | null; path: string; old?: unknown; new?: unknown }> }): Promise<Changes> {
  const { source, target, closed } = input;
  const now = ctx.clock.now().toISOString();
  const changes: Changes = [];
  for (const c of input.merged) {
    const id = c.entityId;
    if (id === null) continue;
    const back = (table: TableName) => {
      changes.push({ entityId: id, path: c.path, old: c.new, new: c.old });
      ctx.touch(table);
    };
    if (c.path.startsWith('field:')) {
      const params = { source, target, id, field: c.path.slice('field:'.length) };
      const tx = await ctx.tx.run(
        `UPDATE transaction_field_values SET value_option_id = :source WHERE transaction_id = :id AND field_id = :field AND value_option_id = :target
           AND EXISTS (SELECT 1 FROM transactions t WHERE t.id = :id AND t.date > :closed)`,
        { ...params, closed: closed ?? '' },
      );
      if (tx.changes > 0) back('transaction_field_values');
      else if ((await ctx.tx.run('UPDATE schedule_field_values SET value_option_id = :source WHERE schedule_id = :id AND field_id = :field AND value_option_id = :target', params)).changes > 0) back('schedule_field_values');
    } else if (c.path in TABLES_WITH) {
      for (const table of TABLES_WITH[c.path]!) {
        const open = table === 'invoices' ? " AND status = 'draft'" : '';
        if ((await ctx.tx.run(`UPDATE ${table} SET ${c.path} = ?, updated_at = ? WHERE id = ? AND ${c.path} = ?${open}`, [source, now, id, target])).changes > 0) back(table as TableName);
      }
    } else if (c.path === 'merged_into_id' && id !== source) {
      if ((await ctx.tx.run('UPDATE field_options SET merged_into_id = ?, updated_at = ? WHERE id = ? AND merged_into_id = ?', [source, now, id, target])).changes > 0) back('field_options');
    }
  }
  // La ficha: primero suelta la que lo heredó y luego lo recupera la otra, que un documento es de una sola.
  for (const card of [target, source]) {
    const rows = input.merged.filter((c) => c.entityId === card && c.path.startsWith('contact:')).map((c) => ({ ...c, column: c.path.slice('contact:'.length) }));
    const current = await ctx.tx.get<Record<string, string | number | null>>(`SELECT ${selectColumns('contacts')} FROM contacts WHERE option_id = ?`, [card]);
    const mine = rows.filter((c) => CARD_COLUMNS.has(c.column) && current !== undefined && current[c.column] === (c.new ?? null));
    if (mine.length === 0) continue;
    await ctx.tx.run(`UPDATE contacts SET ${mine.map((c) => `${c.column} = ?`).join(', ')}, updated_at = ? WHERE option_id = ?`, [...mine.map((c) => (c.old ?? null) as string | number | null), now, card]);
    changes.push(...mine.map((c) => ({ entityId: card, path: c.path, old: c.new, new: c.old })));
    ctx.touch('contacts');
  }
  return changes;
}
