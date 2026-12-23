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
import { looksLikeStatement, OPENING_RE, readTable, suggestMapping, type ReadingContext, type ReadRows } from '../importing/table';
import { pastedTable, readPasted } from '../importing/text';
import type { ColumnMapping, EarlierImport, ImportCheck, ImportPreview, ImportPreviewRow, ImportResult, ImportTotals } from '../importing/types';
import { closedThrough } from '../integrity/period';
import { MAX_MINOR, Money } from '../money';
import { createPace, type Pace, type PaceOptions } from '../pace';
import type { SqlExecutor, SqlValue } from '../ports';
import { LINK_DAYS } from '../schedule-match';
import { sha256Hex } from '../sha256';
import { selectColumns, toAccount, toCurrency, type AccountRecord, type WorkspaceRecord } from '../sql/rows';
import { cellToText, decodeCsvBytes, tableFromRows, type Cell, type RawTable, type TextEncoding } from '../tabular/cells';
import { parseCsvText } from '../tabular/csv';
import { usualTaxes } from '../tax-defaults';
import { editDistance, normalizeSearch } from '../text';
import type { Account, Currency, Direction, Field, Id, IsoDate, Minor, Mutation } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { matchExisting, parseReferences, referencesSql } from './duplicates';
import { loadFillContext } from './habits';
import { receiptHeadSql, receiptMinorSql } from './receipts';
import { loadUpcoming, scheduleItems, type UpcomingState } from './schedules';
import { insertBatch, recordBatch, type CreateManyDraft, type CreateManyInput, type TxDraft } from './transactions';
import { normalizeValues, presentValues, referencesOf } from './validation';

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
  /** Qué entraría de una tabla. No escribe nada. */
  preview(workspaceId: Id, accountId: Id, raw: RawTable, mapping: ColumnMapping, opts?: PaceOptions): Promise<ImportPreview>;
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
     WHERE batch_id = ? AND status = 'active' GROUP BY kind, direction`,
    [batchId],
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
    const match = matchExpected(partialOf(row.draft!), agenda, debts).find((m) => m.clear);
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

async function loadReading(tx: SqlExecutor, workspaceId: Id, accountId: Id, today: IsoDate): Promise<ReadingContext & { records: Account[] }> {
  const ws = await tx.get<WorkspaceRecord>('SELECT * FROM workspaces WHERE id = ?', [workspaceId]);
  if (ws === undefined) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
  if (ws.archived_at !== null) throw new DomainError('workspace_archived', { id: workspaceId });
  const account = await tx.get<AccountRecord>('SELECT * FROM accounts WHERE id = ?', [accountId]);
  if (account === undefined) throw new DomainError('not_found', { entity: 'account', id: accountId });
  if (account.workspace_id !== workspaceId) throw new DomainError('workspace_mismatch', { accountId });
  if (account.archived_at !== null) throw new DomainError('account_archived', { accountId });
  const records = (await tx.all<AccountRecord>(`SELECT ${selectColumns('accounts')} FROM accounts WHERE workspace_id = ? AND held_for IS NULL ORDER BY sort_order, id`, [workspaceId])).map(toAccount);
  const openings = await tx.all<{ account_id: string; date: string }>("SELECT account_id, date FROM transactions WHERE workspace_id = ? AND kind = 'opening'", [workspaceId]);
  const fill = await loadFillContext(tx, workspaceId);
  return {
    accountId, currency: toCurrency(ws), today, accounts: records, records, fields: fill.fields, fill,
    openings: new Map(openings.map((r) => [r.account_id, r.date])),
    closedThrough: await closedThrough(tx, workspaceId),
  };
}

/** El mismo contenido da el mismo resumen, se llame como se llame el archivo. */
function fingerprintOf(source: PreviewSource): string {
  if (source.kind === 'text') return sha256Hex(source.text.replace(/\s+/g, ' ').trim());
  return sha256Hex([source.raw.headers, ...source.raw.rows.map((r) => r.map(cellToText))].map((r) => r.join('\u001f')).join('\u001e'));
}

/** La vez anterior que se trajo este mismo archivo, con el movimiento que dio cada fila (si sigue activo). */
async function earlierImport(tx: SqlExecutor, workspaceId: Id, fingerprint: string): Promise<{ batch: EarlierImport; rows: Map<number, { id: Id; seq: number; date: IsoDate }> } | null> {
  const found = await tx.all<{ id: string; label: string; created_at: string; indexes: string }>(
    `SELECT id, label, created_at, json_extract(meta, '$.rowIndexes') AS indexes FROM batches
     WHERE workspace_id = ? AND source = 'import' AND json_extract(meta, '$.fingerprint') = ? ORDER BY created_at DESC, id DESC`,
    [workspaceId, fingerprint],
  );
  const rows = new Map<number, { id: Id; seq: number; date: IsoDate }>();
  let batch: EarlierImport | null = null;
  for (const b of found) {
    // Cada fila dio un movimiento, en su orden; de una transferencia, el lado que sale es el primero.
    const written = await tx.all<{ id: string; seq: number; date: string; status: string }>(
      "SELECT id, seq, date, status FROM transactions WHERE batch_id = ? AND NOT (kind = 'transfer' AND direction = 'in') ORDER BY id",
      [b.id],
    );
    const indexes = JSON.parse(b.indexes) as number[];
    if (indexes.length !== written.length) continue;
    written.forEach((t, i) => {
      if (t.status === 'active' && !rows.has(indexes[i]!)) rows.set(indexes[i]!, { id: t.id, seq: Number(t.seq), date: t.date });
    });
    if (batch === null && written.some((t) => t.status === 'active')) batch = { batchId: b.id, at: b.created_at, label: b.label };
  }
  return batch === null ? null : { batch, rows };
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createImportCsvService(deps: CoreDeps): ImportCsvService {
  async function previewSource(workspaceId: Id, accountId: Id, source: PreviewSource, opts: PaceOptions = {}): Promise<ImportPreview> {
    const pace = createPace(opts);
    const today = deps.clock.today();
    const fingerprint = fingerprintOf(source);
    // Lo que hace falta para proponer se lee aquí, una vez para todas las filas.
    const { ctx, upcoming, earlier } = await readTx(deps, async (tx) => ({
      ctx: await loadReading(tx, workspaceId, accountId, today),
      upcoming: await loadUpcoming(tx, workspaceId, today),
      earlier: await earlierImport(tx, workspaceId, fingerprint),
    }));
    const read = source.kind === 'table' ? await readTable(source.raw, source.mapping, ctx, pace) : await readPasted(source.text, ctx.records, ctx, pace);
    const { rows } = read;
    capVolume(rows);
    markOpenings(rows, ctx.openings);
    await markDuplicates(workspaceId, rows, earlier?.rows ?? new Map(), pace);
    matchRows(rows, upcoming);
    await propose(rows, ctx, pace);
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
  function markOpenings(rows: ImportPreviewRow[], known: ReadonlyMap<Id, IsoDate>): void {
    const taken = new Set<Id>(known.keys());
    for (const r of rows) {
      if (r.draft === null || !OPENING_RE.test(normalizeSearch(r.draft.description))) continue;
      const { accountId, amountMinor, kind, date, description } = r.draft;
      r.status = 'opening_suspect';
      r.issues = r.issues.filter((i) => i !== 'before_opening');
      if (taken.has(accountId)) r.skipByDefault = true;
      else {
        taken.add(accountId);
        r.opening = { accountId, amountMinor, direction: kind === 'income' ? 'in' : 'out', date, description };
      }
    }
  }

  /** Lo que ya está en el libro: porque es el mismo archivo, porque es idéntico o porque se parece (core/duplicates.ts). */
  async function markDuplicates(workspaceId: Id, rows: readonly ImportPreviewRow[], before: ReadonlyMap<number, { id: Id; seq: number; date: IsoDate }>, pace: Pace): Promise<void> {
    const isRepeated = (r: ImportPreviewRow, t: { id: Id; seq: number; date: IsoDate }) => {
      Object.assign(r, { status: 'duplicate', skipByDefault: true, opening: null, duplicateOf: { transactionId: t.id, seq: t.seq, date: t.date } });
    };
    for (const r of rows) {
      const same = r.draft === null ? undefined : before.get(r.index);
      if (same !== undefined) isRepeated(r, same);
    }
    const candidates = rows.filter((r): r is ImportPreviewRow & { draft: TxDraft } => r.draft !== null && r.status !== 'opening_suspect' && r.status !== 'duplicate');
    if (candidates.length === 0) return;
    await pace('compare', 0, candidates.length);
    let [from, to] = [candidates[0]!.draft.date, candidates[0]!.draft.date];
    for (const { draft: { date } } of candidates) [from, to] = [date < from ? date : from, date > to ? date : to];
    const accountIds = [...new Set(candidates.map((r) => r.draft.accountId))];
    const existing = await deps.driver.all<{ id: string; account_id: string; seq: number; kind: string; direction: Direction; amount_minor: number; date: string; description: string; refs: string | null }>(
      // El banco trae la compra entera: una dividida se compara con el total de su recibo.
      `SELECT t.id, t.account_id, t.seq, t.kind, t.direction, ${receiptMinorSql('t')} AS amount_minor, t.date, t.description, ${referencesSql} AS refs FROM transactions t
       WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind IN ('income', 'expense', 'transfer') AND ${receiptHeadSql('t')}
         AND t.account_id IN (SELECT value FROM json_each(?)) AND t.date BETWEEN ? AND ?
       ORDER BY t.date, t.seq`,
      [workspaceId, JSON.stringify(accountIds), addDays(from, -3), addDays(to, 3)],
    );
    const keyOf = (account: string, direction: string, amount: Minor, date: string, text: string) => `${account}|${direction}|${amount}|${date}|${normalizeSearch(text)}`;
    const pool = new Map<string, typeof existing>();
    for (const e of existing) {
      const key = keyOf(e.account_id, e.direction, Number(e.amount_minor), e.date, e.description);
      const list = pool.get(key);
      if (list === undefined) pool.set(key, [e]);
      else list.push(e);
    }
    const seen = new Set<string>();
    const unseen: typeof candidates = [];
    for (const r of candidates) {
      const d = r.draft;
      const key = keyOf(d.accountId, d.kind === 'income' ? 'in' : 'out', d.amountMinor, d.date, d.description);
      const references = referencesOf(d.values ?? {});
      const same = pool.get(key) ?? [];
      const at = same.findIndex((e) => !differentReference({ references }, { references: parseReferences(e.refs) }));
      const match = at < 0 ? undefined : same.splice(at, 1)[0];
      if (match !== undefined) isRepeated(r, { id: match.id, seq: Number(match.seq), date: match.date });
      else if (seen.has(key)) {
        r.issues.push('duplicate_in_file');
        if (r.status === 'ok') r.status = 'warning';
      } else if (r.transfer === null) unseen.push(r);
      seen.add(key);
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
    const category = ctx.fields.find((f) => f.role === 'category')?.id;
    for (const [i, r] of rows.entries()) {
      if (r.draft !== null && r.status !== 'opening_suspect' && r.status !== 'duplicate' && r.transfer === null) {
        const filled = autofill(partialOf(r.draft), { ...ctx.fill, expected: r.match ?? null });
        // Una opción que se va a crear ya es lo que dice el archivo.
        for (const p of r.pendingOptions) {
          delete filled.values[p.fieldId];
          if (p.fieldId === category) filled.taxIds = null;
        }
        r.filled = filled;
      }
      await pace('propose', i + 1, rows.length);
    }
  }

  const withSimilar = (options: ReadRows['newOptions'], fields: readonly Field[]): ImportPreview['newOptions'] =>
    options.map((o) => {
      const key = normalizeSearch(o.label);
      const similar = fields.find((f) => f.id === o.fieldId)!.options.filter((x) => x.active && editDistance(normalizeSearch(x.label), key) <= 2);
      return { ...o, similar: similar.map(({ id, label }) => ({ id, label })) };
    });

  /** Las opciones nuevas del archivo, dentro de la importación: una por campo y texto; si ya hay una activa, se reutiliza. */
  async function createOptions(u: UowCtx, fields: readonly Field[], wanted: ReadonlyMap<string, { fieldId: Id; label: string }>): Promise<{ idOf: Map<string, Id>; changes: AuditRecordInput['changes'] }> {
    const idOf = new Map<string, Id>();
    const changes: AuditRecordInput['changes'] = [];
    const rows: SqlValue[][] = [];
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
    return { idOf, changes };
  }

  async function commit(workspaceId: Id, accountId: Id, previewData: ImportPreview, opts: CommitOptions): Promise<Mutation<ImportResult>> {
    const include = new Set(opts.include);
    const accepted = new Set(opts.fill ?? []);
    const alike = new Set(opts.alike ?? []);
    const pace = createPace(opts);
    const m = await mutate(deps, workspaceId, 'import.commit', async (u): Promise<Omit<ImportResult, 'check'>> => {
      const ctx = await loadReading(u.tx, workspaceId, accountId, u.clock.today());
      const openingTaken = new Set<Id>(ctx.openings.keys());
      const chosen: Array<{ row: ImportPreviewRow; draft: CreateManyDraft; accountId: Id }> = [];
      const wanted = new Map<string, { fieldId: Id; label: string }>();
      const optionKey = (p: { fieldId: Id; label: string }) => `${p.fieldId}|${normalizeSearch(p.label)}`;
      for (const row of previewData.rows) {
        if (!include.has(row.index) || row.draft === null || row.status === 'error' || row.status === 'empty' || row.status === 'ignored') continue;
        if (row.opening !== null && !openingTaken.has(row.opening.accountId)) {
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

      const options = await createOptions(u, ctx.fields, wanted);
      for (const { row, draft } of chosen) {
        if (draft.kind === 'opening' || !('values' in draft) || draft.values === undefined) continue;
        for (const [fieldId, v] of Object.entries(row.filled?.values ?? {})) {
          if (v.source !== 'said' && (v.confidence === 'low' ? alike : accepted).has(row.index)) draft.values[fieldId] ??= v.value;
        }
        for (const p of row.pendingOptions) draft.values[p.fieldId] = { type: 'list', optionId: options.idOf.get(optionKey(p))! };
      }

      if (opts.taxes === true) {
        const optionOf = (values: TxDraft['values'], role: 'category' | 'contact'): Id | null => {
          const field = ctx.fields.find((f) => f.role === role && values?.[f.id]?.type === 'list');
          const value = field && values?.[field.id];
          return value?.type === 'list' ? value.optionId : null;
        };
        const defaults = ctx.fill.taxes!;
        for (const { draft } of chosen) {
          if (draft.kind === 'opening' || draft.kind === 'transfer' || draft.amountMinor === 0) continue;
          const taxIds = usualTaxes(defaults, {
            direction: draft.kind === 'income' ? 'in' : 'out', date: draft.date, categoryOptionId: optionOf(draft.values, 'category'), contactId: optionOf(draft.values, 'contact'),
          });
          if (taxIds.length > 0) draft.taxes = taxIds.map((taxId) => ({ taxId }));
        }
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
            rowIndexes: chosen.map((c) => c.row.index),
          },
        },
        drafts: chosen.map((c) => c.draft),
        audit: { action: 'import', message: 'audit.import.commit', params: { fileName: opts.fileName, imported: chosen.length, skipped, createdOptions: createdIds.length } },
      };
      const result = await insertBatch(u, input, pace);
      await recordBatch(u, input, result, options.changes);
      return {
        batchId: result.batchId,
        imported: chosen.length,
        skipped,
        createdOptions: createdIds.length,
        rows: chosen.map((c, i) => ({ index: c.row.index, transactionId: result.ids[i]! })),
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
