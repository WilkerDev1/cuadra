// Una tabla (CSV, Excel o columnas pegadas) → filas de movimiento. Puro: lo que hay en el libro llega en el contexto. Aquí
// solo se lee; qué está repetido y qué se propone lo pone services/importCsv.
import { autofill, conceptKey, type FillContext } from '../autofill';
import { diffDays } from '../dates';
import { DomainError } from '../errors';
import { Money } from '../money';
import type { Pace } from '../pace';
import { charLength, MAX_DESCRIPTION_LENGTH, MAX_LABEL_LENGTH, MAX_NOTES_LENGTH } from '../services/validation';
import { isSummaryLabel, signFromWords } from '../statements/words';
import {
  cellToText,
  columnCells,
  detectColumns,
  detectDateFormat,
  detectNumberLocale,
  IN_TYPE_VALUES,
  isBlank,
  normHeader,
  OUT_TYPE_VALUES,
  parseAmountCell,
  parseDateCell,
  PROBE_CURRENCY,
  TRANSFER_TYPE_VALUES,
  type Cell,
  type ColumnKind,
  type RawTable,
  type ResolvedDateFormat,
} from '../tabular/cells';
import type { ParsedLine } from '../statements/types';
import { normalizeSearch } from '../text';
import type { Currency, Direction, Field, FieldValue, FieldValues, Id, IsoDate, Minor } from '../types';
import type { ColumnMapping, ImportIssue, ImportPreviewRow, StatedTotal } from './types';

/** Lo que hace falta saber del libro para leer un archivo. */
export interface ReadingContext {
  accountId: Id;
  currency: Currency;
  today: IsoDate;
  accounts: ReadonlyArray<{ id: Id; name: string; archivedAt: string | null }>;
  fields: readonly Field[];
  openings: ReadonlyMap<Id, IsoDate>;
  closedThrough: IsoDate | null;
  fill: FillContext;
}

export interface ReadRows {
  rows: ImportPreviewRow[];
  newOptions: Array<{ fieldId: Id; label: string; rowCount: number }>;
  unknownAccounts: Array<{ name: string; rowCount: number }>;
  statedTotals: StatedTotal[];
  resolved: { dateFormat: ResolvedDateFormat; amountLocale: string };
}

export const OPENING_RE =
  /^(saldo|balance)( (inicial|anterior|de apertura|apertura|al inicio|previo|arrastrado|traspasado|initial|opening|forward))|^(opening balance|apertura de cuenta|saldo$)/;

const ERROR_ISSUES = new Set<ImportIssue>([
  'unparseable_date', 'amount_empty', 'both_amounts', 'unknown_account', 'account_archived', 'description_required', 'text_too_long', 'period_closed',
  'foreign_currency', 'empty', 'not_a_number', 'too_many_decimals', 'too_large', 'negative_not_allowed',
]);

const emptyRow = (index: number, raw: string[]): ImportPreviewRow => ({
  index, status: 'empty', skipByDefault: true, draft: null, opening: null, transfer: null, issues: [], pendingOptions: [], duplicateOf: null, filled: null, match: null, raw,
});

/** Lo que se comprueba igual en cualquier fila, venga de una tabla o de un texto. */
export function finishRow(row: ImportPreviewRow, issues: Set<ImportIssue>, ctx: ReadingContext): ImportPreviewRow {
  const { draft } = row;
  if (draft !== null) {
    if (draft.description === '') issues.add('description_required');
    if (charLength(draft.description) > MAX_DESCRIPTION_LENGTH || charLength(draft.notes ?? '') > MAX_NOTES_LENGTH) issues.add('text_too_long');
    if (ctx.closedThrough !== null && draft.date <= ctx.closedThrough) issues.add('period_closed');
    if (draft.amountMinor === 0) issues.add('zero_amount');
    // Se suelen traer meses de historia: solo se avisa de lo que parece un error de tecleo.
    const ahead = diffDays(ctx.today, draft.date);
    if (ahead > 90 || ahead < -3650) issues.add('far_date');
    const opening = ctx.openings.get(draft.accountId);
    if (opening !== undefined && draft.date < opening) issues.add('before_opening');
  }
  const bad = [...issues].some((i) => ERROR_ISSUES.has(i));
  return { ...row, status: bad ? 'error' : issues.size > 0 ? 'warning' : 'ok', skipByDefault: bad, draft: bad ? null : draft, transfer: bad ? null : row.transfer, issues: [...issues] };
}

const ignored = (row: ImportPreviewRow, why: ImportIssue): ImportPreviewRow => ({ ...row, status: 'ignored', issues: [why] });

/** Entra o sale, cuando el archivo no lo dice: por su categoría, por la última vez y por sus palabras. */
function directionOf(description: string, values: FieldValues, ctx: ReadingContext): Direction | null {
  for (const f of ctx.fields) {
    const v = f.role === 'category' ? values[f.id] : undefined;
    const applies = v?.type === 'list' ? f.options.find((o) => o.id === v.optionId)?.appliesTo : undefined;
    if (applies === 'in' || applies === 'out') return applies;
  }
  const { kind } = autofill({ kind: null, accountId: null, amountMinor: null, date: null, description, values }, ctx.fill);
  if (kind !== null) return kind.value === 'income' ? 'in' : 'out';
  if (/^(?:ventas?|vendi|vendimos|cobros?|cobre|ingresos?)(?![a-z])/.test(normalizeSearch(description))) return 'in';
  const sign = signFromWords(description);
  return sign === 0 ? null : sign > 0 ? 'in' : 'out';
}

// ── Leer cada columna ────────────────────────────────────────────────────────────────

function separatorsOf(locale: string): { group: string; decimal: string } {
  const parts = new Intl.NumberFormat(locale, { useGrouping: true }).formatToParts(1234567.5);
  return { group: parts.find((p) => p.type === 'group')?.value ?? ',', decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.' };
}

/** Campo de tipo número (cantidades, no dinero): admite el separador decimal del archivo. */
function parseNumberValue(cell: Cell, { group, decimal }: { group: string; decimal: string }): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  if (typeof cell !== 'string') return null;
  const s = cell.replace(/\s/g, '').split(group === '.' || group === ',' ? group : '\u0000').join('').replace(decimal, '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

const TRUE_WORDS = new Set(['si', 's', 'yes', 'y', 'true', 'verdadero', '1', 'x', '✓', '✔', 'ok']);
const FALSE_WORDS = new Set(['no', 'n', 'false', 'falso', '0']);

/** Busca opciones por su texto: la activa, un alias del usuario, o la que quedó tras una fusión. */
function optionFinder(field: Field, aliases: Readonly<Record<string, Id>>) {
  const byLabel = new Map<string, Field['options'][number]>();
  for (const o of field.options) if (o.active || !byLabel.has(normalizeSearch(o.label))) byLabel.set(normalizeSearch(o.label), o);
  const byId = new Map(field.options.map((o) => [o.id, o]));
  const alias = new Map(Object.entries(aliases).map(([k, v]) => [normalizeSearch(k), v]));
  return (label: string) => {
    const key = normalizeSearch(label);
    let option = alias.has(key) ? byId.get(alias.get(key)!) : byLabel.get(key);
    for (let hops = 0; option !== undefined && !option.active && option.mergedIntoId !== null && hops < 10; hops++) option = byId.get(option.mergedIntoId);
    return option;
  };
}

export async function readTable(raw: RawTable, mapping: ColumnMapping, ctx: ReadingContext, pace: Pace): Promise<ReadRows> {
  const fields = Object.entries(mapping.fields).map(([id, { column }]) => {
    const field = ctx.fields.find((f) => f.id === id);
    if (field === undefined) throw new DomainError('not_found', { entity: 'field', id });
    return { field, column, find: optionFinder(field, mapping.optionMap?.[id] ?? {}) };
  });
  const at = (row: readonly Cell[], column: number | undefined): Cell => (column === undefined ? null : row[column]);
  const textAt = (row: readonly Cell[], column: number | undefined) => cellToText(at(row, column)).replace(/\s+/g, ' ').trim();

  const dateFormat: ResolvedDateFormat = mapping.date.format === 'auto' ? detectDateFormat(columnCells(raw, mapping.date.column)) : mapping.date.format;
  const { amount } = mapping;
  const amountColumns = amount.mode === 'split' ? [amount.inColumn, amount.outColumn] : [amount.column];
  const amountLocale = mapping.amountLocale === 'auto' || mapping.amountLocale === '' ? detectNumberLocale(amountColumns.flatMap((c) => columnCells(raw, c))) : mapping.amountLocale;
  const separators = separatorsOf(amountLocale);
  const parseAmount = (c: Cell) => parseAmountCell(c, amountLocale, ctx.currency);
  // Hay bancos que escriben los débitos en negativo dentro de su propia columna: si ninguno es positivo, el signo
  // solo repite que es salida. Si hay de los dos, el negativo suelto es una devolución.
  const outAsMagnitude = amount.mode === 'split' && columnCells(raw, amount.outColumn).every((c) => {
    const r = parseAmount(c);
    return !r.ok || r.value <= 0;
  });
  const inValues = new Set(amount.mode === 'with_type' ? amount.inValues.map((v) => normalizeSearch(v)) : []);
  // Varias cuentas con el mismo nombre (una archivada): gana la activa.
  const accounts = new Map([...ctx.accounts].sort((a, b) => Number(b.archivedAt !== null) - Number(a.archivedAt !== null)).map((a) => [normalizeSearch(a.name), a]));
  for (const [name, id] of Object.entries(mapping.accountMap ?? {})) {
    const account = ctx.accounts.find((a) => a.id === id);
    if (account !== undefined) accounts.set(normalizeSearch(name), account);
  }

  const newOptions = new Map<string, ReadRows['newOptions'][number]>();
  const unknownAccounts = new Map<string, ReadRows['unknownAccounts'][number]>();
  const statedTotals: StatedTotal[] = [];
  const headerText = raw.headers.map(normHeader).filter((x) => x !== '').join('|');
  const rows: ImportPreviewRow[] = [];
  // Lo que suman las filas leídas: en total y desde el último subtotal.
  const sums = { all: { in: 0, out: 0 }, block: { in: 0, out: 0 } };
  /** Transferencias a la espera de su otro lado. */
  const sides = new Map<string, number>();
  let above: IsoDate | null = null;

  const accountAt = (row: readonly Cell[], column: number | undefined, issues: Set<ImportIssue>): Id | null => {
    const name = textAt(row, column);
    if (name === '') return null;
    const found = accounts.get(normalizeSearch(name));
    if (found === undefined) {
      issues.add('unknown_account');
      const entry = unknownAccounts.get(normalizeSearch(name));
      if (entry === undefined) unknownAccounts.set(normalizeSearch(name), { name, rowCount: 1 });
      else entry.rowCount += 1;
      return null;
    }
    if (found.archivedAt !== null) issues.add('account_archived');
    return found.id;
  };

  /** Monto con signo, o por qué no se puede leer. `unsigned`: el archivo no dice si entra o sale. */
  const amountOf = (row: readonly Cell[]): { signed: Minor; unsigned?: true } | ImportIssue => {
    if (amount.mode === 'split') {
      const a = parseAmount(at(row, amount.inColumn));
      const b = parseAmount(at(row, amount.outColumn));
      const aEmpty = !a.ok && a.error === 'empty';
      const bEmpty = !b.ok && b.error === 'empty';
      if (aEmpty && bEmpty) return 'amount_empty';
      if (!a.ok && !aEmpty) return a.error;
      if (!b.ok && !bEmpty) return b.error;
      const inV = a.ok ? a.value : 0;
      const outV = b.ok ? (outAsMagnitude ? Math.abs(b.value) : b.value) : 0;
      return inV !== 0 && outV !== 0 ? 'both_amounts' : { signed: Money.sub(inV, outV) };
    }
    const r = parseAmount(at(row, amount.column));
    if (!r.ok) return r.error === 'empty' ? 'amount_empty' : r.error;
    if (amount.mode === 'with_type') {
      const abs = Math.abs(r.value);
      return { signed: inValues.has(normalizeSearch(textAt(row, amount.typeColumn))) ? abs : -abs };
    }
    if (amount.positive === 'out') return { signed: -r.value };
    return amount.positive === 'each' && r.value > 0 ? { signed: r.value, unsigned: true } : { signed: r.value };
  };

  /** Un total del archivo: se compara con lo que tiene encima, y nunca es un movimiento. */
  const checkTotal = (row: readonly Cell[], index: number) => {
    const stated = amount.mode === 'split' ? [parseAmount(at(row, amount.inColumn)), parseAmount(at(row, amount.outColumn))] : [parseAmount(at(row, amount.column))];
    const values = stated.map((r) => (r.ok ? Math.abs(r.value) : null));
    if (values.every((v) => v === null)) return;
    const sumOf = (s: { in: number; out: number }) => (amount.mode === 'split' ? [s.in, s.out] : [s.in > 0 && s.out > 0 ? Math.abs(s.in - s.out) : s.in + s.out]);
    const fits = (s: number[]) => s.every((v, i) => values[i] === null || values[i] === v);
    const total = sumOf(sums.all);
    const good = fits(sumOf(sums.block)) || fits(total);
    const wrong = total.findIndex((v, i) => values[i] !== null && values[i] !== v);
    statedTotals.push({ index, statedMinor: values[Math.max(0, wrong)] ?? 0, sumMinor: good ? (values[Math.max(0, wrong)] ?? 0) : total[Math.max(0, wrong)]! });
    sums.block = { in: 0, out: 0 };
  };

  const readRow = (row: readonly Cell[], index: number): ImportPreviewRow => {
    const base = emptyRow(index, row.map(cellToText));
    const written = row.filter((c) => !isBlank(c));
    if (written.length === 0) return base;

    const issues = new Set<ImportIssue>();
    const dateCell = at(row, mapping.date.column);
    let date = parseDateCell(dateCell, dateFormat, { today: ctx.today });
    const money = amountOf(row);
    const noDate = date === null;
    const firstText = written.find((c): c is string => typeof c === 'string' && /\p{L}/u.test(c)) ?? '';
    const description = 'fixed' in mapping.description ? mapping.description.fixed.trim() : textAt(row, mapping.description.column);
    if (noDate) {
      // «Total», un título en medio, la cabecera repetida en cada página: hablan de la tabla, no son un movimiento.
      if (isSummaryLabel(firstText) && !OPENING_RE.test(normalizeSearch(firstText))) {
        checkTotal(row, index);
        return ignored(base, 'total_row');
      }
      if ((written.length === 1 && money === 'amount_empty') || row.map((c) => normHeader(cellToText(c))).filter((x) => x !== '').join('|') === headerText) return ignored(base, 'title_row');
    } else if (/^(?:sub ?)?total(?:es)?(?: (?:general|del? \w+))?:?$/.test(normalizeSearch(description))) {
      checkTotal(row, index);
      return ignored(base, 'total_row');
    }
    if (mapping.status !== undefined && /^(?:anulad|cancelad|void)/.test(normalizeSearch(textAt(row, mapping.status.column)))) return ignored(base, 'voided_row');

    if (date === null && isBlank(dateCell) && above !== null && typeof money === 'object') {
      // Una celda combinada, o una fecha que solo se escribe la primera vez.
      date = above;
      issues.add('date_from_above');
    } else if (date === null) issues.add('unparseable_date');
    else above = date;
    if (typeof money !== 'object') issues.add(money);

    const accountId = accountAt(row, mapping.account?.column, issues) ?? ctx.accountId;
    const values: FieldValues = {};
    for (const { field, column, find } of fields) {
      const cell = at(row, column);
      if (isBlank(cell)) continue;
      if (!field.active) {
        issues.add('field_inactive');
        continue;
      }
      const value = readValue(cell, field, find, base.pendingOptions, issues);
      if (value !== null && !(value.type === 'text' && value.value === '')) values[field.id] = value;
    }

    let signed: Minor | null = typeof money === 'object' ? money.signed : null;
    if (signed !== null && typeof money === 'object' && money.unsigned === true) {
      const direction = directionOf(description, values, ctx);
      if (direction !== 'in') signed = -signed;
      if (direction === null) issues.add('unclear_kind');
    }

    const other = accountAt(row, mapping.counterpart?.column, issues);
    const transfer = other === null || other === accountId || signed === null || signed === 0
      ? null
      : signed < 0 ? { fromAccountId: accountId, toAccountId: other } : { fromAccountId: other, toAccountId: accountId };
    if (transfer !== null && date !== null) {
      // Una transferencia viene en dos filas, una por cuenta, y es un solo movimiento.
      const key = `${transfer.fromAccountId}|${transfer.toAccountId}|${Math.abs(signed!)}|${date}|${normalizeSearch(description)}`;
      const mine = signed! < 0 ? 'out' : 'in';
      const waiting = sides.get(`${mine === 'out' ? 'in' : 'out'}|${key}`) ?? 0;
      if (waiting > 0) {
        sides.set(`${mine === 'out' ? 'in' : 'out'}|${key}`, waiting - 1);
        return ignored(base, 'other_side');
      }
      sides.set(`${mine}|${key}`, (sides.get(`${mine}|${key}`) ?? 0) + 1);
    }
    const notes = mapping.notes === undefined ? '' : cellToText(at(row, mapping.notes.column)).trim();
    if (description === '') issues.add('description_required');
    if (signed !== null) {
      const side = signed < 0 ? 'out' : 'in';
      for (const s of [sums.all, sums.block]) s[side] = Math.min(Number.MAX_SAFE_INTEGER, s[side] + Math.abs(signed));
    }
    return finishRow({
      ...base,
      transfer,
      draft: date === null || signed === null ? null : { accountId, kind: signed < 0 ? 'expense' : 'income', amountMinor: Math.abs(signed), date, description, ...(notes === '' ? {} : { notes }), values },
    }, issues, ctx);
  };

  const readValue = (cell: Cell, field: Field, find: ReturnType<typeof optionFinder>, pending: ImportPreviewRow['pendingOptions'], issues: Set<ImportIssue>): FieldValue | null => {
    const orIssue = <T>(value: T | null, make: (v: T) => FieldValue): FieldValue | null => {
      if (value === null) issues.add('invalid_value');
      return value === null ? null : make(value);
    };
    switch (field.type) {
      case 'text':
        return { type: 'text', value: cellToText(cell).trim() };
      case 'number':
        return orIssue(parseNumberValue(cell, separators), (value) => ({ type: 'number', value }));
      case 'date':
        return orIssue(parseDateCell(cell, 'auto', { today: ctx.today }), (value) => ({ type: 'date', value }));
      case 'bool': {
        const word = typeof cell === 'boolean' ? (cell ? 'true' : 'false') : normalizeSearch(cellToText(cell));
        return orIssue(TRUE_WORDS.has(word) ? true : FALSE_WORDS.has(word) ? false : null, (value) => ({ type: 'bool', value }));
      }
      case 'list': {
        const label = cellToText(cell).replace(/\s+/g, ' ').trim();
        const option = find(label);
        if (option !== undefined) {
          if (option.active) return { type: 'list', optionId: option.id };
          issues.add('option_inactive');
        } else if (!mapping.createMissingOptions) issues.add('unknown_option');
        else if (charLength(label) > MAX_LABEL_LENGTH) issues.add('invalid_value'); // no cabe como opción: entra sin ese dato
        else {
          pending.push({ fieldId: field.id, label });
          const key = `${field.id}|${normalizeSearch(label)}`;
          const entry = newOptions.get(key);
          if (entry === undefined) newOptions.set(key, { fieldId: field.id, label, rowCount: 1 });
          else entry.rowCount += 1;
        }
        return null;
      }
    }
  };

  for (const [index, row] of raw.rows.entries()) {
    rows.push(readRow(row, index));
    await pace('read', index + 1, raw.rows.length);
  }
  return { rows, newOptions: [...newOptions.values()], unknownAccounts: [...unknownAccounts.values()], statedTotals, resolved: { dateFormat, amountLocale } };
}

// ── Casar las columnas ───────────────────────────────────────────────────────────────

/** Qué es cada columna, sin preguntar. Lo que falte (la fecha, el monto o el concepto) hay que pedirlo. */
export function suggestMapping(raw: RawTable, fields: readonly Field[]): Partial<ColumnMapping> {
  const guesses = detectColumns(raw, fields);
  const first = (k: ColumnKind) => guesses.find((g) => g.kind === k)?.column;
  const out: Partial<ColumnMapping> = { fields: {}, createMissingOptions: true };
  const put = (key: 'description' | 'notes' | 'account' | 'counterpart' | 'status') => {
    const column = first(key);
    if (column !== undefined) out[key] = { column };
  };
  const date = first('date');
  if (date !== undefined) out.date = { column: date, format: detectDateFormat(columnCells(raw, date)) };

  const inColumn = first('amount_in');
  const outColumn = first('amount_out');
  const amount = first('amount');
  const type = first('type');
  const typeCells = type === undefined ? [] : columnCells(raw, type).map((c) => cellToText(c).trim());
  const typed = typeCells.filter((c) => [IN_TYPE_VALUES, OUT_TYPE_VALUES, TRANSFER_TYPE_VALUES].some((set) => set.has(normalizeSearch(c)))).length;
  let amountCells: Cell[] = [];
  if (inColumn !== undefined && outColumn !== undefined) {
    out.amount = { mode: 'split', inColumn, outColumn };
    amountCells = [...columnCells(raw, inColumn), ...columnCells(raw, outColumn)];
  } else {
    const column = amount ?? inColumn ?? outColumn;
    if (column !== undefined) {
      amountCells = columnCells(raw, column);
      if (type !== undefined && typed * 2 > typeCells.length) {
        const seen = new Map(typeCells.filter((c) => IN_TYPE_VALUES.has(normalizeSearch(c))).map((c) => [normalizeSearch(c), c]));
        out.amount = { mode: 'with_type', column, typeColumn: type, inValues: [...seen.values()] };
      } else {
        const locale = detectNumberLocale(amountCells);
        const signs = amountCells.some((c) => {
          const r = parseAmountCell(c, locale, PROBE_CURRENCY);
          return r.ok && r.value < 0;
        });
        // Una columna «Gasto» sola son gastos. Un «Monto» sin ningún signo no lo dice: se mira cada fila.
        const positive = amount === undefined ? (inColumn !== undefined ? 'in' : 'out') : signs ? undefined : 'each';
        out.amount = { mode: 'signed', column, ...(positive === undefined ? {} : { positive }) };
      }
    }
  }
  out.amountLocale = detectNumberLocale(amountCells);
  put('description');
  put('notes');
  put('account');
  put('counterpart');
  put('status');
  const mapped: Record<Id, { column: number }> = {};
  for (const g of guesses) if (g.kind === 'field' && g.fieldId !== undefined) mapped[g.fieldId] ??= { column: g.column };
  out.fields = mapped;
  // Sin una columna de concepto, sirve la de la persona o la categoría: «Ana», «Luz».
  if (out.description === undefined) {
    const instead = guesses.find((g) => g.kind === 'field' && columnCells(raw, g.column).some((c) => typeof c === 'string' && /\p{L}/u.test(c)));
    if (instead !== undefined) out.description = { column: instead.column };
  }
  return out;
}

/** Con lo que hay ya se puede leer. */
export const isComplete = (m: Partial<ColumnMapping>): m is ColumnMapping => m.date !== undefined && m.amount !== undefined && m.description !== undefined;

/**
 * ¿Parece un estado de cuenta del banco? Trae un saldo que avanza con cada fila y ninguna categoría: eso se concilia, no
 * se apunta otra vez. Solo para ofrecerlo.
 */
export function looksLikeStatement(raw: RawTable, mapping: Partial<ColumnMapping>, fields: readonly Field[], currency: Currency): boolean {
  const balance = detectColumns(raw, fields).find((g) => g.kind === 'balance')?.column;
  if (balance === undefined || mapping.amount === undefined || mapping.counterpart !== undefined) return false;
  if (Object.keys(mapping.fields ?? {}).some((id) => fields.find((f) => f.id === id)?.role === 'category')) return false;
  const { amount } = mapping;
  const locale = mapping.amountLocale ?? 'es-DO';
  const read = (row: readonly Cell[], column: number) => {
    const r = parseAmountCell(row[column], locale, currency);
    return r.ok ? r.value : null;
  };
  let steps = 0;
  let good = 0;
  const rows = raw.rows.filter((r) => read(r, balance) !== null).slice(0, 200);
  for (let i = 1; i < rows.length; i++) {
    const step = Math.abs(read(rows[i]!, balance)! - read(rows[i - 1]!, balance)!);
    // El saldo avanza con el monto de la fila o, si va de lo nuevo a lo viejo, con el de la anterior.
    const sizes = [rows[i]!, rows[i - 1]!].map((r) => (amount.mode === 'split' ? Math.abs((read(r, amount.inColumn) ?? 0) - (read(r, amount.outColumn) ?? 0)) : Math.abs(read(r, amount.column) ?? 0)));
    steps += 1;
    if (sizes.includes(step)) good += 1;
  }
  return steps >= 2 && good * 10 >= steps * 8;
}

/** Dos filas dicen lo mismo: corregir una corrige la otra. */
export const conceptOf = (description: string): string => conceptKey(description) || normalizeSearch(description);

/** Un archivo del banco que no viene en columnas (OFX, QIF, MT940…), como tabla. */
export function statementTable(lines: readonly ParsedLine[], minorDigits: number): RawTable {
  return {
    headers: ['Fecha', 'Descripción', 'Monto', 'Referencia'],
    rows: lines.map((l) => [l.date, l.description, Money.toDecimalString(l.amountMinor, minorDigits), l.reference]),
  };
}
