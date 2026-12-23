// Importación tabular: CSV y Excel (ARCHITECTURE.md 3.5; PLAN.md "Importar desde Excel").
//
// El servicio trabaja con datos YA tabulares (cabeceras + filas de celdas string/number/Date): la UI parsea
// el CSV con parseCsvText (papaparse) o el .xlsx con read-excel-file y pasa las filas por tableFromRows. Leer
// celdas, fechas, montos y columnas es común con los estados de cuenta: está en core/tabular.
// Flujo: detectar columnas → mapeo editable → vista previa (nada se escribe) → confirmación, que guarda
// todo como UN lote 'import' anulable con UNA acción de historial (transactions.createMany) y nunca toca
// movimientos existentes.
import { addDays, diffDays } from '../dates';
import { DomainError, type ErrorCode } from '../errors';
import { closedThrough } from '../integrity/period';
import { MAX_MINOR, Money, type MoneyParseError } from '../money';
import type { SqlExecutor } from '../ports';
import {
  toCurrency,
  toField,
  type AccountRecord,
  type FieldOptionRecord,
  type FieldRecord,
  type WorkspaceRecord,
} from '../sql/rows';
import {
  cellToText,
  columnCells,
  decodeCsvBytes,
  detectColumns,
  detectDateFormat,
  detectNumberLocale,
  IN_TYPE_VALUES,
  isBlank,
  parseAmountCell,
  parseDateCell,
  tableFromRows,
  type Cell,
  type ColumnGuess,
  type ColumnKind,
  type DateFormat,
  type RawTable,
  type ResolvedDateFormat,
} from '../tabular/cells';
import { csvText, parseCsvText } from '../tabular/csv';
import { editDistance, normalizeSearch } from '../text';
import { csvSafeText } from '../export/tabular';
import type { Currency, Direction, Field, FieldValue, FieldValues, Id, IsoDate, Minor, Mutation, Warning } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import type { OpeningInput } from './accounts';
import { receiptHeadSql, receiptMinorSql } from './receipts';
import { defaultTaxes } from './taxes';
import { createTransactionsService, type CreateManyDraft, type TxDraft } from './transactions';
import { charLength, loadWorkspaceContext, MAX_DESCRIPTION_LENGTH, MAX_LABEL_LENGTH, MAX_NOTES_LENGTH } from './validation';

export * from '../tabular/cells';
export { parseCsvText } from '../tabular/csv';

// ── Tipos ────────────────────────────────────────────────────────────────────────────

export interface ColumnMapping {
  date: { column: number; format: DateFormat };
  amount:
    | { mode: 'signed'; column: number } // negativo = salida
    | { mode: 'split'; inColumn: number; outColumn: number } // columnas Debe/Haber, Entrada/Salida
    | { mode: 'with_type'; column: number; typeColumn: number; inValues: string[] };
  /** Cómo vienen los números: 'es-DO' (1,234.56), 'es-ES' (1.234,56) o 'auto'. */
  amountLocale: string;
  description: { column: number } | { fixed: string };
  notes?: { column: number };
  /** Columna con el nombre de la cuenta; vacía → la cuenta elegida al importar. */
  account?: { column: number };
  fields: Record<Id, { column: number }>; // listas: el texto se casa con opciones
  /** Alias del usuario para listas: texto (se normaliza) → id de opción existente. */
  optionMap?: Record<Id, Record<string, Id>>;
  createMissingOptions: boolean;
}

export type ImportRowStatus = 'ok' | 'warning' | 'error' | 'duplicate' | 'opening_suspect' | 'empty';

export type ImportIssue =
  | ErrorCode
  | MoneyParseError
  | Warning['code']
  | 'unparseable_date'
  | 'amount_empty'
  | 'both_amounts'
  | 'unknown_account'
  | 'unknown_option'
  | 'invalid_value'
  | 'duplicate_in_file'
  | 'opening_suspect';

/** Fila que se importaría como saldo inicial de su cuenta. */
export type ImportOpening = OpeningInput & { accountId: Id; description: string };

export interface ImportPreviewRow {
  index: number;
  status: ImportRowStatus;
  skipByDefault: boolean;
  /** Movimiento a crear (null si la fila no se puede leer). */
  draft: TxDraft | null;
  /** Si la fila parece un saldo inicial y su cuenta aún no tiene: se importa como saldo inicial. */
  opening: ImportOpening | null;
  issues: ImportIssue[];
  /** Opciones de lista que se crearán al confirmar y se pondrán en esta fila. */
  pendingOptions: Array<{ fieldId: Id; label: string }>;
  duplicateOf: { transactionId: Id; seq: number; date: IsoDate } | null;
  raw: string[];
}

export interface ImportTotals {
  inMinor: Minor;
  outMinor: Minor;
  /** Saldos iniciales (con signo), en su propia línea: nunca suman a entradas/salidas. */
  openingMinor: Minor;
  count: number;
}

/** Dos sumas hechas por separado al terminar: la del archivo, al leerlo, y la del lote, releída del libro. */
export interface ImportCheck {
  file: ImportTotals;
  book: ImportTotals;
  /** Suman lo mismo y no quedó ninguna fila fuera. */
  matches: boolean;
}

export interface ImportPreview {
  rows: ImportPreviewRow[];
  totals: ImportTotals; // solo filas que se importarían por defecto
  /** Todo lo legible del archivo, se importe o no (duplicados incluidos). */
  fileTotals: ImportTotals;
  newOptions: Array<{ fieldId: Id; label: string; rowCount: number; similar: Array<{ id: Id; label: string }> }>;
  accountHasOpening: boolean;
  resolved: { dateFormat: ResolvedDateFormat; amountLocale: string };
}

export interface ImportPreviewResult extends ImportPreview {
  /** Total neto declarado del archivo − neto a importar (null si no se declaró). */
  fileTotalDifferenceMinor: Minor | null;
  fileTotalDifference: { netMinor: Minor | null; inMinor: Minor | null; outMinor: Minor | null };
}

export interface ImportResult {
  batchId: Id;
  imported: number;
  /** Filas con algo escrito que no entraron. */
  skipped: number;
  createdOptions: number;
  /** null si no se pudo releer: la importación ya está guardada, solo falta la comprobación. */
  check: ImportCheck | null;
}

export interface ImportCsvService {
  parse(text: string, opts?: { delimiter?: string }): RawTable; // papaparse, detecta delimitador
  /** Bytes de un .csv → texto (UTF-8 o, si no lo es, windows-1252). */
  decode(bytes: Uint8Array): { text: string; encoding: 'utf-8' | 'latin1' };
  /** Filas de read-excel-file (u otra hoja) → RawTable, saltando el preámbulo. */
  fromRows(rows: readonly (readonly Cell[])[], opts?: { headerRow?: number }): RawTable;
  detectColumns(raw: RawTable, fields?: Field[]): ColumnGuess[];
  suggestMapping(raw: RawTable, fields: Field[]): Partial<ColumnMapping>; // "Fecha", "Monto", "Débito", "Concepto"...
  preview(
    workspaceId: Id,
    accountId: Id,
    raw: RawTable,
    mapping: ColumnMapping,
    opts?: { fileTotalMinor?: Minor; fileTotalInMinor?: Minor; fileTotalOutMinor?: Minor },
  ): Promise<ImportPreviewResult>;
  /**
   * Nada se guarda antes de esto. Crea opciones nuevas + un lote 'import'. Nunca toca movimientos existentes. `taxes`:
   * a cada fila, los impuestos que le tocan por su categoría y su contacto, dentro del monto del archivo.
   */
  commit(
    workspaceId: Id,
    accountId: Id,
    preview: ImportPreview,
    opts: { include: number[] /* índices de filas */; fileName: string; mapping: ColumnMapping; taxes?: boolean },
  ): Promise<Mutation<ImportResult>>;
  /** CSV modelo con las columnas de los campos del espacio (Frappe Books). */
  templateCsv(workspaceId: Id): Promise<string>;
  /** Lo mismo como tabla, para escribir un .xlsx con write-excel-file. */
  templateTable(workspaceId: Id): Promise<{ headers: string[]; rows: string[][] }>;
}

/** Lo que suma un lote, leído del libro. */
async function batchTotals(tx: SqlExecutor, batchId: Id): Promise<ImportTotals> {
  const groups = await tx.all<{ kind: string; direction: Direction; total: number; n: number }>(
    `SELECT kind, direction, SUM(amount_minor) AS total, COUNT(*) AS n FROM transactions
     WHERE batch_id = ? AND status = 'active' GROUP BY kind, direction`,
    [batchId],
  );
  const totals: ImportTotals = { inMinor: 0, outMinor: 0, openingMinor: 0, count: 0 };
  for (const g of groups) {
    const total = Number(g.total);
    if (g.kind === 'opening') totals.openingMinor = Money.add(totals.openingMinor, Money.signed(total, g.direction));
    else if (g.direction === 'in') totals.inMinor = Money.add(totals.inMinor, total);
    else totals.outMinor = Money.add(totals.outMinor, total);
    totals.count += Number(g.n);
  }
  return totals;
}

const sameTotals = (a: ImportTotals, b: ImportTotals): boolean =>
  a.inMinor === b.inMinor && a.outMinor === b.outMinor && a.openingMinor === b.openingMinor && a.count === b.count;

function separatorsOf(locale: string): { group: string; decimal: string } {
  const parts = new Intl.NumberFormat(locale, { useGrouping: true }).formatToParts(1234567.5);
  return {
    group: parts.find((p) => p.type === 'group')?.value ?? ',',
    decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.',
  };
}

/** Campo de tipo número (cantidades, no dinero): admite el separador decimal del locale. */
function parseNumberValue(cell: Cell, locale: string): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  if (typeof cell !== 'string') return null;
  const { group, decimal } = separatorsOf(locale);
  const s = cell.replace(/\s/g, '').split(group === '.' || group === ',' ? group : '\u0000').join('').replace(decimal, '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

const TRUE_WORDS = new Set(['si', 's', 'yes', 'y', 'true', 'verdadero', '1', 'x', '✓', '✔', 'ok']);
const FALSE_WORDS = new Set(['no', 'n', 'false', 'falso', '0']);

function suggest(raw: RawTable, fields: readonly Field[]): Partial<ColumnMapping> {
  const guesses = detectColumns(raw, fields);
  const first = (k: ColumnKind) => guesses.find((g) => g.kind === k)?.column;
  const out: Partial<ColumnMapping> = { fields: {}, createMissingOptions: true };
  const date = first('date');
  if (date !== undefined) out.date = { column: date, format: detectDateFormat(columnCells(raw, date)) };
  const inCol = first('amount_in');
  const outCol = first('amount_out');
  const amount = first('amount');
  const type = first('type');
  let amountCells: Cell[] = [];
  if (inCol !== undefined && outCol !== undefined) {
    out.amount = { mode: 'split', inColumn: inCol, outColumn: outCol };
    amountCells = [...columnCells(raw, inCol), ...columnCells(raw, outCol)];
  } else if (amount !== undefined && type !== undefined) {
    const seen = new Map<string, string>();
    for (const c of columnCells(raw, type)) {
      const n = normalizeSearch(cellToText(c));
      if (IN_TYPE_VALUES.has(n) && !seen.has(n)) seen.set(n, cellToText(c).trim());
    }
    out.amount = { mode: 'with_type', column: amount, typeColumn: type, inValues: [...seen.values()] };
    amountCells = columnCells(raw, amount);
  } else {
    const single = amount ?? inCol ?? outCol;
    if (single !== undefined) {
      out.amount = { mode: 'signed', column: single };
      amountCells = columnCells(raw, single);
    }
  }
  out.amountLocale = detectNumberLocale(amountCells);
  const desc = first('description');
  if (desc !== undefined) out.description = { column: desc };
  const notes = first('notes');
  if (notes !== undefined) out.notes = { column: notes };
  const account = first('account');
  if (account !== undefined) out.account = { column: account };
  const mapped: Record<Id, { column: number }> = {};
  for (const g of guesses) {
    if (g.kind === 'field' && g.fieldId !== undefined && mapped[g.fieldId] === undefined) mapped[g.fieldId] = { column: g.column };
  }
  out.fields = mapped;
  return out;
}

// ── Contexto de la BD ────────────────────────────────────────────────────────────────

interface Ctx {
  currency: Currency;
  accounts: AccountRecord[];
  fields: Field[];
  openings: Map<Id, IsoDate>;
  closedThrough: IsoDate | null;
}

async function loadCtx(tx: SqlExecutor, workspaceId: Id, accountId: Id): Promise<Ctx> {
  const ws = await tx.get<WorkspaceRecord>('SELECT * FROM workspaces WHERE id = ?', [workspaceId]);
  if (ws === undefined) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
  if (ws.archived_at !== null) throw new DomainError('workspace_archived', { id: workspaceId });
  const account = await tx.get<AccountRecord>('SELECT * FROM accounts WHERE id = ?', [accountId]);
  if (account === undefined) throw new DomainError('not_found', { entity: 'account', id: accountId });
  if (account.workspace_id !== workspaceId) throw new DomainError('workspace_mismatch', { accountId });
  if (account.archived_at !== null) throw new DomainError('account_archived', { accountId });
  const accounts = await tx.all<AccountRecord>('SELECT * FROM accounts WHERE workspace_id = ? AND held_for IS NULL ORDER BY sort_order, id', [workspaceId]);
  const fieldRows = await tx.all<FieldRecord>('SELECT * FROM fields WHERE workspace_id = ? ORDER BY sort_order, id', [workspaceId]);
  const options = await tx.all<FieldOptionRecord>(
    'SELECT o.* FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ? ORDER BY o.sort_order, o.id',
    [workspaceId],
  );
  const openingRows = await tx.all<{ account_id: string; date: string }>(
    "SELECT account_id, date FROM transactions WHERE workspace_id = ? AND kind = 'opening'",
    [workspaceId],
  );
  return {
    currency: toCurrency(ws),
    accounts,
    fields: fieldRows.map((f) => toField(f, options)),
    openings: new Map(openingRows.map((r) => [r.account_id, r.date])),
    closedThrough: await closedThrough(tx, workspaceId),
  };
}

const OPENING_RE =
  /^(saldo|balance)( (inicial|anterior|de apertura|apertura|al inicio|previo|arrastrado|traspasado|initial|opening|forward))|^(opening balance|apertura de cuenta|saldo$)/;

const ERROR_ISSUES = new Set<ImportIssue>([
  'unparseable_date',
  'amount_empty',
  'both_amounts',
  'unknown_account',
  'account_archived',
  'description_required',
  'text_too_long',
  'period_closed',
  'empty',
  'not_a_number',
  'too_many_decimals',
  'too_large',
  'negative_not_allowed',
]);

function similarDescription(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return true;
  return editDistance(a, b) <= Math.max(2, Math.floor(Math.min(a.length, b.length) / 5));
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createImportCsvService(deps: CoreDeps): ImportCsvService {
  const transactions = createTransactionsService(deps);

  async function templateHeaders(workspaceId: Id): Promise<string[]> {
    const ws = await deps.driver.get('SELECT id FROM workspaces WHERE id = ?', [workspaceId]);
    if (ws === undefined) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
    const fields = await deps.driver.all<{ label: string }>(
      'SELECT label FROM fields WHERE workspace_id = ? AND deactivated_at IS NULL ORDER BY sort_order, id',
      [workspaceId],
    );
    return ['Fecha', 'Descripción', 'Entrada', 'Salida', 'Cuenta', 'Notas', ...fields.map((f) => f.label)];
  }

  async function preview(
    workspaceId: Id,
    accountId: Id,
    raw: RawTable,
    mapping: ColumnMapping,
    opts: { fileTotalMinor?: Minor; fileTotalInMinor?: Minor; fileTotalOutMinor?: Minor } = {},
  ): Promise<ImportPreviewResult> {
    const today = deps.clock.today();
    const ctx = await readTx(deps, (tx) => loadCtx(tx, workspaceId, accountId));
    for (const fieldId of Object.keys(mapping.fields)) {
      if (!ctx.fields.some((f) => f.id === fieldId)) throw new DomainError('not_found', { entity: 'field', id: fieldId });
    }
    const at = (row: Cell[], column: number | undefined): Cell => (column === undefined ? null : row[column]);

    const dateFormat: ResolvedDateFormat =
      mapping.date.format === 'auto' ? detectDateFormat(columnCells(raw, mapping.date.column)) : mapping.date.format;
    const amountColumns =
      mapping.amount.mode === 'split' ? [mapping.amount.inColumn, mapping.amount.outColumn] : [mapping.amount.column];
    const amountLocale =
      mapping.amountLocale === 'auto' || mapping.amountLocale === ''
        ? detectNumberLocale(amountColumns.flatMap((c) => columnCells(raw, c)))
        : mapping.amountLocale;
    const parseAmount = (c: Cell) => parseAmountCell(c, amountLocale, ctx.currency);
    // Hay bancos que escriben los débitos en negativo dentro de su propia columna: si ninguno es positivo, el signo
    // solo repite que es salida. Si hay de los dos, el negativo suelto es una devolución.
    const outAsMagnitude =
      mapping.amount.mode === 'split' &&
      columnCells(raw, mapping.amount.outColumn).every((c) => {
        const r = parseAmount(c);
        return !r.ok || r.value <= 0;
      });
    const inValues = new Set(mapping.amount.mode === 'with_type' ? mapping.amount.inValues.map((v) => normalizeSearch(v)) : []);
    const accountsByName = new Map(ctx.accounts.map((a) => [normalizeSearch(a.name), a]));
    // Varias cuentas con el mismo nombre (una archivada): gana la activa.
    for (const a of ctx.accounts) if (a.archived_at === null) accountsByName.set(normalizeSearch(a.name), a);
    const optionAliases = new Map<Id, Map<string, Id>>();
    for (const [fieldId, aliases] of Object.entries(mapping.optionMap ?? {})) {
      optionAliases.set(fieldId, new Map(Object.entries(aliases).map(([k, v]) => [normalizeSearch(k), v])));
    }
    const newOptions = new Map<string, { fieldId: Id; label: string; rowCount: number }>();

    const rows: ImportPreviewRow[] = raw.rows.map((row, index) => {
      const issues = new Set<ImportIssue>();
      const pendingOptions: Array<{ fieldId: Id; label: string }> = [];
      const rawText = row.map(cellToText);
      const base: ImportPreviewRow = {
        index,
        status: 'empty',
        skipByDefault: true,
        draft: null,
        opening: null,
        issues: [],
        pendingOptions,
        duplicateOf: null,
        raw: rawText,
      };
      if (row.every(isBlank)) return base;

      const date = parseDateCell(at(row, mapping.date.column), dateFormat, { today });
      if (date === null) issues.add('unparseable_date');
      else if (ctx.closedThrough !== null && date <= ctx.closedThrough) issues.add('period_closed');

      let signed: Minor | null = null;
      if (mapping.amount.mode === 'split') {
        const inCell = at(row, mapping.amount.inColumn);
        const outCell = at(row, mapping.amount.outColumn);
        const a = parseAmount(inCell);
        const b = parseAmount(outCell);
        const aEmpty = !a.ok && a.error === 'empty';
        const bEmpty = !b.ok && b.error === 'empty';
        if (aEmpty && bEmpty) issues.add('amount_empty');
        else if (!a.ok && !aEmpty) issues.add(a.error);
        else if (!b.ok && !bEmpty) issues.add(b.error);
        else {
          const inV = a.ok ? a.value : 0;
          const outV = b.ok ? (outAsMagnitude ? Math.abs(b.value) : b.value) : 0;
          if (inV !== 0 && outV !== 0) issues.add('both_amounts');
          else signed = Money.sub(inV, outV);
        }
      } else {
        const r = parseAmount(at(row, mapping.amount.column));
        if (!r.ok) issues.add(r.error === 'empty' ? 'amount_empty' : r.error);
        else if (mapping.amount.mode === 'with_type') {
          const isIn = inValues.has(normalizeSearch(cellToText(at(row, mapping.amount.typeColumn))));
          const abs = r.value < 0 ? -r.value : r.value;
          signed = isIn ? abs : -abs;
        } else signed = r.value;
      }

      let rowAccount = accountId;
      if (mapping.account !== undefined) {
        const name = normalizeSearch(cellToText(at(row, mapping.account.column)));
        if (name !== '') {
          const found = accountsByName.get(name);
          if (found === undefined) issues.add('unknown_account');
          else if (found.archived_at !== null) issues.add('account_archived');
          else rowAccount = found.id;
        }
      }

      const description =
        'fixed' in mapping.description
          ? mapping.description.fixed.trim()
          : cellToText(at(row, mapping.description.column)).replace(/\s+/g, ' ').trim();
      if (description === '') issues.add('description_required');
      const notes = mapping.notes ? cellToText(at(row, mapping.notes.column)).trim() : '';
      if (charLength(description) > MAX_DESCRIPTION_LENGTH || charLength(notes) > MAX_NOTES_LENGTH) issues.add('text_too_long');

      const values: FieldValues = {};
      for (const [fieldId, { column }] of Object.entries(mapping.fields)) {
        const field = ctx.fields.find((f) => f.id === fieldId) as Field;
        const cell = at(row, column);
        if (isBlank(cell)) continue;
        if (!field.active) {
          issues.add('field_inactive');
          continue;
        }
        let value: FieldValue | null = null;
        switch (field.type) {
          case 'text':
            value = { type: 'text', value: cellToText(cell).trim() };
            break;
          case 'number': {
            const n = parseNumberValue(cell, amountLocale);
            if (n === null) issues.add('invalid_value');
            else value = { type: 'number', value: n };
            break;
          }
          case 'date': {
            const d = parseDateCell(cell, 'auto', { today });
            if (d === null) issues.add('invalid_value');
            else value = { type: 'date', value: d };
            break;
          }
          case 'bool': {
            const word = typeof cell === 'boolean' ? (cell ? 'true' : 'false') : normalizeSearch(cellToText(cell));
            if (TRUE_WORDS.has(word)) value = { type: 'bool', value: true };
            else if (FALSE_WORDS.has(word)) value = { type: 'bool', value: false };
            else issues.add('invalid_value');
            break;
          }
          case 'list': {
            const label = cellToText(cell).replace(/\s+/g, ' ').trim();
            const key = normalizeSearch(label);
            const alias = optionAliases.get(fieldId)?.get(key);
            let option = alias !== undefined ? field.options.find((o) => o.id === alias) : field.options.find((o) => normalizeSearch(o.label) === key && o.active);
            if (option === undefined && alias === undefined) option = field.options.find((o) => normalizeSearch(o.label) === key);
            // Opción fusionada: se sigue la cadena hasta la activa.
            for (let hops = 0; option !== undefined && !option.active && option.mergedIntoId !== null && hops < 10; hops++) {
              const next = option.mergedIntoId;
              option = field.options.find((o) => o.id === next);
            }
            if (option !== undefined) {
              if (option.active) value = { type: 'list', optionId: option.id };
              else issues.add('option_inactive');
            } else if (mapping.createMissingOptions && charLength(label) > MAX_LABEL_LENGTH) {
              issues.add('invalid_value'); // no cabe como opción: el movimiento entra sin ese dato
            } else if (mapping.createMissingOptions) {
              pendingOptions.push({ fieldId, label });
              const k = `${fieldId}|${key}`;
              const entry = newOptions.get(k);
              if (entry) entry.rowCount++;
              else newOptions.set(k, { fieldId, label, rowCount: 1 });
            } else issues.add('unknown_option');
            break;
          }
        }
        if (value !== null && !(value.type === 'text' && value.value === '')) values[fieldId] = value;
      }

      if (signed === 0) issues.add('zero_amount');
      if (date !== null) {
        // Una importación suele traer meses de historia: solo se avisa de lo que parece un error de tecleo
        // (más de 90 días en el futuro o más de 10 años atrás).
        const ahead = diffDays(today, date);
        if (ahead > 90 || ahead < -3650) issues.add('far_date');
        const openingDate = ctx.openings.get(rowAccount);
        if (openingDate !== undefined && date < openingDate) issues.add('before_opening');
      }

      const hasError = [...issues].some((i) => ERROR_ISSUES.has(i));
      const draft: TxDraft | null =
        !hasError && date !== null && signed !== null
          ? {
              accountId: rowAccount,
              kind: signed < 0 ? 'expense' : 'income',
              amountMinor: signed < 0 ? -signed : signed,
              date,
              description,
              ...(notes !== '' ? { notes } : {}),
              values,
            }
          : null;
      return {
        ...base,
        status: hasError ? 'error' : issues.size > 0 ? 'warning' : 'ok',
        skipByDefault: hasError,
        draft,
        issues: [...issues],
      };
    });

    // Suma exacta del archivo: una fila que haría pasar la suma de montos de MAX_MINOR es ilegible (too_large),
    // así los totales de la vista previa nunca salen de los enteros seguros (sin RangeError).
    let volume = 0n;
    for (const r of rows) {
      if (r.draft === null) continue;
      if (volume + BigInt(r.draft.amountMinor) > BigInt(MAX_MINOR)) {
        r.status = 'error';
        r.skipByDefault = true;
        r.draft = null;
        r.issues = [...r.issues, 'too_large'];
        continue;
      }
      volume += BigInt(r.draft.amountMinor);
    }

    // Saldos iniciales: una fila "Saldo anterior/inicial" no es una entrada. Si la cuenta ya tiene saldo
    // inicial se salta (no se cuenta dos veces); si no, la primera se importa como saldo inicial.
    const openingTaken = new Set<Id>(ctx.openings.keys());
    for (const r of rows) {
      if (r.draft === null || !OPENING_RE.test(normalizeSearch(r.draft.description))) continue;
      const d = r.draft;
      r.status = 'opening_suspect';
      r.issues = r.issues.filter((i) => i !== 'before_opening');
      if (openingTaken.has(d.accountId)) {
        r.skipByDefault = true;
      } else {
        openingTaken.add(d.accountId);
        r.opening = {
          accountId: d.accountId,
          amountMinor: d.amountMinor,
          direction: d.kind === 'income' ? 'in' : 'out',
          date: d.date,
          description: d.description,
        };
      }
    }

    // Duplicados contra lo que ya está en la BD (activos, entradas y salidas).
    const candidates = rows.filter((r) => r.draft !== null && r.status !== 'opening_suspect');
    if (candidates.length > 0) {
      const dates = candidates.map((r) => (r.draft as TxDraft).date).sort();
      const from = addDays(dates[0] as IsoDate, -3);
      const to = addDays(dates[dates.length - 1] as IsoDate, 3);
      const accountIds = [...new Set(candidates.map((r) => (r.draft as TxDraft).accountId))];
      const existing = await deps.driver.all<{
        id: string;
        account_id: string;
        seq: number;
        direction: string;
        amount_minor: number;
        date: string;
        description: string;
      }>(
        // El banco trae la compra entera: una dividida se compara con el total de su recibo.
        `SELECT t.id, t.account_id, t.seq, t.direction, ${receiptMinorSql('t')} AS amount_minor, t.date, t.description FROM transactions t
         WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind IN ('income', 'expense') AND ${receiptHeadSql('t')}
           AND t.account_id IN (${accountIds.map(() => '?').join(', ')}) AND t.date BETWEEN ? AND ?
         ORDER BY t.date, t.seq`,
        [workspaceId, ...accountIds, from, to],
      );
      const keyOf = (account: string, direction: string, amount: number, date: string, desc: string) =>
        `${account}|${direction}|${String(amount)}|${date}|${normalizeSearch(desc)}`;
      const pool = new Map<string, typeof existing>();
      // Los del mismo monto, cuenta y sentido, en orden: comparar cada fila con todo lo existente era lento.
      const sameAmount = new Map<string, typeof existing>();
      const amountKey = (account: string, direction: string, amount: number) => `${account}|${direction}|${String(amount)}`;
      for (const e of existing) {
        const a = amountKey(e.account_id, e.direction, Number(e.amount_minor));
        const peers = sameAmount.get(a);
        if (peers === undefined) sameAmount.set(a, [e]);
        else peers.push(e);
        const k = keyOf(e.account_id, e.direction, Number(e.amount_minor), e.date, e.description);
        pool.set(k, [...(pool.get(k) ?? []), e]);
      }
      const seenInFile = new Set<string>();
      for (const r of candidates) {
        const d = r.draft as TxDraft;
        const direction: Direction = d.kind === 'income' ? 'in' : 'out';
        const k = keyOf(d.accountId, direction, d.amountMinor, d.date, d.description);
        const exact = pool.get(k);
        const match = exact?.shift();
        if (match !== undefined) {
          r.status = 'duplicate';
          r.skipByDefault = true;
          r.duplicateOf = { transactionId: match.id, seq: Number(match.seq), date: match.date };
        } else if (seenInFile.has(k)) {
          r.issues.push('duplicate_in_file');
          if (r.status === 'ok') r.status = 'warning';
        } else {
          const desc = normalizeSearch(d.description);
          const near = sameAmount.get(amountKey(d.accountId, direction, d.amountMinor))?.find(
            (e) =>
              Math.abs(diffDays(e.date, d.date)) <= 3 &&
              (e.date === d.date || similarDescription(normalizeSearch(e.description), desc)),
          );
          if (near !== undefined) {
            r.issues.push('possible_duplicate');
            r.duplicateOf = { transactionId: near.id, seq: Number(near.seq), date: near.date };
            if (r.status === 'ok') r.status = 'warning';
          }
        }
        seenInFile.add(k);
      }
    }

    const sumUp = (pick: (r: ImportPreviewRow) => boolean): ImportTotals => {
      let inMinor = 0;
      let outMinor = 0;
      let openingMinor = 0;
      let count = 0;
      for (const r of rows) {
        if (r.draft === null || !pick(r)) continue;
        if (r.status === 'opening_suspect') {
          if (r.opening === null) continue;
          openingMinor = Money.add(openingMinor, Money.signed(r.opening.amountMinor, r.opening.direction));
        } else if (r.draft.kind === 'income') inMinor = Money.add(inMinor, r.draft.amountMinor);
        else outMinor = Money.add(outMinor, r.draft.amountMinor);
        count++;
      }
      return { inMinor, outMinor, openingMinor, count };
    };
    const totals = sumUp((r) => !r.skipByDefault);
    const fileTotals = sumUp(() => true);
    const net = Money.sub(totals.inMinor, totals.outMinor);
    const diff = {
      netMinor: opts.fileTotalMinor === undefined ? null : Money.sub(opts.fileTotalMinor, net),
      inMinor: opts.fileTotalInMinor === undefined ? null : Money.sub(opts.fileTotalInMinor, totals.inMinor),
      outMinor: opts.fileTotalOutMinor === undefined ? null : Money.sub(opts.fileTotalOutMinor, totals.outMinor),
    };

    const similarFor = (fieldId: Id, label: string) => {
      const field = ctx.fields.find((f) => f.id === fieldId) as Field;
      const key = normalizeSearch(label);
      return field.options
        .filter((o) => o.active && editDistance(normalizeSearch(o.label), key) <= 2)
        .map((o) => ({ id: o.id, label: o.label }));
    };

    return {
      rows,
      totals,
      fileTotals,
      newOptions: [...newOptions.values()].map((o) => ({ ...o, similar: similarFor(o.fieldId, o.label) })),
      accountHasOpening: ctx.openings.has(accountId),
      resolved: { dateFormat, amountLocale },
      fileTotalDifferenceMinor: diff.netMinor,
      fileTotalDifference: diff,
    };
  }

  async function commit(
    workspaceId: Id,
    accountId: Id,
    previewData: ImportPreview,
    opts: { include: number[]; fileName: string; mapping: ColumnMapping; taxes?: boolean },
  ): Promise<Mutation<ImportResult>> {
    const ctx = await readTx(deps, (tx) => loadCtx(tx, workspaceId, accountId));
    const include = new Set(opts.include);
    const openingTaken = new Set<Id>(ctx.openings.keys());
    const chosen: Array<{ row: ImportPreviewRow; draft: CreateManyDraft; accountId: Id }> = [];
    for (const row of previewData.rows) {
      if (!include.has(row.index) || row.draft === null || row.status === 'error' || row.status === 'empty') continue;
      if (row.opening !== null && !openingTaken.has(row.opening.accountId)) {
        openingTaken.add(row.opening.accountId);
        const o = row.opening;
        chosen.push({
          row,
          draft: { kind: 'opening', accountId: o.accountId, amountMinor: o.amountMinor, direction: o.direction, date: o.date, description: o.description },
          accountId: o.accountId,
        });
      } else {
        chosen.push({ row, draft: { ...row.draft, values: { ...row.draft.values } }, accountId: row.draft.accountId });
      }
    }
    if (chosen.length === 0) throw new DomainError('batch_empty');
    const nonEmpty = previewData.rows.filter((r) => r.status !== 'empty').length;
    const skipped = nonEmpty - chosen.length;

    // Opciones nuevas: una por campo y texto normalizado; si ya existe (activa), se reutiliza.
    const wanted = new Map<string, { fieldId: Id; label: string }>();
    for (const { row, draft } of chosen) {
      if (draft.kind === 'opening') continue;
      for (const p of row.pendingOptions) {
        const k = `${p.fieldId}|${normalizeSearch(p.label)}`;
        if (!wanted.has(k)) wanted.set(k, p);
      }
    }
    const optionIds = new Map<string, Id>();
    const created: Id[] = [];
    if (wanted.size > 0) {
      await mutate(deps, workspaceId, 'import.options', async (u) => {
        const now = u.clock.now().toISOString();
        for (const [k, p] of wanted) {
          const field = ctx.fields.find((f) => f.id === p.fieldId);
          if (field === undefined || field.type !== 'list') throw new DomainError('not_found', { entity: 'field', id: p.fieldId });
          if (!field.active) throw new DomainError('field_inactive', { fieldId: p.fieldId });
          const current = await u.tx.all<{ id: string; label: string }>(
            'SELECT id, label FROM field_options WHERE field_id = ? AND deactivated_at IS NULL',
            [p.fieldId],
          );
          const same = current.find((o) => normalizeSearch(o.label) === normalizeSearch(p.label));
          if (same !== undefined) {
            optionIds.set(k, same.id);
            continue;
          }
          const order = await u.tx.get<{ m: number | null }>('SELECT MAX(sort_order) AS m FROM field_options WHERE field_id = ?', [p.fieldId]);
          const id = u.ids.next();
          await u.tx.run(
            `INSERT INTO field_options (id, field_id, key, label, color, applies_to, sort_order, deactivated_at, merged_into_id, created_at, updated_at)
             VALUES (?, ?, NULL, ?, NULL, 'both', ?, NULL, NULL, ?, ?)`,
            [id, p.fieldId, p.label, Number(order?.m ?? -1) + 1, now, now],
          );
          optionIds.set(k, id);
          created.push(id);
        }
        if (created.length > 0) u.touch('field_options');
      });
    }
    for (const { row, draft } of chosen) {
      if (draft.kind === 'opening' || !('values' in draft) || draft.values === undefined) continue;
      for (const p of row.pendingOptions) {
        const id = optionIds.get(`${p.fieldId}|${normalizeSearch(p.label)}`);
        if (id !== undefined) draft.values[p.fieldId] = { type: 'list', optionId: id };
      }
    }

    if (opts.taxes === true) {
      const optionOf = (values: TxDraft['values'], role: 'category' | 'contact'): Id | null => {
        const field = ctx.fields.find((f) => f.role === role && values?.[f.id]?.type === 'list');
        const value = field && values?.[field.id];
        return value?.type === 'list' ? value.optionId : null;
      };
      const asking = chosen.flatMap(({ draft }) => (draft.kind === 'opening' || draft.kind === 'transfer' || draft.amountMinor === 0 ? [] : [draft]));
      const usual = await readTx(deps, async (tx) =>
        defaultTaxes(tx, (await loadWorkspaceContext(tx, workspaceId)).taxes, workspaceId, asking.map((d) => ({
          direction: d.kind === 'income' ? 'in' : 'out', date: d.date, categoryOptionId: optionOf(d.values, 'category'), contactId: optionOf(d.values, 'contact'),
        }))),
      );
      for (const [i, draft] of asking.entries()) if (usual[i]!.length > 0) draft.taxes = usual[i]!;
    }

    const accountsUsed = new Set(chosen.map((c) => c.accountId));
    const imported = chosen.length;
    try {
      const m = await transactions.createMany({
        workspaceId,
        batch: {
          source: 'import',
          accountId: accountsUsed.size === 1 ? ([...accountsUsed][0] as Id) : null,
          label: opts.fileName,
          meta: {
            fileName: opts.fileName,
            mapping: opts.mapping,
            rows: previewData.rows.length,
            imported,
            skipped,
            createdOptionIds: created,
            rowIndexes: chosen.map((c) => c.row.index),
          },
        },
        drafts: chosen.map((c) => c.draft),
        audit: {
          action: 'import',
          message: 'audit.import.commit',
          params: { fileName: opts.fileName, imported, skipped, createdOptions: created.length },
        },
      });
      const { batchId } = m.value;
      const check = await readTx(deps, (tx) => batchTotals(tx, batchId)).then(
        (book): ImportCheck => ({ file: previewData.fileTotals, book, matches: skipped === 0 && sameTotals(previewData.fileTotals, book) }),
        () => null,
      );
      return {
        value: { batchId, imported, skipped, createdOptions: created.length, check },
        warnings: m.warnings,
        auditActionId: m.auditActionId,
      };
    } catch (e) {
      // La importación no entró: las opciones recién creadas (sin uso) se retiran para no dejar rastro.
      if (created.length > 0) {
        // Si la limpieza también falla, manda el error de la importación (`.catch` al final).
        await mutate(deps, workspaceId, 'import.options.rollback', async (u) => {
          await u.tx.run(
            `DELETE FROM field_options WHERE id IN (${created.map(() => '?').join(', ')})
             AND id NOT IN (SELECT value_option_id FROM transaction_field_values WHERE value_option_id IS NOT NULL)`,
            created,
          );
          u.touch('field_options');
        }).catch(() => undefined);
      }
      throw e;
    }
  }

  return {
    parse: (text, opts) => parseCsvText(text, opts),
    decode: (bytes) => decodeCsvBytes(bytes),
    fromRows: (rows, opts) => tableFromRows(rows, opts?.headerRow !== undefined ? { headerRow: opts.headerRow } : {}),
    detectColumns: (raw, fields) => detectColumns(raw, fields),
    suggestMapping: (raw, fields) => suggest(raw, fields),
    preview,
    commit,
    async templateCsv(workspaceId) {
      const headers = await templateHeaders(workspaceId);
      // Los nombres de campo van protegidos contra fórmulas (=, +, -, @); parseCsvText los devuelve tal cual.
      return csvText([headers.map(csvSafeText)]);
    },
    async templateTable(workspaceId) {
      return { headers: await templateHeaders(workspaceId), rows: [] };
    },
  };
}

// Reexporta para la UI los tipos de valores que viajan en los borradores.
export type { FieldValue, FieldValues } from '../types';
