// Traer movimientos: CSV, Excel y texto pegado (ARCHITECTURE.md 3.5).
//
// El servicio trabaja con datos YA tabulares (cabeceras + filas de celdas string/number/Date) o con el texto tal cual: la
// UI abre el .xlsx con read-excel-file y pasa las filas por tableFromRows. Leer celdas, fechas, montos y columnas es
// común con los estados de cuenta (core/tabular); de una fila a un movimiento, en core/importing.
// Flujo: casar columnas → vista previa (nada se escribe) → confirmación, que guarda todo (opciones nuevas y movimientos)
// en UNA transacción, como UN lote 'import' anulable con UNA acción de historial, y nunca toca movimientos existentes. Si
// algo falla, o se cancela, no queda nada, tampoco las opciones.
// La vista previa propone además lo que falta en cada fila (core/autofill.ts) y con qué de lo pendiente encaja; nada
// de eso entra si quien importa no lo acepta.
import { autofill, matchExpected, type PartialDraft } from '../autofill';
import { addDays } from '../dates';
import { differentReference } from '../duplicates';
import { DomainError } from '../errors';
import { canBring, withTaxes } from '../importing/review';
import { looksLikeStatement, OPENING_RE, openingOf, readTable, suggestMapping, type ReadingContext, type ReadRows } from '../importing/table';
import { pastedTable, readPasted } from '../importing/text';
import type { ColumnMapping, EarlierImport, ImportCheck, ImportPreview, ImportPreviewRow, ImportResult, ImportTotals } from '../importing/types';
import { assertOpenDates, closedThrough } from '../integrity/period';
import { MAX_MINOR, Money } from '../money';
import { createPace, type Pace, type PaceOptions } from '../pace';
import type { SqlExecutor, SqlValue } from '../ports';
import { LINK_DAYS } from '../schedule-match';
import { sha256Hex } from '../sha256';
import { batchRowsSql } from '../sql/filter';
import { insertSql, recordValues, selectColumns, toAccount, toCurrency, toField, toJson, type AccountRecord, type FieldOptionRecord, type FieldRecord, type WorkspaceRecord } from '../sql/rows';
import { NO_TAX_DEFAULTS } from '../tax-defaults';
import { cellToText, decodeCsvBytes, tableFromRows, type Cell, type RawTable, type TextEncoding } from '../tabular/cells';
import { parseCsvText } from '../tabular/csv';
import { editDistance, normalizeSearch } from '../text';
import type { Account, Currency, Direction, Field, FieldOption, Id, IsoDate, Minor, Mutation } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { diffTransaction, type AuditRecordInput } from './audit';
import { removedByUndo } from './batches';
import { matchExisting, parseReferences, referencesSql } from './duplicates';
import { loadFillContext } from './habits';
import { receiptHeadSql, receiptMinorSql } from './receipts';
import { loadUpcoming, scheduleItems, type UpcomingState } from './schedules';
import { readWsSetting } from './settings';
import { insertBatch, loadOne, recordBatch, writeEdits, type CreateManyDraft, type CreateManyInput, type InsertBatchResult, type TxDraft } from './transactions';
import { assertWorkspaceCapacity, normalizeValues, presentValues, referencesOf } from './validation';

export * from '../tabular/cells';
export * from '../importing/types';
export { parseCsvText } from '../tabular/csv';

// ── Contrato ─────────────────────────────────────────────────────────────────────────

/** Cómo leer un archivo: lo que se dedujo y, si se quiso cambiar, lo que dijo la persona. */
export type PreviewSource = { kind: 'table'; raw: RawTable; mapping: ColumnMapping } | { kind: 'text'; text: string };

export interface CommitOptions extends PaceOptions {
  /** Índices de las filas que entran. */
  include: readonly number[];
  fileName: string;
  /** Con qué columnas se leyó. Sin ella, vino de un texto. */
  mapping?: ColumnMapping;
  /** Filas cuya propuesta (`filled`) se acepta, salvo lo que solo se le parece. */
  fill?: readonly number[];
  /** Filas en las que también vale lo que solo se le parece. */
  alike?: readonly number[];
  taxes?: boolean;
}

export interface ImportCsvService {
  parse(text: string, opts?: { delimiter?: string }): RawTable; // papaparse, detecta delimitador
  /** Bytes de un .csv → texto (UTF-8, UTF-16 con su marca o windows-1252). */
  decode(bytes: Uint8Array): { text: string; encoding: TextEncoding };
  /** Filas de read-excel-file (u otra hoja) → RawTable, saltando el preámbulo. */
  fromRows(rows: readonly (readonly Cell[])[], opts?: { headerRow?: number | null }): RawTable;
  /** La tabla que hay en un texto pegado. null: son renglones sueltos. */
  pastedTable(text: string): RawTable | null;
  suggestMapping(raw: RawTable, fields: Field[]): Partial<ColumnMapping>; // "Fecha", "Monto", "Débito", "Concepto"...
  /** ¿Es un estado de cuenta? Eso se concilia. Solo para ofrecerlo. */
  looksLikeStatement(raw: RawTable, mapping: Partial<ColumnMapping>, fields: Field[], currency: Currency): boolean;
  /** Qué entraría de una tabla. No escribe nada. `propose: false`: omite propuestas de relleno (para la demo). */
  preview(workspaceId: Id, accountId: Id, raw: RawTable, mapping: ColumnMapping, opts?: PaceOptions & { propose?: boolean }): Promise<ImportPreview>;
  /** Lo mismo con renglones escritos: una lista copiada de una conversación. */
  previewText(workspaceId: Id, accountId: Id, text: string, opts?: PaceOptions): Promise<ImportPreview>;
  /**
   * Nada se guarda antes de esto. Crea opciones nuevas + un lote 'import'. Nunca toca movimientos existentes. `taxes`:
   * a cada fila, los impuestos de siempre para su categoría y su contacto (los de `filled.taxIds`), dentro de su monto.
   */
  commit(workspaceId: Id, accountId: Id, preview: ImportPreview, opts: CommitOptions): Promise<Mutation<ImportResult>>;
  /** Cabeceras del archivo modelo, con las columnas de los campos del espacio. */
  template(workspaceId: Id): Promise<string[]>;
}

const NO_TOTALS: ImportTotals = { inMinor: 0, outMinor: 0, openingMinor: 0, transferMinor: 0, count: 0 };

/** Lo que suma un lote, leído del libro. */
async function batchTotals(tx: SqlExecutor, batchId: Id): Promise<ImportTotals> {
  const groups = await tx.all<{ kind: string; direction: Direction; total: number; n: number }>(
    `SELECT kind, direction, SUM(amount_minor) AS total, COUNT(*) AS n FROM transactions
     WHERE id IN (${batchRowsSql(':batch')}) AND status = 'active' GROUP BY kind, direction`,
    { batch: batchId },
  );
  const totals = { ...NO_TOTALS };
  for (const g of groups) {
    const total = Number(g.total);
    if (g.kind === 'transfer') {
      if (g.direction === 'in') continue; // el mismo dinero, del otro lado
      totals.transferMinor = Money.add(totals.transferMinor, total);
    } else if (g.kind === 'opening') totals.openingMinor = Money.add(totals.openingMinor, Money.signed(total, g.direction));
    else if (g.direction === 'in') totals.inMinor = Money.add(totals.inMinor, total);
    else totals.outMinor = Money.add(totals.outMinor, total);
    totals.count += Number(g.n);
  }
  return totals;
}

const sameTotals = (a: ImportTotals, b: ImportTotals): boolean =>
  (Object.keys(NO_TOTALS) as Array<keyof ImportTotals>).every((k) => a[k] === b[k]);

/** Lo que suman unas filas de la vista previa. */
export function rowTotals(rows: readonly ImportPreviewRow[], pick: (r: ImportPreviewRow) => boolean): ImportTotals {
  const t = { ...NO_TOTALS };
  for (const r of rows) {
    if (r.draft === null || !pick(r) || (r.status === 'opening_suspect' && r.opening === null)) continue;
    if (r.opening !== null) t.openingMinor = Money.add(t.openingMinor, Money.signed(r.opening.amountMinor, r.opening.direction));
    else if (r.transfer !== null) t.transferMinor = Money.add(t.transferMinor, r.draft.amountMinor);
    else if (r.draft.kind === 'income') t.inMinor = Money.add(t.inMinor, r.draft.amountMinor);
    else t.outMinor = Money.add(t.outMinor, r.draft.amountMinor);
    t.count += 1;
  }
  return t;
}

// ── Lo que ya hay en el libro ────────────────────────────────────────────────────────

/** Cada fecha pendiente se propone para una sola fila, la que mejor encaja; una deuda, mientras le quede saldo. */
function matchRows(rows: readonly ImportPreviewRow[], st: UpcomingState): void {
  const open = rows.filter((r) => r.draft !== null && r.status !== 'duplicate' && r.status !== 'opening_suspect');
  const last = open.reduce((max, r) => (r.draft!.date > max ? r.draft!.date : max), '');
  if (last === '') return;
  const agenda = scheduleItems(st, addDays(last, LINK_DAYS));
  const debts = [...st.debts.values()].filter((d) => d.settledAt === null).map((d) => ({ ...d, contactName: d.contactId === null ? null : st.ws.options.get(d.contactId)?.label }));
  if (agenda.length === 0 && debts.length === 0) return;
  const found = open.flatMap((row) => {
    const match = matchExpected(movementOf(row as ReadRow), agenda, debts).find((m) => m.clear);
    return match === undefined ? [] : [{ row, match }];
  });
  found.sort((a, b) => Number(b.match.sameName) - Number(a.match.sameName) || Number(b.match.sameAmount) - Number(a.match.sameAmount) || a.match.days - b.match.days || a.row.index - b.row.index);
  const used = new Set<string>();
  const left = new Map(debts.map((d) => [d.id, d.balanceMinor]));
  for (const { row, match } of found) {
    if (match.as === 'schedule') {
      const key = `${match.scheduleId}|${match.dueDate}`;
      if (used.has(key)) continue;
      used.add(key);
    } else {
      const rest = left.get(match.debtId)! - row.draft!.amountMinor;
      if (rest < 0) continue;
      left.set(match.debtId, rest);
    }
    row.match = match;
  }
}

const partialOf = (d: TxDraft): PartialDraft => ({
  kind: d.kind, accountId: d.accountId, amountMinor: d.amountMinor, date: d.date, description: d.description, values: presentValues(normalizeValues(d.values)),
});

type ReadRow = ImportPreviewRow & { draft: TxDraft };
/** Lo que será al guardarse: el borrador ve una transferencia desde su cuenta, como si solo entrara o saliera. */
const movementOf = ({ draft, transfer }: ReadRow): PartialDraft =>
  transfer === null ? partialOf(draft) : { ...partialOf(draft), kind: 'transfer', accountId: transfer.fromAccountId, toAccountId: transfer.toAccountId };

/** `undone`: las opciones que se fueron al deshacer una importación; al traerlo otra vez, vuelven. */
type Reading = ReadingContext & { records: Account[]; undone: FieldOption[] };

async function loadReading(tx: SqlExecutor, workspaceId: Id, accountId: Id, today: IsoDate, opts: { withFill?: boolean; withTaxes?: boolean } = {}): Promise<Reading> {
  const withFill = opts.withFill ?? true;
  const ws = await tx.get<WorkspaceRecord>('SELECT * FROM workspaces WHERE id = ?', [workspaceId]);
  if (ws === undefined) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
  if (ws.archived_at !== null) throw new DomainError('workspace_archived', { id: workspaceId });
  const account = await tx.get<AccountRecord>('SELECT * FROM accounts WHERE id = ?', [accountId]);
  if (account === undefined) throw new DomainError('not_found', { entity: 'account', id: accountId });
  if (account.workspace_id !== workspaceId) throw new DomainError('workspace_mismatch', { accountId });
  if (account.archived_at !== null) throw new DomainError('account_archived', { accountId });
  const records = (await tx.all<AccountRecord>(`SELECT ${selectColumns('accounts')} FROM accounts WHERE workspace_id = ? AND held_for IS NULL ORDER BY sort_order, id`, [workspaceId])).map(toAccount);
  // Un saldo inicial anulado no cuenta como existente.
  const openings = await tx.all<{ account_id: string; date: string }>("SELECT account_id, date FROM transactions WHERE workspace_id = ? AND kind = 'opening' AND status = 'active'", [workspaceId]);
  let fill: Reading['fill'];
  if (withFill) {
    fill = await loadFillContext(tx, workspaceId);
    // Con el módulo apagado no se pone ningún impuesto.
    if ((await readWsSetting(tx, workspaceId, 'modules'))['taxes'] === false) fill.taxes = NO_TAX_DEFAULTS;
  } else {
    const fieldRows = await tx.all<FieldRecord>(`SELECT ${selectColumns('fields')} FROM fields WHERE workspace_id = ? ORDER BY sort_order, id`, [workspaceId]);
    const optionRows = await tx.all<FieldOptionRecord>(
      `SELECT ${selectColumns('field_options', 'o')} FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ? ORDER BY o.sort_order, o.id`,
      [workspaceId],
    );
    const fields = fieldRows.map((f) => toField(f, optionRows));
    const taxes =
      opts.withTaxes === true && (await readWsSetting(tx, workspaceId, 'modules'))['taxes'] !== false
        ? (await loadFillContext(tx, workspaceId)).taxes
        : NO_TAX_DEFAULTS;
    fill = { fields, accounts: records, habits: [], taxes: taxes ?? NO_TAX_DEFAULTS };
  }
  const gone = new Set(await removedByUndo(tx, fill.fields.flatMap((f) => f.options.filter((o) => !o.active).map((o) => o.id))));
  return {
    accountId, currency: toCurrency(ws), today, accounts: records, records, fill,
    fields: fill.fields.map((f) => ({ ...f, options: f.options.filter((o) => !gone.has(o.id)) })),
    undone: fill.fields.flatMap((f) => f.options.filter((o) => gone.has(o.id))),
    openings: new Map(openings.map((r) => [r.account_id, r.date])),
    closedThrough: await closedThrough(tx, workspaceId),
  };
}

/** El mismo contenido da el mismo resumen, se llame como se llame el archivo. */
function fingerprintOf(source: PreviewSource): string {
  if (source.kind === 'text') return sha256Hex(source.text.replace(/\s+/g, ' ').trim());
  return sha256Hex([source.raw.headers, ...source.raw.rows.map((r) => r.map(cellToText))].map((r) => r.join('\u001f')).join('\u001e'));
}

/** Un movimiento que ya dio la fila de un archivo. De una transferencia, `otherId` es adónde fue. */
interface Brought {
  id: Id;
  seq: number;
  date: IsoDate;
  accountId: Id;
  otherId: Id | null;
}

/** La vez anterior que se trajo este mismo archivo, con lo que dio cada fila (si sigue activo). */
async function earlierImport(tx: SqlExecutor, workspaceId: Id, fingerprint: string): Promise<{ batch: EarlierImport; rows: Map<number, Brought[]> } | null> {
  const found = await tx.all<{ id: string; label: string; created_at: string; indexes: string }>(
    `SELECT id, label, created_at, json_extract(meta, '$.rowIndexes') AS indexes FROM batches
     WHERE workspace_id = ? AND source = 'import' AND json_extract(meta, '$.fingerprint') = ? ORDER BY created_at DESC, id DESC`,
    [workspaceId, fingerprint],
  );
  const rows = new Map<number, Brought[]>();
  let batch: EarlierImport | null = null;
  for (const b of found) {
    // Cada fila dio un movimiento, en su orden; de una transferencia, el lado que sale es el primero.
    const written = await tx.all<{ id: string; seq: number; date: string; status: string; account_id: string; other_id: string | null }>(
      `SELECT t.id, t.seq, t.date, t.status, t.account_id, ${otherAccountSql('t')} AS other_id FROM transactions t
       WHERE t.id IN (${batchRowsSql(':batch', false)}) AND NOT (t.kind = 'transfer' AND t.direction = 'in') ORDER BY t.id`,
      { batch: b.id },
    );
    const indexes = JSON.parse(b.indexes) as number[];
    if (indexes.length !== written.length) continue;
    written.forEach((t, i) => {
      if (t.status !== 'active') return;
      const brought = { id: t.id, seq: Number(t.seq), date: t.date, accountId: t.account_id, otherId: t.other_id };
      rows.set(indexes[i]!, [...(rows.get(indexes[i]!) ?? []), brought]);
    });
    if (batch === null && written.some((t) => t.status === 'active')) batch = { batchId: b.id, at: b.created_at, label: b.label };
  }
  return batch === null ? null : { batch, rows };
}

/** De una transferencia, la cuenta del otro lado. */
const otherAccountSql = (t: string): string =>
  `(SELECT o.account_id FROM transactions o WHERE ${t}.transfer_group_id IS NOT NULL AND o.transfer_group_id = ${t}.transfer_group_id AND o.id <> ${t}.id)`;

/** Lo que esa fila ya dio en sus cuentas, del lado que se dijera al revisar: traer lo mismo a otra no es repetirlo. */
const broughtBefore = ({ draft, transfer }: ReadRow, before: readonly Brought[] | undefined): Brought | undefined => {
  const accounts = transfer === null ? [draft.accountId] : [transfer.fromAccountId, transfer.toAccountId];
  return before?.find((b) => accounts.every((id) => id === b.accountId || id === b.otherId));
};

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createImportCsvService(deps: CoreDeps): ImportCsvService {
  async function previewSource(workspaceId: Id, accountId: Id, source: PreviewSource, opts: PaceOptions & { propose?: boolean } = {}): Promise<ImportPreview> {
    const pace = createPace(opts);
    const doPropose = opts.propose !== false;
    const today = deps.clock.today();
    const fingerprint = fingerprintOf(source);
    // Lo que hace falta para proponer se lee aquí, una vez para todas las filas.
    const { ctx, upcoming, earlier } = await readTx(deps, async (tx) => ({
      ctx: await loadReading(tx, workspaceId, accountId, today, { withFill: doPropose }),
      upcoming: doPropose ? await loadUpcoming(tx, workspaceId, today) : null,
      earlier: await earlierImport(tx, workspaceId, fingerprint),
    }));
    const read = source.kind === 'table' ? await readTable(source.raw, source.mapping, ctx, pace) : await readPasted(source.text, ctx.records, ctx, pace);
    const { rows } = read;
    capVolume(rows);
    markOpenings(rows, read.openings, ctx.openings);
    await markDuplicates(workspaceId, rows, earlier?.rows ?? new Map(), read.parts, pace);
    if (doPropose && upcoming !== null) {
      matchRows(rows, upcoming);
      await propose(rows, ctx, pace);
    }
    return {
      rows,
      totals: rowTotals(rows, (r) => !r.skipByDefault),
      fileTotals: rowTotals(rows, () => true),
      newOptions: withSimilar(read.newOptions, ctx.fields),
      unknownAccounts: read.unknownAccounts,
      accountHasOpening: ctx.openings.has(accountId),
      statedTotals: read.statedTotals.length,
      wrongTotals: read.statedTotals.filter((x) => x.statedMinor !== x.sumMinor),
      fingerprint,
      earlier: earlier?.batch ?? null,
      resolved: read.resolved,
      taxDefaults: ctx.fill.taxes!,
    };
  }

  /** Suma exacta: una fila que haría pasar la suma de MAX_MINOR es ilegible, y los totales nunca salen de los enteros seguros. */
  function capVolume(rows: ImportPreviewRow[]): void {
    let volume = 0n;
    for (const r of rows) {
      if (r.draft === null) continue;
      if (volume + BigInt(r.draft.amountMinor) > BigInt(MAX_MINOR)) {
        Object.assign(r, { status: 'error', skipByDefault: true, draft: null, transfer: null, issues: [...r.issues, 'too_large'] });
        continue;
      }
      volume += BigInt(r.draft.amountMinor);
    }
  }

  /**
   * Una fila «Saldo anterior» no es una entrada. Si la cuenta ya tiene saldo inicial se salta (no se cuenta dos veces); si
   * no, la primera entra como saldo inicial.
   */
  function markOpenings(rows: ImportPreviewRow[], stated: ReadonlySet<number>, known: ReadonlyMap<Id, IsoDate>): void {
    const taken = new Set<Id>(known.keys());
    for (const r of rows) {
      if (r.draft === null || !(stated.has(r.index) || OPENING_RE.test(normalizeSearch(r.draft.description)))) continue;
      const { accountId, description } = r.draft;
      r.status = 'opening_suspect';
      r.issues = r.issues.filter((i) => i !== 'before_opening');
      if (taken.has(accountId)) {
        r.skipByDefault = true;
        r.issues.push('opening_exists');
      } else {
        taken.add(accountId);
        r.opening = openingOf(r.draft, description);
      }
    }
  }

  /** Lo que ya está en el libro: porque es el mismo archivo, porque es idéntico o porque se parece (core/duplicates.ts). */
  async function markDuplicates(workspaceId: Id, rows: readonly ImportPreviewRow[], before: ReadonlyMap<number, readonly Brought[]>, partRows: ReadonlyMap<number, string>, pace: Pace): Promise<void> {
    const isRepeated = (r: ImportPreviewRow, t: { id: Id; seq: number; date: IsoDate }) => {
      // La que dice un saldo que la cuenta ya tiene sigue siendo eso: nunca entra como movimiento.
      const status = r.status === 'opening_suspect' && r.opening === null ? r.status : 'duplicate';
      Object.assign(r, { status, skipByDefault: true, duplicateOf: { transactionId: t.id, seq: t.seq, date: t.date } });
    };
    for (const r of rows) {
      const same = r.draft === null ? undefined : broughtBefore(r as ReadRow, before.get(r.index));
      if (same !== undefined) isRepeated(r, same);
    }
    const candidates = rows.filter((r): r is ReadRow => r.draft !== null && r.status !== 'opening_suspect' && r.status !== 'duplicate');
    if (candidates.length === 0) return;
    await pace('compare', 0, candidates.length);
    let [from, to] = [candidates[0]!.draft.date, candidates[0]!.draft.date];
    for (const { draft: { date } } of candidates) [from, to] = [date < from ? date : from, date > to ? date : to];
    const accountIds = [...new Set(candidates.map((r) => r.draft.accountId))];
    type Existing = { id: string; account_id: string; seq: number; kind: string; direction: Direction; amount_minor: number; date: string; description: string; refs: string | null; group_id: string | null; other_id: string | null };
    const load = (amount: string, only: string) => deps.driver.all<Existing>(
      `SELECT t.id, t.account_id, t.seq, t.kind, t.direction, ${amount} AS amount_minor, t.date, t.description, ${referencesSql} AS refs,
         (SELECT g.group_id FROM transaction_groups g WHERE g.transaction_id = t.id) AS group_id,
         ${otherAccountSql('t')} AS other_id
       FROM transactions t
       WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind IN ('income', 'expense', 'transfer') AND ${only}
         AND t.account_id IN (SELECT value FROM json_each(?)) AND t.date BETWEEN ? AND ?
       ORDER BY t.date, t.seq`,
      [workspaceId, JSON.stringify(accountIds), addDays(from, -3), addDays(to, 3)],
    );
    // El banco trae la compra entera: una dividida se compara con el total de su recibo. Cuadra la exporta por partes, y
    // solo una fila que dice ser una parte se compara con ellas.
    const existing = await load(receiptMinorSql('t'), receiptHeadSql('t'));
    const parts = candidates.some((r) => partRows.has(r.index)) ? await load('t.amount_minor', 't.amount_minor > 0 AND EXISTS (SELECT 1 FROM transaction_groups g WHERE g.transaction_id = t.id)') : [];
    const keyOf = (account: string, direction: string, amount: Minor, date: string, text: string) => `${account}|${direction}|${amount}|${date}|${normalizeSearch(text)}`;
    const rowKey = ({ draft: d }: (typeof candidates)[number]) => keyOf(d.accountId, d.kind === 'income' ? 'in' : 'out', d.amountMinor, d.date, d.description);
    // Si la fila y el libro dicen a qué cuenta fue, tiene que ser la misma: pasar lo mismo a otra no es repetirlo.
    const otherOf = ({ draft, transfer }: (typeof candidates)[number]): Id | null =>
      transfer === null ? null : transfer.fromAccountId === draft.accountId ? transfer.toAccountId : transfer.fromAccountId;
    const matches = new Map<ImportPreviewRow, Existing>();
    /** Recibos ya gastados enteros: sus partes no valen otra vez. */
    const spent = new Set<string>();
    for (const list of [existing, parts]) {
      const pool = new Map<string, Existing[]>();
      for (const e of list) {
        if (e.group_id !== null && spent.has(e.group_id)) continue;
        const key = keyOf(e.account_id, e.direction, Number(e.amount_minor), e.date, e.description);
        const same = pool.get(key);
        if (same === undefined) pool.set(key, [e]);
        else same.push(e);
      }
      for (const r of candidates) {
        if (matches.has(r) || (list === parts && !partRows.has(r.index))) continue;
        const references = referencesOf(r.draft.values ?? {});
        const same = pool.get(rowKey(r)) ?? [];
        const other = otherOf(r);
        const at = same.findIndex((e) => (other === null || e.other_id === null || e.other_id === other) && !differentReference({ references }, { references: parseReferences(e.refs) }));
        if (at < 0) continue;
        const match = same.splice(at, 1)[0]!;
        matches.set(r, match);
        if (list === existing && match.group_id !== null) spent.add(match.group_id);
      }
    }
    const seen = new Set<string>();
    const unseen: typeof candidates = [];
    for (const r of candidates) {
      const key = rowKey(r);
      const match = matches.get(r);
      // Dos partes iguales de una compra dividida son dos.
      const own = `${key}|${partRows.get(r.index) ?? ''}|${otherOf(r) ?? ''}`;
      if (match !== undefined) isRepeated(r, { id: match.id, seq: Number(match.seq), date: match.date });
      else if (seen.has(own)) {
        r.issues.push('duplicate_in_file');
        if (r.status === 'ok') r.status = 'warning';
      } else if (r.transfer === null) unseen.push(r);
      seen.add(own);
    }
    // Lo que no es idéntico: la misma regla que al anotar.
    const near = await matchExisting(
      deps.driver,
      unseen.map(({ draft: d }) => ({ accountId: d.accountId, direction: d.kind === 'income' ? 'in' : 'out', amountMinor: d.amountMinor, date: d.date, description: d.description, references: referencesOf(d.values ?? {}) })),
      {
        candidates: existing.filter((e) => e.kind !== 'transfer').map((e) => ({
          id: e.id, seq: Number(e.seq), accountId: e.account_id, direction: e.direction, amountMinor: Number(e.amount_minor), date: e.date, description: e.description,
        })),
      },
    );
    unseen.forEach((r, i) => {
      const match = near[i];
      if (!match) return;
      r.issues.push('possible_duplicate');
      r.duplicateOf = { transactionId: match.id, seq: match.seq, date: match.date };
      if (r.status === 'ok') r.status = 'warning';
    });
  }

  async function propose(rows: readonly ImportPreviewRow[], ctx: ReadingContext, pace: Pace): Promise<void> {
    for (const [i, r] of rows.entries()) {
      if (r.draft !== null && r.status !== 'opening_suspect' && r.status !== 'duplicate' && r.transfer === null) {
        const filled = autofill(partialOf(r.draft), { ...ctx.fill, expected: r.match ?? null });
        // Una opción que se va a crear ya es lo que dice el archivo.
        for (const p of r.pendingOptions) delete filled.values[p.fieldId];
        r.filled = filled;
      }
      // Los impuestos se enseñan sobre lo que de verdad se va a guardar.
      if (r.draft !== null) r.filled = withTaxes(r, ctx.fill.taxes!, ctx.fields).filled ?? null;
      await pace('propose', i + 1, rows.length);
    }
  }

  const withSimilar = (options: ReadRows['newOptions'], fields: readonly Field[]): ImportPreview['newOptions'] =>
    options.map((o) => {
      const key = normalizeSearch(o.label);
      const similar = fields.find((f) => f.id === o.fieldId)!.options.filter((x) => x.active && editDistance(normalizeSearch(x.label), key) <= 2);
      return { ...o, similar: similar.map(({ id, label }) => ({ id, label })) };
    });

  /**
   * Las opciones nuevas del archivo, dentro de la importación: una por campo y texto. Si ya hay una activa, se reutiliza;
   * si la había quitado deshacer una importación, vuelve.
   */
  async function createOptions(u: UowCtx, { fields, undone }: Reading, wanted: ReadonlyMap<string, { fieldId: Id; label: string }>): Promise<{ idOf: Map<string, Id>; changes: AuditRecordInput['changes'] }> {
    const idOf = new Map<string, Id>();
    const changes: AuditRecordInput['changes'] = [];
    const rows: SqlValue[][] = [];
    const revived: Id[] = [];
    const nextOrder = new Map<Id, number>();
    const now = u.clock.now().toISOString();
    for (const [key, { fieldId, label }] of wanted) {
      const field = fields.find((f) => f.id === fieldId);
      if (field === undefined || field.type !== 'list') throw new DomainError('not_found', { entity: 'field', id: fieldId });
      if (!field.active) throw new DomainError('field_inactive', { fieldId });
      const same = field.options.find((o) => o.active && normalizeSearch(o.label) === normalizeSearch(label));
      if (same !== undefined) {
        idOf.set(key, same.id);
        continue;
      }
      const again = undone.find((o) => o.fieldId === fieldId && normalizeSearch(o.label) === normalizeSearch(label));
      if (again !== undefined) {
        idOf.set(key, again.id);
        revived.push(again.id);
        changes.push({ entityId: again.id, path: 'active', old: false, new: true });
        continue;
      }
      const sortOrder = nextOrder.get(fieldId) ?? field.options.reduce((max, o) => Math.max(max, o.sortOrder), -1) + 1;
      nextOrder.set(fieldId, sortOrder + 1);
      const id = u.ids.next();
      idOf.set(key, id);
      rows.push([id, fieldId, label, sortOrder, now, now]);
      changes.push({ entityId: id, path: '*', new: { fieldId, label } });
    }
    if (rows.length > 0) {
      await u.tx.runMany(
        `INSERT INTO field_options (id, field_id, key, label, color, applies_to, sort_order, deactivated_at, merged_into_id, created_at, updated_at)
         VALUES (?, ?, NULL, ?, NULL, 'both', ?, NULL, NULL, ?, ?)`,
        rows,
      );
      u.touch('field_options');
    }
    if (revived.length > 0) {
      await u.tx.run('UPDATE field_options SET deactivated_at = NULL, updated_at = ? WHERE id IN (SELECT value FROM json_each(?))', [now, JSON.stringify(revived)]);
      u.touch('field_options');
    }
    return { idOf, changes };
  }

  /** El saldo inicial anulado vuelve con lo que dice ahora el archivo: una cuenta solo puede tener uno. */
  async function reviveOpening(u: UowCtx, workspaceId: Id, closed: IsoDate | null, id: Id, draft: CreateManyDraft & { kind: 'opening' }): Promise<AuditRecordInput['changes']> {
    const { tx: before } = await loadOne(u.tx, id);
    assertOpenDates(closed, [before.date, draft.date]);
    await assertWorkspaceCapacity(u.tx, workspaceId, draft.amountMinor - before.amountMinor);
    const now = u.clock.now().toISOString();
    const after = {
      ...before, amountMinor: draft.amountMinor, direction: draft.direction, date: draft.date, description: draft.description ?? before.description,
      status: 'active' as const, voidReason: null, voidedAt: null, updatedAt: now,
    };
    await writeEdits(u, before, after, now);
    return diffTransaction(before, after).map((c) => ({ entityId: id, ...c }));
  }

  /** El lote de una importación sin movimientos nuevos: solo revivió el saldo inicial. */
  async function insertEmptyBatch(u: UowCtx, input: Omit<CreateManyInput, 'drafts' | 'audit'>): Promise<InsertBatchResult> {
    const batchId = u.ids.next();
    await u.tx.run(insertSql('batches'), recordValues('batches', {
      id: batchId, workspace_id: input.workspaceId, account_id: input.batch.accountId, source: input.batch.source, label: input.batch.label ?? '',
      control_total_minor: null, control_mismatch_accepted: 0, meta: toJson(input.batch.meta), created_at: u.clock.now().toISOString(),
    }));
    u.touch('batches');
    return { batchId, ids: [], transactions: [], sumMinor: 0 };
  }

  async function commit(workspaceId: Id, accountId: Id, previewData: ImportPreview, opts: CommitOptions): Promise<Mutation<ImportResult>> {
    const include = new Set(opts.include);
    const accepted = new Set(opts.fill ?? []);
    const alike = new Set(opts.alike ?? []);
    const pace = createPace(opts);
    const m = await mutate(deps, workspaceId, 'import.commit', async (u): Promise<Omit<ImportResult, 'check'>> => {
      const ctx = await loadReading(u.tx, workspaceId, accountId, u.clock.today(), { withFill: false, withTaxes: opts.taxes === true });
      const openingTaken = new Set<Id>(ctx.openings.keys());
      const chosen: Array<{ row: ImportPreviewRow; draft: CreateManyDraft; accountId: Id }> = [];
      const wanted = new Map<string, { fieldId: Id; label: string }>();
      const optionKey = (p: { fieldId: Id; label: string }) => `${p.fieldId}|${normalizeSearch(p.label)}`;
      for (const row of previewData.rows) {
        if (!include.has(row.index) || row.draft === null || !canBring(row)) continue;
        if (row.opening !== null) {
          // Ya tiene saldo inicial: no entra otra vez, y menos como un movimiento.
          if (openingTaken.has(row.opening.accountId)) continue;
          openingTaken.add(row.opening.accountId);
          const o = row.opening;
          chosen.push({
            row,
            draft: { kind: 'opening', accountId: o.accountId, amountMinor: o.amountMinor, direction: o.direction, date: o.date, description: o.description },
            accountId: o.accountId,
          });
          continue;
        }
        const { kind: _, accountId: from, ...common } = row.draft;
        const values = { ...row.draft.values };
        chosen.push(
          row.transfer === null
            ? { row, draft: { ...row.draft, values }, accountId: from }
            : { row, draft: { ...common, ...row.transfer, values, kind: 'transfer' }, accountId: row.transfer.fromAccountId },
        );
        for (const p of row.pendingOptions) if (!wanted.has(optionKey(p))) wanted.set(optionKey(p), p);
      }
      if (chosen.length === 0) throw new DomainError('batch_empty');
      const skipped = previewData.rows.filter((r) => r.status !== 'empty' && r.status !== 'ignored').length - chosen.length;

      const options = await createOptions(u, ctx, wanted);
      const category = ctx.fields.find((f) => f.role === 'category' && f.type === 'list')?.id ?? '';
      for (const { row, draft } of chosen) {
        if (draft.kind === 'opening' || !('values' in draft) || draft.values === undefined) continue;
        for (const [fieldId, v] of Object.entries(row.filled?.values ?? {})) {
          if (v.source !== 'said' && (v.confidence === 'low' ? alike : accepted).has(row.index)) draft.values[fieldId] ??= v.value;
        }
        for (const p of row.pendingOptions) draft.values[p.fieldId] = { type: 'list', optionId: options.idOf.get(optionKey(p))! };
        // Se guardan los impuestos que se enseñaron, ni uno más; y si la categoría propuesta no entra, ellos tampoco.
        const left = row.filled?.values[category] !== undefined && draft.values[category] === undefined;
        const taxIds = !left && opts.taxes === true && ctx.fill.taxes !== NO_TAX_DEFAULTS ? (row.filled?.taxIds?.value ?? []) : [];
        if (draft.kind !== 'transfer' && taxIds.length > 0) draft.taxes = taxIds.map((taxId) => ({ taxId }));
      }

      const voided = new Map(
        (await u.tx.all<{ id: string; account_id: string }>("SELECT id, account_id FROM transactions WHERE workspace_id = ? AND kind = 'opening' AND status = 'voided'", [workspaceId]))
          .map((r) => [r.account_id, r.id]),
      );
      const revivedId = (c: (typeof chosen)[number]) => (c.draft.kind === 'opening' ? voided.get(c.accountId) : undefined);
      // Los revividos van primero, por id: son más viejos que los nuevos, y en ese orden los busca `earlierImport`.
      const revived = chosen.filter((c) => revivedId(c) !== undefined).sort((a, b) => (revivedId(a)! < revivedId(b)! ? -1 : 1));
      const fresh = chosen.filter((c) => revivedId(c) === undefined);
      const adopted = revived.map((c) => revivedId(c)!);
      const changes = [...options.changes];
      for (const c of revived) changes.push(...(await reviveOpening(u, workspaceId, ctx.closedThrough, revivedId(c)!, c.draft as CreateManyDraft & { kind: 'opening' })));
      // Lo revivido deja de ser del lote que lo trajo antes.
      for (const id of adopted) {
        await u.tx.run(
          `UPDATE batches SET meta = json_set(COALESCE(meta, '{}'), '$.released', json_insert(COALESCE(json_extract(meta, '$.released'), '[]'), '$[#]', :id))
           WHERE workspace_id = :ws AND (id = (SELECT batch_id FROM transactions WHERE id = :id) OR EXISTS (SELECT 1 FROM json_each(batches.meta, '$.adopted') j WHERE j.value = :id))`,
          { id, ws: workspaceId },
        );
      }

      const accountsUsed = new Set(chosen.map((c) => c.accountId));
      const createdIds = options.changes.map((c) => c.entityId!);
      const input: CreateManyInput = {
        workspaceId,
        batch: {
          source: 'import',
          accountId: accountsUsed.size === 1 ? ([...accountsUsed][0] as Id) : null,
          label: opts.fileName,
          meta: {
            fileName: opts.fileName,
            ...(opts.mapping === undefined ? {} : { mapping: opts.mapping }),
            fingerprint: previewData.fingerprint,
            rows: previewData.rows.length,
            imported: chosen.length,
            skipped,
            createdOptionIds: createdIds,
            rowIndexes: [...revived, ...fresh].map((c) => c.row.index),
            ...(adopted.length === 0 ? {} : { adopted }),
          },
        },
        drafts: fresh.map((c) => c.draft),
        audit: { action: 'import', message: 'audit.import.commit', params: { fileName: opts.fileName, imported: chosen.length, skipped, createdOptions: createdIds.length } },
      };
      const result = fresh.length === 0 ? await insertEmptyBatch(u, input) : await insertBatch(u, input, pace);
      // El historial cuenta también lo revivido.
      const params = { ...(input.audit.params as Record<string, unknown>), count: chosen.length, sumMinor: Money.sum([result.sumMinor, ...revived.map((c) => (c.draft as { amountMinor: Minor }).amountMinor)]) };
      await recordBatch(u, { ...input, audit: { ...input.audit, params } }, result, changes);
      const idOf = new Map([...revived.map((c) => [c.row.index, revivedId(c)!] as const), ...fresh.map((c, i) => [c.row.index, result.ids[i]!] as const)]);
      return {
        batchId: result.batchId,
        imported: chosen.length,
        skipped,
        createdOptions: createdIds.length,
        rows: chosen.map((c) => ({ index: c.row.index, transactionId: idOf.get(c.row.index)! })),
      };
    });
    const { batchId, skipped } = m.value;
    const check = await readTx(deps, (tx) => batchTotals(tx, batchId)).then(
      (book): ImportCheck => ({ file: previewData.fileTotals, book, matches: skipped === 0 && sameTotals(previewData.fileTotals, book) }),
      () => null,
    );
    return { ...m, value: { ...m.value, check } };
  }

  return {
    parse: (text, opts) => parseCsvText(text, opts),
    decode: (bytes) => decodeCsvBytes(bytes),
    fromRows: (rows, opts) => tableFromRows(rows, opts?.headerRow !== undefined ? { headerRow: opts.headerRow } : {}),
    pastedTable,
    suggestMapping: (raw, fields) => suggestMapping(raw, fields),
    looksLikeStatement,
    preview: (workspaceId, accountId, raw, mapping, opts) => previewSource(workspaceId, accountId, { kind: 'table', raw, mapping }, opts),
    previewText: (workspaceId, accountId, text, opts) => previewSource(workspaceId, accountId, { kind: 'text', text }, opts),
    commit,
    async template(workspaceId) {
      const ws = await deps.driver.get('SELECT id FROM workspaces WHERE id = ?', [workspaceId]);
      if (ws === undefined) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
      const fields = await deps.driver.all<{ label: string }>('SELECT label FROM fields WHERE workspace_id = ? AND deactivated_at IS NULL ORDER BY sort_order, id', [workspaceId]);
      return ['Fecha', 'Descripción', 'Entrada', 'Salida', 'Cuenta', 'Notas', ...fields.map((f) => f.label)];
    },
  };
}
