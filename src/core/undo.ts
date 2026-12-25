// Deshacer desde el historial. Cada acción ya dice qué cambió, con lo de antes: de ahí salen los pasos inversos, que son
// los servicios de siempre. No hay otra lista que guardar ni que se pueda quedar vieja.
//
// Un grupo (lo que hizo el asistente de una vez) se deshace entero o nada, del último paso al primero y dentro de
// `compose`. Si alguien cambió algo de eso después, no se toca y se dice.
//
// `INVERSES` tiene TODOS los mensajes del historial: uno nuevo sin inversa ni motivo no pasa las pruebas (undo.test.ts).
import { createCompose, entriesOf } from './compose';
import { DomainError } from './errors';
import type { ComposedCuadra, Services } from './index';
import type { SqlDriver, SqlExecutor } from './ports';
import type { ObligationKey } from './fiscal/do/obligations';
import { diffTransaction, undoneGroups } from './services/audit';
import { filedWith } from './services/fiscal-month';
import type { VoucherTarget } from './services/voucher-store';
import { VOUCHER_COLUMNS } from './services/vouchers';
import type { Actor, AuditEntry, FieldValue, Id, IsoDate, Minor, Mutation, Transaction, Warning } from './types';
import { readTx, type CoreDeps } from './uow';

/** Lo que se deshizo y lo que se quedó como está, con su motivo (los de un cambio en bloque, o `changed_later`). */
export interface UndoReport {
  done: number;
  kept: Array<{ reason: string; count: number }>;
}

/** Lo que no se puede borrar y queda a la vista: la cuenta archivada, la meta o el san cerrados, el fijo terminado, el arqueo. */
export type UndoLeaves = 'archived' | 'closed' | 'ended' | 'count';
/** `person`: habla con la DGII, cierra algo o es de ajustes, y lo hace la persona en su pantalla. `undo`: ya era una vuelta atrás. `missing`: no tiene. `nothing`: no anotó nada que se pueda quitar. */
export type NoUndo = 'person' | 'undo' | 'missing' | 'nothing';
/** Todo lo que un grupo nombra: es lo que se busca en lo presentado. */
const thingsIn = (entries: readonly AuditEntry[]): Set<Id> =>
  new Set(entries.flatMap((e) => [e.entityId, ...e.changes.flatMap((l) => [l.entityId ?? null, l.path.startsWith('entry:') ? after(l.path, 'entry:') : null])]).filter((x) => x !== null));

/** Lo que pasará al deshacer, para decirlo antes. */
export interface UndoOutlook {
  can: boolean;
  why: NoUndo | null;
  leaves: UndoLeaves[];
  /** Lo que ya se marcó como presentado llevando algo de esto: no impide deshacer, pero el mes dejará de coincidir. */
  filed?: Array<{ obligation: ObligationKey; period: string }>;
}

/** `filed`: lo presentado que llevaba algo de lo que se quitó (el 606 de ese mes ya no coincide). */
export type GroupUndo = { status: 'undone'; group: Id; entries: AuditEntry[]; warnings: Warning[]; filed?: UndoOutlook['filed'] } | { status: 'already'; group: Id };

export interface UndoService {
  /** Deshace lo que se hizo a varias cosas de una vez: un cambio en bloque, unos fijos, un reparto. Lo que se tocó después se respeta y se cuenta. */
  action(actionId: Id): Promise<Mutation<UndoReport>>;
  /**
   * Deshace un grupo, entero o nada. `changed_later` si algo de lo suyo cambió desde entonces (`entityId`, `path` y el
   * `message` de lo que lo cambió), `not_undoable` si un paso no tiene vuelta. Repetirlo no hace nada.
   */
  group(actor: Actor | null, workspaceId: Id, group: Id): Promise<GroupUndo>;
  /** Qué pasará al deshacer un grupo, mirando también lo que se presentó con lo suyo (`undoOutlook` no ve la base). */
  outlook(workspaceId: Id, group: Id): Promise<UndoOutlook>;
}

// ── Piezas ───────────────────────────────────────────────────────────────────────────

type Line = AuditEntry['changes'][number];
type Plain = (c: ComposedCuadra, e: AuditEntry, driver: SqlDriver) => Promise<unknown>;
type Step = (c: ComposedCuadra, e: AuditEntry, driver: SqlDriver, renames: Renames) => Promise<unknown>;
/** `moved`: el paso cuando lo que nombra ya es otro porque deshacer lo de después lo devolvió a su cuenta. */
/** `empty`: el paso no escribe nada. Solo con estos no hay qué deshacer. */
type Inverse = { step: Step; moved?: Step; leaves?: UndoLeaves; empty?: true } | { never: NoUndo };

const stuck = (e: AuditEntry, why: NoUndo | 'differs') => new DomainError('not_undoable', { reason: why, message: e.message });
const later = (e: AuditEntry) => new DomainError('changed_later', { entityId: e.entityId, message: e.message });

const idsAt = (e: AuditEntry, path: string) => e.changes.flatMap((l) => (l.path === path && l.entityId != null ? [l.entityId] : []));
const born = (e: AuditEntry) => e.changes.flatMap((l) => (l.path === '*' && l.old == null && l.entityId != null ? [l.entityId] : []));
const own = (e: AuditEntry): Id => {
  if (e.entityId === null) throw stuck(e, 'missing');
  return e.entityId;
};
const after = (path: string, prefix: string) => path.slice(prefix.length);

/** Lo de antes de cada columna, con el nombre que le da el servicio. Lo que no se conozca no se deshace a medias. */
function olds(e: AuditEntry, names: Readonly<Record<string, string>>, skip: (l: Line) => boolean = () => false): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const l of e.changes) {
    if (skip(l)) continue;
    const name = names[l.path];
    if (name === undefined) throw stuck(e, 'missing');
    out[name] = l.old ?? null;
  }
  return out;
}

const active = async (driver: SqlDriver, table: 'transactions' | 'debts' | 'debt_entries', ids: readonly Id[]): Promise<Id[]> => {
  if (ids.length === 0) return [];
  const live = { transactions: "status = 'active'", debts: 'settled_at IS NULL', debt_entries: 'voided_at IS NULL' }[table];
  return (await driver.all<{ id: Id }>(`SELECT id FROM ${table} WHERE id IN (SELECT value FROM json_each(?)) AND ${live} ORDER BY id`, [JSON.stringify(ids)])).map((r) => r.id);
};

/**
 * Cambiar de cuenta anula el movimiento y crea otro, y volver, otro más. Aquí queda cuál es cada uno ahora, para que los
 * pasos anteriores del grupo hablen del que está.
 */
function createRenames() {
  const next = new Map<Id, Id>();
  const resolve = (id: Id): Id => (next.has(id) ? resolve(next.get(id)!) : id);
  return {
    add: (from: Id, to: Id) => void (from === to || next.set(from, to)),
    resolve,
    /** La misma acción, nombrando lo de ahora. Si no cambia nada, es el mismo objeto. */
    apply(e: AuditEntry): AuditEntry {
      const text = JSON.stringify({ ...e, id: null });
      const now = text.replace(UUID, resolve);
      return now === text ? e : { ...(JSON.parse(now) as AuditEntry), id: e.id };
    },
  };
}
type Renames = ReturnType<typeof createRenames>;

/** Devuelve cada movimiento a la cuenta de la que salió (`was` es el anulado al salir, `now` el que hay). */
async function moveBack(c: ComposedCuadra, driver: SqlDriver, renames: Renames, pairs: ReadonlyArray<{ was: Id; now: Id }>): Promise<void> {
  const marks = new Map<string, { statement: Id; line: Id | null; ids: Id[] }>();
  const other = async (id: Id) => (await driver.get<{ id: Id }>('SELECT o.id FROM transactions t JOIN transactions o ON o.transfer_group_id = t.transfer_group_id AND o.id <> t.id WHERE t.id = ?', [id]))?.id;
  const latest = async (tx: Id, live = '') => (await driver.get<{ id: Id }>(`SELECT id FROM debt_entries WHERE transaction_id = ? ${live} ORDER BY created_at DESC, id DESC LIMIT 1`, [tx]))?.id;
  const files = (tx: Id) => driver.all<{ id: Id; sha256: string; name: string }>('SELECT id, sha256, name FROM attachments WHERE transaction_id = ? AND removed_at IS NULL ORDER BY id', [tx]);

  for (const { was, now } of pairs) {
    const account = await c.accounts.get((await c.transactions.get(was)).accountId);
    // Volver a una cuenta archivada es dejarla como estaba: se abre para recibirlo y se vuelve a cerrar.
    if (account.archivedAt !== null) await c.accounts.unarchive(account.id);
    const back = (await c.transactions.moveToAccount(now, account.id)).value;
    if (account.archivedAt !== null) await c.accounts.archive(account.id, { restore: true });

    const sides: Array<[Id, Id]> = [[was, back.id]];
    const [a, b] = [await other(was), await other(back.id)];
    if (a !== undefined && b !== undefined) sides.push([a, b]);
    for (const [from, to] of sides) {
      renames.add(from, to);
      const [entry, its] = [await latest(from), await latest(to, 'AND voided_at IS NULL')];
      if (entry !== undefined && its !== undefined) renames.add(entry, its);
      const copies = await files(to);
      for (const f of await files(from)) {
        const at = copies.findIndex((x) => x.sha256 === f.sha256 && x.name === f.name);
        if (at >= 0) renames.add(f.id, copies.splice(at, 1)[0]!.id);
      }
      // La marca de una conciliación abierta sigue en el anulado: vuelve a estar puesta en el que regresa.
      const item = await driver.get<{ statement: Id; line: Id | null }>(
        "SELECT i.statement_id AS statement, i.line_id AS line FROM statement_items i JOIN statements s ON s.id = i.statement_id AND s.status = 'open' WHERE i.transaction_id = ?",
        [from],
      );
      if (item === undefined) continue;
      const key = `${item.statement} ${item.line}`;
      marks.set(key, { ...item, ids: [...(marks.get(key)?.ids ?? []), to] });
    }
  }
  for (const { statement, line, ids } of marks.values()) {
    if (line === null) {
      await c.reconciliation.mark(statement, ids);
      continue;
    }
    const found = (await c.reconciliation.get(statement)).lines.find((l) => l.id === line)!;
    const kept = await active(driver, 'transactions', found.movements.map((m) => m.id));
    await c.reconciliation.match(statement, [{ lineIds: [line, ...found.groupLineIds], transactionIds: [...kept, ...ids] }]);
  }
}

const undoMove: Step = async (c, e, driver, renames) => {
  const now = e.params?.['toTransactionId'] as Id;
  const befores = await Promise.all(idsAt(e, 'status').map((id) => c.transactions.get(id)));
  const { direction } = await c.transactions.get(now);
  const was = befores.find((t) => t.direction === direction);
  if (was === undefined) throw stuck(e, 'differs');
  await moveBack(c, driver, renames, [{ was: was.id, now }]);
};
/** El mismo orden une cada anulado con el que nació en la otra cuenta. */
const undoBulkMove: Step = async (c, e, driver, renames) => {
  const [was, now] = [idsAt(e, 'status'), born(e)];
  if (was.length !== now.length) throw stuck(e, 'differs');
  await moveBack(c, driver, renames, was.map((id, i) => ({ was: id, now: now[i]! })));
};

const oldReason = (e: AuditEntry, id?: Id): string | undefined =>
  (e.changes.find((l) => l.path === 'void_reason' && (id === undefined || l.entityId === id))?.old as string | null | undefined) ?? undefined;

/**
 * Anula lo que la acción puso en pie: lo capturado o importado junto, y lo que de ello se había pasado a otra cuenta. De un
 * lote recuperado, solo lo que se recuperó: lo demás ya estaba así.
 */
/** Los movimientos que un lote creó al guardarse o importarse: los que se le añadieron después son de su propia acción. */
const createdRows = async (driver: SqlDriver, batchIds: readonly Id[]): Promise<Id[]> =>
  (
    await driver.all<{ id: Id }>(
      `SELECT t.id FROM transactions t WHERE t.batch_id IN (SELECT value FROM json_each(?)) AND NOT EXISTS (
         SELECT 1 FROM audit_log_changes c JOIN audit_log a ON a.id = c.action_id WHERE c.entity_id = t.id AND c.path = '*' AND a.message = 'audit.batch.append')`,
      [JSON.stringify(batchIds)],
    )
  ).map((r) => r.id);

const voidBatch: Step = async (c, e, driver, renames) => {
  const rows = e.message === 'audit.batch.restore' ? idsAt(e, 'status') : await createdRows(driver, [e.batchId!]);
  const live = await active(driver, 'transactions', rows);
  if (live.length > 0) await c.batches.void(e.batchId!, oldReason(e), { only: live });
  for (const id of await active(driver, 'transactions', rows.map(renames.resolve))) await c.transactions.void(id);
};
/** De un lote anulado, vuelve lo que esta acción anuló: lo que ya estaba anulado antes se queda. */
const restoreBatch: Step = async (c, e) => c.batches.restore(e.batchId!, { only: idsAt(e, 'status') });

/** Anula lo que nació en la acción: movimientos con lo que cuelga de ellos, líneas de deuda y deudas. */
const voidBorn: Plain = async (c, e, driver) => {
  const ids = born(e);
  // De uno en uno: al anular un lado de una transferencia o una parte de una compra cae la otra.
  for (let [next] = await active(driver, 'transactions', ids); next !== undefined; [next] = await active(driver, 'transactions', ids)) await c.transactions.void(next);
  for (const id of await active(driver, 'debt_entries', bornEntries(e))) {
    // La de un movimiento anulado ya no cuenta, y no se anula aparte.
    if ((await driver.get("SELECT 1 FROM debt_entries e JOIN transactions t ON t.id = e.transaction_id WHERE e.id = ? AND t.status = 'voided'", [id])) === undefined) await c.debts.voidEntry(id);
  }
  // Una libreta no se borra: vacía y cerrada, deja de salir.
  for (const id of await active(driver, 'debts', ids)) await c.debts.settle(id, 'paid');
};

/** Cómo era un movimiento, según las líneas de lo que lo cambió (las rutas de `diffTransaction`). */
function wasBefore(now: Transaction, lines: readonly Line[]): Transaction {
  const was: Transaction = { ...now, values: { ...now.values }, taxes: [...now.taxes] };
  const plain = { kind: 'kind', direction: 'direction', amount_minor: 'amountMinor', date: 'date', description: 'description', notes: 'notes', status: 'status', void_reason: 'voidReason' } as const;
  for (const { path, old } of lines) {
    if (path in plain) Object.assign(was, { [plain[path as keyof typeof plain]]: old });
    else if (path.startsWith('field:')) {
      if (old == null) delete was.values[after(path, 'field:')];
      else was.values[after(path, 'field:')] = old as FieldValue;
    } else if (path.startsWith('tax:')) {
      const taxId = after(path, 'tax:');
      was.taxes = [...was.taxes.filter((x) => x.taxId !== taxId), ...(old == null ? [] : [{ taxId, ...(old as { baseMinor: Minor; amountMinor: Minor }) }])];
    }
  }
  if (was.kind !== 'transfer' && was.kind !== 'opening') was.direction = was.kind === 'income' ? 'in' : 'out';
  return was;
}

/** Los valores de `was`, con null en lo que ahora tiene y antes no. */
const valuesOf = (now: Transaction, was: Transaction): Record<Id, FieldValue | null> => ({ ...Object.fromEntries(Object.keys(now.values).map((f) => [f, null])), ...was.values });

/** Las líneas de cada movimiento que la acción cambió sin crearlo. */
async function edited(e: AuditEntry, driver: SqlDriver): Promise<Map<Id, Line[]>> {
  const fresh = new Set(born(e));
  const ids = [...new Set(e.changes.flatMap((l) => (l.entityId == null || fresh.has(l.entityId) ? [] : [l.entityId])))];
  const known = new Set((await driver.all<{ id: Id }>('SELECT id FROM transactions WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(ids)])).map((r) => r.id));
  return new Map(ids.filter((id) => known.has(id)).map((id) => [id, e.changes.filter((l) => l.entityId === id)]));
}

const differs = (now: Transaction, was: Transaction) => diffTransaction(now, was).some((l) => l.path !== 'void_reason');

/** Devuelve a cada movimiento lo que tenía, y comprueba que quedó igual. */
const restoreMovements: Plain = async (c, e, driver) => {
  const lines = await edited(e, driver);
  for (const [id, own] of lines) {
    const now = await c.transactions.get(id);
    const was = wasBefore(now, own);
    // El otro lado de una transferencia ya cambió con el primero.
    if (!differs(now, was)) continue;
    if (was.kind === 'opening') await c.transactions.setOpening(now.accountId, { amountMinor: was.amountMinor, direction: was.direction, date: was.date });
    else {
      const taxed = own.some((l) => l.path.startsWith('tax:') || l.path === 'amount_minor') && (now.taxes.length > 0 || was.taxes.length > 0);
      await c.transactions.update(id, {
        ...(was.kind === now.kind || was.kind === 'transfer' ? {} : { kind: was.kind }), ...(was.amountMinor === now.amountMinor ? {} : { amountMinor: was.amountMinor }),
        date: was.date, description: was.description, notes: was.notes, values: valuesOf(now, was), ...(taxed ? { taxes: was.taxes } : {}),
      });
    }
  }
  for (const [id, own] of lines) {
    const now = await c.transactions.get(id);
    if (differs(now, wasBefore(now, own))) throw stuck(e, 'differs');
  }
};

/** Vuelve a repartir una compra como estaba. */
const restoreSplit: Step = async (c, e, driver) => {
  const lines = await edited(e, driver);
  const fresh = new Set(born(e));
  const any = [...lines.keys()][0] ?? born(e)[0];
  if (any === undefined) throw stuck(e, 'missing');
  const parts = (await c.transactions.splitOf(any))?.parts ?? [];
  const members = new Map([...parts, ...(await Promise.all([...lines.keys()].map((id) => c.transactions.get(id))))].map((t) => [t.id, t]));
  const before = [...members.values()].filter((t) => !fresh.has(t.id)).map((now) => ({ now, was: wasBefore(now, lines.get(now.id) ?? []) })).filter((p) => p.was.status === 'active').sort((a, b) => a.now.seq - b.now.seq);
  if (before.length === 0) throw stuck(e, 'missing');
  if (before.length === 1) {
    await c.transactions.unsplit(before[0]!.now.id);
    await restoreMovements(c, { ...e, changes: e.changes.filter((l) => l.entityId === before[0]!.now.id) }, driver);
    return;
  }
  const head = [...members.values()].find((t) => t.status === 'active')!;
  await c.transactions.split(head.id, {
    amountMinor: before.reduce((sum, p) => sum + p.was.amountMinor, 0),
    parts: before.map(({ now, was }) => ({ id: now.id, amountMinor: was.amountMinor, notes: was.notes, values: valuesOf(now, was), taxes: was.taxes })),
  });
  for (const { now, was } of before) if (differs(await c.transactions.get(now.id), was)) throw stuck(e, 'differs');
};

/** El lote con el que estaba anulado antes de `e`. null: lo habían anulado suelto. */
async function voidedWithBatch(driver: SqlDriver, e: AuditEntry, id: Id): Promise<Id | null> {
  const last = await driver.get<{ message: string; batch: Id | null }>(
    `SELECT a.message, a.batch_id AS batch FROM audit_log_changes c JOIN audit_log a ON a.id = c.action_id JOIN audit_chain k ON k.action_id = a.id
     WHERE c.entity_id = ? AND c.path = 'status' AND c.new_value = '"voided"' AND k.pos < (SELECT pos FROM audit_chain WHERE action_id = ?)
     ORDER BY k.pos DESC LIMIT 1`,
    [id, e.id],
  );
  return last?.message === 'audit.batch.void' ? last.batch : null;
}

/** Un movimiento anulado que vuelve, o al revés. El que se había anulado con su lote vuelve a ser cosa del lote. */
const toggleVoid = (to: 'active' | 'voided'): Step => async (c, e, driver) => {
  const batches = new Map<Id, Id[]>();
  for (const id of idsAt(e, 'status')) {
    const now = await c.transactions.get(id);
    if (now.status === to) continue;
    const batch = to === 'voided' ? await voidedWithBatch(driver, e, id) : null;
    if (to === 'active') await c.transactions.restore(id);
    else if (batch === null) await c.transactions.void(id, oldReason(e, id));
    else batches.set(batch, [...(batches.get(batch) ?? []), id]);
  }
  for (const [batch, only] of batches) await c.batches.void(batch, oldReason(e, only[0]), { only });
};

const revertBulk: Step = async (c, e) => {
  const { skipped, changed } = (await c.bulk.revert(e.id)).value;
  if (skipped.length > 0) throw later(e);
  if (changed === 0) throw stuck(e, 'differs');
};
const undoDates: Plain = async (c, e) => {
  // Que nadie de fuera tocó las fechas ya se comprobó: lo que cambió después es del propio grupo y de su vuelta atrás.
  if ((await c.schedules.undo(e.id, { checked: true })).value.failed.length > 0) throw later(e);
};

/** Lo vuelve a poner en marcha. Lo que venció mientras tanto se debe: reanudar lo omitiría, pero esto es como si no hubiera parado. */
const restart = (go: (c: ComposedCuadra, id: Id) => Promise<Mutation<unknown>>): Step => async (c, e, driver) => {
  const { auditActionId } = await go(c, own(e));
  for (const { changes } of await entriesOf(driver, auditActionId === null ? [] : [auditActionId])) {
    for (const l of changes) if (l.path.startsWith('occurrence:') && l.new === 'skipped') await c.schedules.unskip(own(e), after(l.path, 'occurrence:'));
  }
};

const CONTACT = { label: 'name', kind: 'kind', legal_name: 'legalName', phone: 'phone', email: 'email', address: 'address', notes: 'notes', credit_days: 'creditDays', credit_limit_minor: 'creditLimitMinor' } as const;
const contactNames = Object.fromEntries(Object.entries(CONTACT).map(([column, name]) => [column === 'label' ? column : `contact:${column}`, name]));

const restoreContact: Step = async (c, e) => {
  const id = own(e);
  const isTax = (l: Line) => l.path === 'contact:tax_id' || l.path === 'contact:tax_id_kind';
  // Las libretas que se llamaban como la persona se renombran con ella.
  const patch = olds(e, contactNames, (l) => isTax(l) || (l.path === 'name' && l.entityId !== id));
  if (e.changes.some(isTax)) {
    const now = (await c.contacts.get(id)).taxId;
    const was = (path: string, other: string | null) => (e.changes.find((l) => l.path === path) ?? { old: other }).old as string | null;
    const [kind, value] = [was('contact:tax_id_kind', now?.kind ?? null), was('contact:tax_id', now?.value ?? null)];
    Object.assign(patch, { taxId: kind === null || value === null ? null : { kind, value } });
  }
  await c.contacts.update(id, patch, { acceptTaxId: true });
};

/** Retira a la persona (o la opción) y el campo que nació o volvió con ella, si no quedó nadie más. */
const retireOption: Step = async (c, e) => {
  await c.fields.retireOption(own(e));
  const fields = new Map((await c.fields.list(e.workspaceId!)).map((f) => [f.id, f]));
  for (const id of [...born(e), ...idsAt(e, 'active')]) if (fields.get(id)?.options.every((o) => !o.active) === true) await c.fields.deactivate(id);
};

const restoreBudget: Step = async (c, e) => {
  const month = e.params?.['month'];
  const lines = e.changes.map((l) => ({ ...l, at: l.path.split(':') as [string, 'in' | 'out', string] }));
  if (typeof month !== 'string' || lines.some((l) => l.at[2] !== month)) throw stuck(e, 'missing');
  // Lo que aportaban las fusionadas ya va en el monto de la que quedó.
  const merged = new Set((await c.fields.list(e.workspaceId!, { includeInactive: true })).flatMap((f) => f.options.filter((o) => o.mergedIntoId !== null).map((o) => o.id)));
  await c.budgets.setMany(e.workspaceId!, { fromMonth: month, items: lines.filter((l) => !merged.has(l.entityId!)).map((l) => ({ optionId: l.entityId!, direction: l.at[1], amountMinor: (l.old as Minor | null) ?? 0 })) });
};

/** Lo apartado y lo sacado, al revés y con su fecha. */
const reverseMoves: Plain = async (c, e) => {
  for (const l of e.changes) {
    if (!l.path.startsWith('entry:') || l.entityId == null) continue;
    const { amountMinor, date } = l.new as { amountMinor: Minor; date: IsoDate };
    if (amountMinor > 0) await c.goals.take(l.entityId, { amountMinor, date });
    else await c.goals.put(l.entityId, { amountMinor: -amountMinor, date });
  }
};

const RULE = { kind: 'kind', account_id: 'accountId', to_account_id: 'toAccountId', amount_minor: 'amountMinor', amount_is_estimate: 'amountIsEstimate', description: 'description', notes: 'notes', debt_id: 'debtId', mode: 'mode', rule: 'rule' };
const restoreSchedule: Step = async (c, e) => {
  const id = own(e);
  const values = Object.fromEntries(e.changes.filter((l) => l.path.startsWith('field:')).map((l) => [after(l.path, 'field:'), (l.old ?? null) as FieldValue | null]));
  const patch = olds(e, RULE, (l) => l.path.startsWith('field:') || l.path.startsWith('occurrence:'));
  // `toAccountId` en null sobra: lo quita el tipo.
  if (patch['toAccountId'] === null) delete patch['toAccountId'];
  await c.schedules.update(id, { ...patch, values });
  for (const l of e.changes) if (l.path.startsWith('occurrence:') && l.new === 'skipped') await c.schedules.unskip(id, after(l.path, 'occurrence:'));
  const now = await c.schedules.get(id);
  if (patch['rule'] !== undefined && JSON.stringify(now.rule) !== JSON.stringify(patch['rule'])) throw stuck(e, 'differs');
};

const targetOf = (e: AuditEntry, l: Line): VoucherTarget => {
  const id = after(l.path, 'link:');
  const column = l.new ?? l.old;
  if (column === 'transaction_id') return { transactionId: id };
  if (column === 'debt_entry_id') return { debtEntryId: id };
  if (column === 'invoice_id') return { invoiceId: id };
  throw stuck(e, 'missing');
};
/** El papel que ya no está (se unió a otro, que lo absorbió sin decirlo en el historial de este) es algo tocado después. */
const assertPaper = async (c: ComposedCuadra, e: AuditEntry, id: Id): Promise<void> => {
  if ((await c.vouchers.get(id)).voidedAt !== null) throw later(e);
};
/** Cambiar el número a algo de un papel unido lo separa (voucher-store, `leaveJoined`): devuelto el número, vuelve a unirse. */
async function rejoin(c: ComposedCuadra, e: AuditEntry): Promise<void> {
  if (!/^audit\.(tx|split|bulk)\./.test(e.message)) return;
  const gone = new Map<Id, VoucherTarget[]>();
  for (const l of e.changes) if (l.entityId != null && l.path.startsWith('link:') && l.new == null) gone.set(l.entityId, [...(gone.get(l.entityId) ?? []), targetOf(e, l)]);
  for (const [id, targets] of gone) {
    await assertPaper(c, e, id);
    await c.vouchers.link(id, targets, { restore: true });
    // Al quitarle el número, lo que tenía propio se fue con su papel y no vuelve: a medias no se deshace.
    const now = await c.vouchers.get(id);
    const value = (path: string) => (path === 'proportional_minor' ? (now.extra.proportionalMinor ?? 0) : now[VOUCHER[path] as 'tipMinor']);
    const lines = e.changes.filter((l) => l.entityId === id && l.path.endsWith('_minor'));
    if (lines.some((l) => lines.find((first) => first.path === l.path) === l && value(l.path) !== l.old)) throw stuck(e, 'differs');
  }
}
/** Suelta lo que se enlazó y vuelve a enlazar lo que se soltó, todo lo que la acción movió, y lo comprueba. */
const relink: Step = async (c, e) => {
  await assertPaper(c, e, own(e));
  const lines = e.changes.filter((l) => l.path.startsWith('link:'));
  const [added, removed] = [lines.filter((l) => l.old == null), lines.filter((l) => l.old != null)];
  if (added.length > 0) await c.vouchers.unlink(own(e), added.map((l) => targetOf(e, l)), { restore: true });
  if (removed.length > 0) await c.vouchers.link(own(e), removed.map((l) => targetOf(e, l)), { restore: true });
  const linked = new Set((await c.vouchers.get(own(e))).links.map((l) => l.transactionId ?? l.debtEntryId ?? l.invoiceId));
  if (added.some((l) => linked.has(after(l.path, 'link:'))) || removed.some((l) => !linked.has(after(l.path, 'link:')))) throw stuck(e, 'differs');
};
const VOUCHER = Object.fromEntries(Object.entries(VOUCHER_COLUMNS).map(([key, column]) => [column, key]));
const restoreVoucher: Step = async (c, e) => {
  await assertPaper(c, e, own(e));
  // La proporcionalidad ya va en `details`: su línea es para leerla.
  const patch = olds(e, { ...VOUCHER, details: 'extra' }, (l) => l.path === 'proportional_minor');
  const now = e.changes.find((l) => l.path === 'details');
  if (now !== undefined) {
    const [was, is] = [now.old, now.new].map((x) => JSON.parse((x as string | null) ?? '{}') as Record<string, unknown>) as [Record<string, unknown>, Record<string, unknown>];
    // Solo lo que la acción cambió: lo demás puede haberlo movido unir o separar.
    const keys = Object.keys({ ...was, ...is }).filter((k) => JSON.stringify(was[k]) !== JSON.stringify(is[k]));
    patch['extra'] = Object.fromEntries(keys.map((k) => [k, was[k]]));
  }
  await c.vouchers.update(own(e), patch);
};

const DRAFT = { contact_option_id: 'contactId', issue_date: 'issueDate', due_date: 'dueDate', category_option_id: 'categoryOptionId', fiscal_number: 'fiscalNumber', notes: 'notes', lines: 'lines' };
const restoreDraft: Step = async (c, e) => {
  const now = await c.invoices.get(own(e));
  // Sin decirlo, el vencimiento se movería con la fecha.
  await c.invoices.update(own(e), { dueDate: now.dueDate, ...olds(e, DRAFT, (l) => l.path === 'total_minor') });
};

const applyPaymentBack: Step = async (c, e, driver) => {
  const entry = (was: 'active' | null) => e.changes.find((l) => l.path.startsWith('entry:') && (l.old ?? null) === was);
  const [gone, made] = [entry('active'), entry(null)];
  if (gone === undefined || made === undefined) throw stuck(e, 'missing');
  const links = await driver.all<{ invoiceId: Id; amountMinor: number }>('SELECT invoice_id AS invoiceId, amount_minor AS amountMinor FROM invoice_payments WHERE debt_entry_id = ? ORDER BY invoice_id', [after(gone.path, 'entry:')]);
  await c.invoices.applyPayment(after(made.path, 'entry:'), links.map((l) => ({ invoiceId: l.invoiceId, amountMinor: Number(l.amountMinor) })));
};

/** El dinero con que nació una cuenta: no lleva línea propia en su historial. */
const voidOpening = async (c: ComposedCuadra, driver: SqlDriver, accountId: Id) => {
  const opening = await driver.get<{ id: Id }>("SELECT id FROM transactions WHERE account_id = ? AND kind = 'opening' AND status = 'active'", [accountId]);
  if (opening !== undefined) await c.transactions.void(opening.id);
};

const restoreSan: Step = async (c, e) => {
  const accounts = e.changes.filter((l) => l.path === 'account_id' || l.path === 'to_account_id');
  const patch = olds(e, { name: 'name', holder_option_id: 'holderId', notes: 'notes' }, (l) => accounts.includes(l));
  await c.sans.update(own(e), { ...patch, ...(accounts[0] === undefined ? {} : { accountId: accounts[0].old as Id }) });
};
const undoSanMove: Step = async (c, e) => {
  const posted = e.changes.find((l) => l.path.startsWith('occurrence:'))?.new ?? born(e)[0];
  if (typeof posted !== 'string') throw stuck(e, 'missing');
  await c.sans.undoMove(own(e), posted);
};
const sanCell = (l: Line | undefined) => (l === undefined ? [] : l.path.split(':').slice(1).map(Number)) as [number, number];

const back = (step: Step, leaves?: UndoLeaves): Inverse => (leaves === undefined ? { step } : { step, leaves });
const bulk = (moved: Step): Inverse => ({ step: revertBulk, moved });
const never = (why: NoUndo): Inverse => ({ never: why });
/** La misma respuesta para varios mensajes de un tipo. */
const all = (type: string, verbs: string, inverse: Inverse): Record<string, Inverse> => Object.fromEntries(verbs.split(' ').map((verb) => [`audit.${type}.${verb}`, inverse]));

const oldOf = (e: AuditEntry, path: string): unknown => e.changes.find((l) => l.path === path)?.old ?? null;

export const INVERSES: Readonly<Record<string, Inverse>> = {
  // ── Movimientos ──
  ...['tx', 'transfer', 'opening', 'split'].reduce<Record<string, Inverse>>((out, type) => ({
    ...out, ...all(type, 'create', back(voidBorn)), ...all(type, 'edit', back(restoreMovements)), ...all(type, 'void', back(toggleVoid('active'))), ...all(type, 'restore', back(toggleVoid('voided'))),
  }), {}),
  ...all('split', 'split change join', back(restoreSplit)),
  'audit.transferTax': back(voidBorn),
  ...all('share', 'mine theirs', back(voidBorn)),
  'audit.tx.void_reason': back((c, e) => c.transactions.setVoidReason(idsAt(e, 'void_reason')[0] ?? own(e), (oldOf(e, 'void_reason') as string | null) ?? '')),
  'audit.tx.move': back(undoMove),
  ...all('bulk', 'reclassify date taxes', bulk(restoreMovements)),
  'audit.bulk.void': bulk(toggleVoid('active')),
  'audit.bulk.account': back(undoBulkMove),
  'audit.bulk.revert': never('undo'),
  ...all('batch', 'capture restore import', back(voidBatch)),
  'audit.batch.append': back(voidBorn),
  'audit.import.commit': back(voidBatch),
  'audit.batch.void': back(restoreBatch),
  ...all('attachment', 'add restore', back(async (c, e) => { for (const l of e.changes) await c.attachments.remove(after(l.path, 'attachment:')); })),
  'audit.attachment.remove': back(async (c, e) => { for (const l of e.changes) await c.attachments.restore(after(l.path, 'attachment:')); }),
  // Quitar lo que se puso no es anularlo ante la DGII: el número queda libre y no va al 608.
  ...all('voucher', 'add none', back(async (c, e) => {
    await assertPaper(c, e, own(e));
    await c.vouchers.void(own(e), { reason: 'Se deshizo', release: true });
  })),
  'audit.voucher.edit': back(restoreVoucher),
  'audit.voucher.link': back(relink),
  'audit.voucher.unlink': back(relink),
  // Anular un comprobante, presentar (también de nuevo, o quitar la marca) y dar por perdidos unos números van a la DGII o
  // cierran algo: lo decide la persona en Impuestos.
  'audit.voucher.void': never('person'),
  'audit.voucher.void_code': never('person'),

  // ── Personas, campos, cuentas y vistas ──
  ...all('contact', 'create', back(retireOption)),
  'audit.contact.edit': back(restoreContact),
  'audit.contact.retire': never('undo'),
  'audit.contact.unmerge': never('person'),
  'audit.option.create': back(retireOption),
  ...all('option', 'edit rename', back((c, e) => c.fields.updateOption(own(e), olds(e, { label: 'label', color: 'color', appliesTo: 'appliesTo' })))),
  'audit.option.deactivate': back((c, e) => c.fields.reactivateOption(own(e))),
  'audit.option.reactivate': back((c, e) => c.fields.deactivateOption(own(e))),
  ...all('option', 'delete merge', never('person')),
  'audit.field.create': back(async (c, e) => {
    // Con datos puestos, quitarlo los escondería.
    const usage = await c.fields.usage(own(e));
    if (usage.active > 0 || usage.elsewhere !== undefined) throw later(e);
    await c.fields.deactivate(own(e));
  }),
  'audit.field.reactivate': back((c, e) => c.fields.deactivate(own(e))),
  ...all('field', 'edit rename', back((c, e) => c.fields.update(own(e), olds(e, { label: 'label', role: 'role', appliesTo: 'appliesTo', showInList: 'showInList' })))),
  'audit.field.deactivate': back((c, e) => c.fields.reactivate(own(e))),
  'audit.field.delete': never('person'),
  'audit.account.create': back(async (c, e, driver) => {
    await voidOpening(c, driver, own(e));
    await c.accounts.archive(own(e));
  }, 'archived'),
  ...all('account', 'edit rename', back((c, e) => c.accounts.update(own(e), olds(e, { name: 'name', type: 'type', color: 'color', icon: 'icon' })))),
  'audit.account.archive': back((c, e) => c.accounts.unarchive(own(e))),
  'audit.account.unarchive': back((c, e) => c.accounts.archive(own(e), { restore: true })),
  ...all('view', 'create duplicate restore', back((c, e) => c.views.remove(own(e)))),
  'audit.view.edit': back((c, e) => c.views.update(own(e), olds(e, { name: 'name', recipe: 'recipe', pinned: 'pinned' }))),
  'audit.view.remove': back((c, e) => c.views.restore(own(e))),

  // ── Deudas, sanes y facturas ──
  ...all('debt', 'create charge payment link_charge link_payment', back(voidBorn)),
  'audit.debt.edit': back((c, e) => c.debts.update(own(e), olds(e, { name: 'name', notes: 'notes', due_date: 'dueDate', contact_option_id: 'contactId' }))),
  ...all('debt', 'paid forgiven', back((c, e) => c.debts.reopen(own(e)))),
  'audit.debt.reopen': back((c, e) => c.debts.settle(own(e), oldOf(e, 'settled_as') as 'paid' | 'forgiven')),
  'audit.debt.apply_payment': back(applyPaymentBack),
  ...all('debt', 'void_charge void_payment', back(async (c, e) => { for (const l of e.changes) if (l.path.startsWith('entry:')) await c.debts.restoreEntry(after(l.path, 'entry:')); })),
  ...all('debt', 'restore_charge restore_payment', never('undo')),
  'audit.invoice.collect': back(voidBorn),
  ...['invoice', 'quote', 'credit'].reduce<Record<string, Inverse>>((out, type) => ({
    ...out, ...all(type, 'create undiscard', back((c, e) => c.invoices.discard(own(e)))), ...all(type, 'edit', back(restoreDraft)), ...all(type, 'discard issue void', never('person')),
  }), {}),
  'audit.san.create': back((c, e) => c.sans.close(own(e), { undoCreate: true }), 'closed'),
  'audit.san.edit': back(restoreSan),
  'audit.san.member': back((c, e) => c.sans.setMember(own(e), { number: sanCell(e.changes[0])[0], name: (e.changes[0]!.old as string | null) ?? '' })),
  ...all('san', 'paid unpaid', back((c, e) => {
    const [round, number] = sanCell(e.changes[0]);
    const on = e.changes[0]!.old as IsoDate | null;
    return c.sans.setPaid(own(e), { round, number, paid: on !== null, ...(on === null ? {} : { on }) });
  })),
  ...all('san', 'put receive', back(undoSanMove)),
  'audit.san.close': back((c, e) => c.sans.reopen(own(e))),
  // Al abrirlo volvió a contar lo que se dio por perdido, o el saldo de partida que se le quitó al deshacer su alta.
  'audit.san.reopen': back((c, e) => {
    const came = (status: string) => e.changes.some((l) => l.path === 'status' && l.new === status);
    return c.sans.close(own(e), { writeOff: came('voided'), undoCreate: came('active') });
  }, 'closed'),
  'audit.san.write_off': back((c, e) => c.sans.reopen(own(e))),
  ...all('san', 'put_undo receive_undo', never('undo')),

  // ── Fijos y plan ──
  ...all('schedule', 'create', back(undoDates, 'ended')),
  ...all('subscription', 'create', back(undoDates, 'ended')),
  ...all('schedule', 'post auto post_many link skip skip_many resume reopen', back(undoDates)),
  'audit.subscription.resume': back(undoDates),
  'audit.schedule.edit': back(restoreSchedule),
  'audit.schedule.pause': back(restart((c, id) => c.schedules.resume(id))),
  'audit.schedule.end': back(restart((c, id) => c.schedules.reopen(id))),
  'audit.schedule.unskip': back((c, e) => c.schedules.skip(own(e), after(e.changes[0]!.path, 'occurrence:'))),
  ...all('schedule', 'undo undo_create undo_reopen undo_resume', never('undo')),
  'audit.subscription.mark': back((c, e) => c.subscriptions.unmark(own(e))),
  'audit.subscription.unmark': back((c, e) => c.subscriptions.mark(own(e))),
  'audit.subscription.trial': back((c, e) => c.subscriptions.setTrial(own(e), oldOf(e, 'trial_ends_on') as IsoDate | null)),
  'audit.subscription.cancel': back(restart((c, id) => c.subscriptions.resume(id))),
  ...all('budget', 'set clear set_goal clear_goal set_many', back(restoreBudget)),
  ...all('goal', 'put take put_many', back(reverseMoves)),
  'audit.goal.create': back(async (c, e, driver) => {
    await reverseMoves(c, e, driver);
    await c.goals.close(own(e));
  }, 'closed'),
  'audit.goal.edit': back((c, e) => c.goals.update(own(e), olds(e, { name: 'name', color: 'color', target_minor: 'targetMinor', target_date: 'targetDate', account_id: 'accountId' }))),
  'audit.goal.close': back((c, e) => c.goals.reopen(own(e))),
  'audit.goal.reopen': back((c, e) => c.goals.close(own(e)), 'closed'),
  'audit.allocation.apply': back((c, e) => c.allocation.undo(e.id)),
  'audit.allocation.undo': never('undo'),
  ...all('card', 'terms clear', back((c, e) => {
    const [closingDay, dueDay] = [oldOf(e, 'closing_day'), oldOf(e, 'due_day')] as [number | null, number | null];
    return c.cards.setTerms(own(e), closingDay === null || dueDay === null ? null : { closingDay, dueDay });
  })),

  // ── Caja, banco y preguntas ──
  // El arqueo dice lo que había ese día y así se queda; se anulan los movimientos que anotó. El que cuadró no anotó ninguno.
  ...all('cash', 'adjusted sold count', back(voidBorn, 'count')),
  'audit.cash.match': { step: voidBorn, leaves: 'count', empty: true },
  // Al anular lo anotado, su línea del extracto vuelve a estar pendiente.
  'audit.statement.record': back(async (c, e, driver) => {
    if (e.changes.some((l) => l.path.startsWith('occurrence:'))) await undoDates(c, e, driver);
    await voidBorn(c, e, driver);
  }),
  'audit.statement.start': back((c, e) => c.reconciliation.discard(own(e))),
  'audit.statement.ignore': back((c, e) => c.reconciliation.unignore(own(e), idsAt(e, 'line'))),
  'audit.statement.group': back((c, e) => c.reconciliation.unmatch(own(e), idsAt(e, 'line'))),
  // Devolver lo creado desde el extracto ya es la vuelta atrás de `record`: se vuelve a registrar desde su línea.
  'audit.statement.takeBack': never('undo'),
  ...all('statement', 'done reopen discard', never('person')),
  'audit.question.ask': back((c, e) => c.questions.close([own(e)])),
  'audit.question.close': back(async (c, e) => { for (const id of idsAt(e, 'closed_at')) await c.questions.reopen(id); }),
  'audit.question.reopen': back((c, e) => c.questions.close([own(e)])),
  // Vuelve la respuesta de antes y, si contestó eligiendo categoría, sus movimientos a la que tenían. Cerrada, el contador ya la vio.
  'audit.question.answer': back(async (c, e) => {
    const q = await c.questions.get(own(e));
    const line = e.changes.find((l) => l.path === 'answer');
    if (q.closedAt !== null || (line !== undefined && line.new !== q.answer)) throw later(e);
    if ((await c.questions.retract(own(e), e.id)).value.skipped > 0) throw later(e);
  }),
  'audit.question.retract': never('undo'),
  ...all('signal', 'review review_note unreview', never('person')),

  // ── Lo que hace la persona en su pantalla ──
  ...all('books', 'archive create edit entry link unarchive void', never('person')),
  ...all('closing', 'close reopen', never('person')),
  ...all('filing', 'file void', never('person')),
  // Deshace el haber quitado una marca.
  'audit.filing.restore': never('undo'),
  ...all('fiscal', 'card category profile profile_from sequence sequence_close unused', never('person')),
  ...all('tax', 'clear_default create deactivate edit enable rate reactivate set_default', never('person')),
  ...all('review', 'apply open reapply renew', never('person')),
  ...all('workspace', 'archive create edit import import_paused periods purge rename signals unarchive', never('person')),
  ...all('backup', 'restore', never('person')),
  ...all('code', 'issue', never('person')),
  ...all('demo', 'seed', never('person')),
  ...all('integrity', 'start', never('person')),
  ...all('profile', 'change', never('person')),
  ...all('template', 'apply', never('person')),
  'audit.settings': never('person'),
};

/** Qué hará deshacer estas acciones. Puro: sirve también con las de un ensayo, para decirlo antes de aceptar. */
export function undoOutlook(entries: ReadonlyArray<Pick<AuditEntry, 'message' | 'undoes'>>, filed: NonNullable<UndoOutlook['filed']> = []): UndoOutlook {
  const leaves = new Set<UndoLeaves>();
  let why: NoUndo | null = entries.length === 0 ? 'missing' : null;
  for (const e of entries) {
    const inverse = INVERSES[e.message];
    if (e.undoes !== undefined) why ??= 'undo';
    else if (inverse === undefined) why ??= 'missing';
    else if ('never' in inverse) why ??= inverse.never;
    else if (inverse.leaves !== undefined) leaves.add(inverse.leaves);
  }
  if (why === null && entries.every((e) => (INVERSES[e.message] as { empty?: true }).empty === true)) why = 'nothing';
  return { can: why === null, why, leaves: [...leaves], ...(why === null && filed.length > 0 ? { filed } : {}) };
}

// ── Lo que cambió después ────────────────────────────────────────────────────────────

/** Lo que se puede cambiar de algo sin que deshacer lo pise: cómo se llama, cómo se ve y lo que se quiere de él. */
const PROPS = new Set(['name', 'notes', 'color', 'icon', 'type', 'sort_order', 'description', 'due_date', 'target_minor', 'target_date', 'contact_option_id', 'holder_option_id']);
const harmless = (path: string | null) => path !== null && (PROPS.has(path) || path.startsWith('field:') || path.startsWith('tax:') || path.startsWith('member:'));
/** Lo que vuelve a abrirse: deshacerlo lo cierra otra vez, con lo que le hayan puesto encima. */
const REOPENS = new Set(['audit.account.unarchive', 'audit.debt.reopen', 'audit.san.reopen', 'audit.goal.reopen', 'audit.schedule.reopen', 'audit.subscription.resume']);
/** Resúmenes del libro entero: nombran cosas sin apoyarse en ellas. */
const SUMMARIES = /^audit\.(closing|workspace|backup|integrity|signal)\./;
/** Lo que tiene vida propia: si nació aquí, que algo lo nombre después ya cuenta. Personas y opciones no: al retirarlas se mira si se usan. */
const THINGS = ['transactions', 'debts', 'debt_entries', 'accounts', 'goals', 'statements', 'sans', 'schedules', 'fields', 'vouchers'];
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

const bornEntries = (e: AuditEntry) => e.changes.flatMap((l) => (l.path.startsWith('entry:') && l.old == null ? [after(l.path, 'entry:')] : []));
const goalSign = (value: unknown) => Math.sign((value as { amountMinor?: number } | null)?.amountMinor ?? 0);

const batchRows = async (driver: SqlDriver, entries: readonly AuditEntry[]): Promise<Id[]> => {
  const batches = entries.flatMap((e) => (e.message === 'audit.batch.capture' || e.message === 'audit.import.commit' ? (e.batchId ?? []) : []));
  return batches.length === 0 ? [] : createdRows(driver, batches);
};
/** Lo que el grupo anotó de nuevo. Cambiar de cuenta no anota: traslada. */
const madeBy = async (driver: SqlDriver, entries: readonly AuditEntry[]): Promise<Id[]> => [
  ...entries.flatMap((e) => (e.message === 'audit.tx.move' || e.message === 'audit.bulk.account' ? [] : born(e))),
  ...(await batchRows(driver, entries)),
];

/**
 * Los movimientos (y cargos o facturas) cuyo comprobante movió el grupo: lo que enlazó o soltó, lo que comparte papel con
 * ello y a lo que le escribió o quitó el número. `references` son las rutas del campo del número.
 */
async function tiedToPapers(driver: SqlDriver, workspaceId: Id, entries: readonly AuditEntry[]): Promise<{ tied: ReadonlySet<Id>; references: ReadonlySet<string> }> {
  const fields = await driver.all<{ id: Id }>("SELECT id FROM fields WHERE workspace_id = ? AND role = 'reference'", [workspaceId]);
  const references = new Set(fields.map((f) => `field:${f.id}`));
  const lines = entries.filter((e) => /^audit\.(voucher|tx|split|bulk)\./.test(e.message)).flatMap((e) => e.changes);
  const linked = lines.filter((l) => l.path.startsWith('link:'));
  const members = await driver.all<{ id: Id }>(
    'SELECT COALESCE(transaction_id, debt_entry_id, invoice_id) AS id FROM voucher_links WHERE voucher_id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(linked.flatMap((l) => l.entityId ?? []))],
  );
  const tied = new Set([...linked.map((l) => after(l.path, 'link:')), ...members.map((m) => m.id), ...lines.flatMap((l) => (references.has(l.path) ? (l.entityId ?? []) : []))]);
  return { tied, references };
}

/**
 * Si algo de lo que tocó el grupo ya no está como lo dejó, o si alguien se apoyó después en ello. De lo que nació con él
 * cuenta cualquier cosa, también lo que se anota en otra parte: un abono, una pareja del extracto, un fijo que paga la deuda.
 */
async function assertUntouched(driver: SqlDriver, workspaceId: Id, entries: readonly AuditEntry[], last: number): Promise<void> {
  const made = [...entries.flatMap(born), ...(await batchRows(driver, entries)), ...entries.flatMap(bornEntries), ...entries.flatMap((e) => (/\.(create|start)$/.test(e.message) && e.entityId !== null ? [e.entityId] : []))];
  const vouchers = await driver.all<{ id: Id }>(
    'SELECT DISTINCT voucher_id AS id FROM voucher_links WHERE transaction_id IN (SELECT value FROM json_each(:ids)) OR debt_entry_id IN (SELECT value FROM json_each(:ids))',
    { ids: JSON.stringify(made) },
  );
  const fresh = new Set([...made, ...vouchers.map((v) => v.id)]);
  const things = new Set((await driver.all<{ id: Id }>(THINGS.map((t) => `SELECT id FROM ${t} WHERE id IN (SELECT value FROM json_each(:ids))`).join(' UNION '), { ids: JSON.stringify([...fresh]) })).map((r) => r.id));
  const paths = new Set(entries.flatMap((e) => e.changes.map((l) => `${l.entityId ?? ''} ${l.path}`)));
  const ids = new Set([...fresh, ...entries.flatMap((e) => e.changes.flatMap((l) => l.entityId ?? []))]);

  const reopened = new Set([...entries.flatMap((e) => (REOPENS.has(e.message) && e.entityId !== null ? [e.entityId] : [])), ...reopenedBy(entries)]);
  /** Campos que el grupo volvió a activar: apagarlos escondería lo que se les anote después. Su propio nombre no cuenta. */
  const shown = new Set(entries.flatMap((e) => (e.message === 'audit.field.reactivate' ? (e.entityId ?? []) : [])));
  // Anular un abono viejo cambia la deuda que se volvió a abrir.
  for (const r of await driver.all<{ id: Id }>('SELECT transaction_id AS id FROM debt_entries WHERE transaction_id IS NOT NULL AND debt_id IN (SELECT value FROM json_each(?))', [JSON.stringify([...reopened])])) reopened.add(r.id);
  /** Hacia dónde movió el grupo cada apartado. */
  const moves = new Map<Id, Set<number>>();
  for (const l of entries.flatMap((e) => e.changes)) if (l.entityId != null && l.path.startsWith('entry:') && goalSign(l.new) !== 0) moves.set(l.entityId, (moves.get(l.entityId) ?? new Set()).add(goalSign(l.new)));

  const since = await driver.all<{ message: string; target: Id | null; account: Id | null; entity_id: Id | null; path: string | null; old_value: string | null; new_value: string | null }>(
    `SELECT a.message, a.entity_id AS target, a.account_id AS account, l.entity_id, l.path, l.old_value, l.new_value
     FROM audit_chain k CROSS JOIN audit_log a ON a.id = k.action_id LEFT JOIN audit_log_changes l ON l.action_id = a.id
     WHERE k.scope = ? AND k.pos > ? ORDER BY k.pos, l.ord`,
    [workspaceId, last],
  );
  const changed = (entityId: Id, path: string | null, message: string) => new DomainError('changed_later', { entityId, path, message });
  const { tied, references } = await tiedToPapers(driver, workspaceId, entries);
  // Lo que cambió y volvió a como estaba no estorba.
  const moved = new Map<string, { first: string | null; last: (typeof since)[number] }>();
  for (const l of since) {
    if (SUMMARIES.test(l.message)) continue;
    const named = [l.target, l.account, l.entity_id, ...(`${l.path} ${l.old_value} ${l.new_value}`.match(UUID) ?? [])];
    const open = named.find((x) => x !== null && reopened.has(x));
    if (open != null && !harmless(l.path)) throw changed(open, l.path, l.message);
    const hidden = named.find((x) => x !== null && shown.has(x));
    if (hidden != null && hidden !== l.entity_id) throw changed(hidden, l.path, l.message);
    const on = l.entity_id !== null && l.path?.startsWith('entry:') === true ? moves.get(l.entity_id) : undefined;
    if (on !== undefined && on.has(-goalSign(JSON.parse(l.new_value ?? 'null')))) throw changed(l.entity_id!, l.path, l.message);
    // Lo que se anota en lo propio se compara abajo; lo que nombra desde fuera algo que nació aquí ya es apoyarse en ello.
    if (l.entity_id === null || !fresh.has(l.entity_id)) {
      const used = named.find((x) => x !== null && things.has(x));
      if (used != null) throw changed(used, l.path, l.message);
    }
    if (l.entity_id === null || l.path === null) continue;
    const mine = ids.has(l.entity_id) && (fresh.has(l.entity_id) || paths.has(`${l.entity_id} ${l.path}`));
    // Unir, separar o cambiar el número de algo que va en un papel del grupo: deshacer lo dejaría con dos, o sin lo suyo.
    const paper = l.path.startsWith('link:') ? tied.has(after(l.path, 'link:')) : references.has(l.path) && tied.has(l.entity_id);
    if (!mine && !paper) continue;
    const key = `${l.entity_id} ${l.path}`;
    moved.set(key, { first: moved.has(key) ? moved.get(key)!.first : l.old_value, last: l });
  }
  for (const { first, last: l } of moved.values()) if (first !== l.new_value) throw changed(l.entity_id!, l.path, l.message);

  // Corregir el saldo o la fecha de una conciliación no deja historial: se comparan con los que el grupo le puso.
  for (const e of entries) {
    if (e.message !== 'audit.statement.start') continue;
    const now = await driver.get<{ closingMinor: number; openingMinor: number | null; through: string }>(
      'SELECT closing_minor AS closingMinor, opening_minor AS openingMinor, through_date AS through FROM statements WHERE id = ?',
      [e.entityId],
    );
    const column = (['closingMinor', 'openingMinor', 'through'] as const).find((k) => e.params?.[k] !== undefined && now![k] !== e.params[k]);
    if (column !== undefined) throw changed(e.entityId!, column, e.message);
  }

  // Marcar en el extracto no deja historial, ni emparejar una línea a solas: se mira lo que hay. También en las líneas que
  // el grupo juntó u omitió, que la persona pudo soltar y emparejar a su manera.
  const ticked = await driver.get<{ id: Id }>(
    `SELECT CASE WHEN i.line_id IN (SELECT value FROM json_each(:named)) THEN i.line_id ELSE COALESCE(i.transaction_id, i.statement_id) END AS id
     FROM statement_items i JOIN statements s ON s.id = i.statement_id AND s.status <> 'discarded'
     WHERE i.created_at > :at AND (i.transaction_id IN (SELECT value FROM json_each(:ids)) OR i.statement_id IN (SELECT value FROM json_each(:ids))
       OR i.line_id IN (SELECT value FROM json_each(:named)))`,
    { at: entries.at(-1)!.at, ids: JSON.stringify([...things]), named: JSON.stringify([...ids]) },
  );
  if (ticked !== undefined) throw changed(ticked.id, null, 'audit.statement.group');
}

/** Las deudas que el grupo reabrió al quitarles dinero: con todo ya de vuelta, se cierran como estaban. */
const reopenedBy = (entries: readonly AuditEntry[]): Id[] => entries.flatMap((e) => e.changes.flatMap((l) => (l.path === 'settled_as' && l.new == null && l.entityId != null ? [l.entityId] : [])));

async function settleAgain(c: ComposedCuadra, entries: readonly AuditEntry[]): Promise<void> {
  // La primera línea de cada deuda dice cómo estaba antes del grupo.
  const before = new Map<Id, 'paid' | 'forgiven' | null>();
  for (const e of entries) for (const l of e.changes) if (l.path === 'settled_as' && !before.has(l.entityId!)) before.set(l.entityId!, (l.old ?? null) as 'paid' | 'forgiven' | null);
  for (const [id, as] of before) if (as !== null && (await c.debts.get(id)).settledAs === null) await c.debts.settle(id, as);
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

/** Las acciones de un grupo, en el orden en que se hicieron, y la posición de la última. */
async function groupOf(driver: SqlExecutor, workspaceId: Id, group: Id): Promise<{ entries: AuditEntry[]; last: number }> {
  const rows = await driver.all<{ id: Id; pos: number }>(
    "SELECT a.id, k.pos FROM audit_log a JOIN audit_chain k ON k.action_id = a.id WHERE a.workspace_id = ? AND a.meta ->> '$.grupo' = ? ORDER BY k.pos",
    [workspaceId, group],
  );
  if (rows.length === 0) throw new DomainError('not_found', { entity: 'group', id: group });
  return { entries: await entriesOf(driver, rows.map((r) => r.id)), last: Number(rows.at(-1)!.pos) };
}

export function createUndo(deps: CoreDeps, services: (core: CoreDeps) => Services): UndoService {
  const own = services(deps);
  return {
    async action(actionId) {
      const row = await deps.driver.get<{ message: string }>('SELECT message FROM audit_log WHERE id = ?', [actionId]);
      const kind = row?.message.split('.')[1];
      if (kind === 'bulk') {
        const m = await own.bulk.revert(actionId);
        return { ...m, value: { done: m.value.changed, kept: m.value.skipped.map(({ reason, count }) => ({ reason, count })) } };
      }
      if (kind === 'allocation') {
        const m = await own.allocation.undo(actionId);
        return { ...m, value: { done: m.auditActionId === null ? 0 : 1, kept: [] } };
      }
      const m = await own.schedules.undo(actionId);
      const kept = m.value.failed.length;
      return { ...m, value: { done: m.value.done.length, kept: kept === 0 ? [] : [{ reason: 'changed_later', count: kept }] } };
    },

    outlook: (workspaceId, group) =>
      readTx(deps, async (tx) => {
        const { entries, last } = await groupOf(tx, workspaceId, group);
        return undoOutlook(entries, undoOutlook(entries).can ? await filedWith(tx, workspaceId, thingsIn(entries), last, deps.clock.today()) : []);
      }),

    async group(actor, workspaceId, group) {
      const compose = createCompose(deps, (core) => ({ cuadra: services(core), driver: core.driver }), { undoes: group });
      const run = await compose(
        actor,
        async ({ cuadra, driver }) => {
          const { entries, last } = await groupOf(driver, workspaceId, group);
          if ((await undoneGroups(driver, workspaceId, [group])).has(group)) return 'already' as const;
          const { why } = undoOutlook(entries);
          if (why !== null) throw new DomainError('not_undoable', { reason: why, message: (entries.find((e) => undoOutlook([e]).why !== null) ?? entries[0]!).message });
          await assertUntouched(driver, workspaceId, entries, last);
          // Antes de quitarlo: después ya no se sabe en qué iba.
          const { filed } = undoOutlook(entries, await filedWith(driver, workspaceId, thingsIn(entries), last, deps.clock.today()));
          const made = await madeBy(driver, entries);
          const renames = createRenames();
          for (const e of [...entries].reverse()) {
            const inverse = INVERSES[e.message] as { step: Step; moved?: Step };
            const now = renames.apply(e);
            await ((now !== e && inverse.moved) || inverse.step)(cuadra as ComposedCuadra, now, driver, renames);
            await rejoin(cuadra as ComposedCuadra, now);
          }
          await settleAgain(cuadra as ComposedCuadra, entries);
          // Lo que anotó el grupo no puede quedar contando, ni con otro número.
          const left = await active(driver, 'transactions', made.map(renames.resolve));
          if (left.length > 0) throw new DomainError('not_undoable', { reason: 'differs', message: entries[0]!.message });
          return { filed };
        },
        { workspaceId, mode: 'commit', expect: null },
      );
      if (run.status !== 'committed') throw new Error(run.status);
      if (run.value === 'already') return { status: 'already', group };
      const { filed } = run.value;
      return { status: 'undone', group, entries: run.entries, warnings: run.warnings, ...(filed === undefined ? {} : { filed }) };
    },
  };
}
