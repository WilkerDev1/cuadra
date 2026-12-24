// Una tabla (CSV, Excel o columnas pegadas) → filas de movimiento. Puro: lo que hay en el libro llega en el contexto. Aquí
// solo se lee; qué está repetido y qué se propone lo pone services/importCsv.
import { autofill, conceptKey, type FillContext } from '../autofill';
import { diffDays } from '../dates';
import { DomainError } from '../errors';
import { Money } from '../money';
import type { Pace } from '../pace';
import { charLength, MAX_DESCRIPTION_LENGTH, MAX_LABEL_LENGTH, MAX_NOTES_LENGTH } from '../services/validation';
import type { TxDraft } from '../services/transactions';
import { isClosingLabel, isSummaryLabel, signFromWords } from '../statements/words';
import {
  amountMark,
  cellToText,
  columnCells,
  currencyIn,
  detectColumns,
  detectDateFormat,
  detectNumberLocale,
  headerKind,
  IN_TYPE_VALUES,
  isBlank,
  isCurrency,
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
import type { AccountType, Currency, Direction, Field, FieldValue, FieldValues, Id, IsoDate, Minor } from '../types';
import { directionOf, sidedColumn, type Basis, type Sided, type Written } from './direction';
import type { ColumnMapping, ImportIssue, ImportOpening, ImportPreviewRow, StatedTotal } from './types';

/** Lo que hace falta saber del libro para leer un archivo. */
export interface ReadingContext {
  accountId: Id;
  currency: Currency;
  today: IsoDate;
  accounts: ReadonlyArray<{ id: Id; name: string; type: AccountType; archivedAt: string | null }>;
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
  /** Las filas que dicen ser una parte de una compra dividida, y cuál («1 de 2», como las exporta Cuadra). */
  parts: ReadonlyMap<number, string>;
  /** Las filas de saldo inicial: por su concepto o por su columna Tipo. */
  openings: ReadonlySet<number>;
}

export const OPENING_RE =
  /^(saldo|balance)( (inicial|anterior|de apertura|apertura|al inicio|previo|arrastrado|traspasado|initial|opening|forward))|^(opening balance|apertura de cuenta|saldo$)/;
/** Sin fecha, lo arrastrado o un «Saldo» a secas es el saldo de una página: no es un movimiento. */
const CARRIED_RE = /^(?:saldo|balance) (?:anterior|previo|arrastrado|traspasado|forward)|^saldo:?$/;
/** Totales sin la palabra delante, o con otra. */
const SUM_RE = /^(?:gran total|monto total|suma(?:toria)?)(?![a-z])/;
/** Con fecha, un total solo lo es si su cifra cuadra: «Total» también es una gasolinera. */
const DATED_TOTAL_RE = /^(?:(?:sub ?|gran |monto )?total(?:es)?|suma(?:toria)?(?: total)?)(?: (?:general|del? .+))?:?$/;
/** Lo que la columna «Estado» dice que no movió dinero, y lo que todavía no. */
const VOIDED_RE = /^(?:anulad|cancel|void|denied|declined|rejected|failed|rechazad|fallid|denegad)/;
const PENDING_RE = /^(?:pending|pendiente)/;
const AVAILABLE_RE = /^(?:(?:saldo|balance) )?disponible(?: al .+)?:?$|^available balance/;
/** Saldo final, al cierre o disponible: nunca es un movimiento. */
export const isBalanceLabel = (text: string): boolean => isClosingLabel(text) || AVAILABLE_RE.test(normalizeSearch(text));

/** El saldo inicial que dice una fila, tal como está su borrador. */
export const openingOf = ({ accountId, amountMinor, kind, date }: TxDraft, description: string): ImportOpening => ({
  accountId, amountMinor, direction: kind === 'income' ? 'in' : 'out', date, description,
});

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
function guessSide(description: string, values: FieldValues, ctx: ReadingContext): Sided | null {
  for (const f of ctx.fields) {
    const v = f.role === 'category' ? values[f.id] : undefined;
    const applies = v?.type === 'list' ? f.options.find((o) => o.id === v.optionId)?.appliesTo : undefined;
    if (applies === 'in' || applies === 'out') return { side: applies, sure: true };
  }
  const { kind } = autofill({ kind: null, accountId: null, amountMinor: null, date: null, description, values }, ctx.fill);
  const sign = /^(?:ventas?|vendi|vendimos|cobros?|cobre|ingresos?)(?![a-z])/.test(normalizeSearch(description)) ? 1 : signFromWords(description);
  const words: Direction | null = sign === 0 ? null : sign > 0 ? 'in' : 'out';
  if (kind === null) return words === null ? null : { side: words, sure: true };
  const past: Direction = kind.value === 'income' ? 'in' : 'out';
  // Lo que solo coincide sin las cifras, o solo se parece, lo tienen que confirmar las palabras (regla 13).
  return { side: past, sure: kind.confidence !== 'low' || words === past };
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

type Kind = 'total' | 'dated_total' | 'carried' | 'title' | 'voided' | 'pending' | 'opening' | 'movement';
/** Lo que separa el pie de nuestro Excel: lo que entra y sale, lo que cambia de cuenta, los saldos iniciales y lo programado. */
type Bucket = 'flow' | 'transfer' | 'opening' | 'scheduled';
const OWN_TOTALS: Readonly<Record<string, Bucket>> = { 'total transferencias': 'transfer', 'total saldos iniciales': 'opening', 'total programado': 'scheduled' };
/** Una fila a la primera pasada: qué es y lo que dice. */
interface Scanned {
  kind: Kind;
  /** El texto con el que se presenta: «total», «venta de hielo»… */
  label: string;
  dateCell: Cell;
  date: IsoDate | null;
  /** `column`: cuál de las columnas de monto lo trae. */
  money: { column: number; written: Written } | ImportIssue;
  description: string;
}
/** Lo que suman las filas: por columna, como está escrito, y por lado. */
interface Sums {
  columns: number[];
  in: number;
  out: number;
}
const clamp = (n: number): number => Math.max(-Number.MAX_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, n));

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
  const amountLocale = mapping.amountLocale === 'auto' || mapping.amountLocale === ''
    ? detectNumberLocale(amountColumns.flatMap((c) => columnCells(raw, c)), ctx.currency.minorDigits)
    : mapping.amountLocale;
  const separators = separatorsOf(amountLocale);
  const parseAmount = (c: Cell) => parseAmountCell(c, amountLocale, ctx.currency);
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
  const typeColumn = amount.mode === 'with_type' ? amount.typeColumn : raw.headers.findIndex((h) => headerKind(normHeader(h)) === 'type');
  const partColumn = raw.headers.findIndex((h) => normHeader(h) === 'parte');
  const balanceColumn = raw.headers.findIndex((h, i) => !amountColumns.includes(i) && headerKind(normHeader(h)) === 'balance');
  const parts = new Map<number, string>();
  const rows: ImportPreviewRow[] = [];
  // Lo que suman las filas leídas: en total, desde el último subtotal y sin saldos iniciales ni otras monedas.
  const zero = (): Sums => ({ columns: amountColumns.map(() => 0), in: 0, out: 0 });
  const all = zero();
  let block = zero();
  const moved = zero();
  const buckets: Record<Bucket, Sums> = { flow: zero(), transfer: zero(), opening: zero(), scheduled: zero() };
  /** Transferencias a la espera de su otro lado, por cuentas y monto. */
  const waiting = new Map<string, Array<{ side: Direction; date: IsoDate }>>();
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

  const moneyOf = (row: readonly Cell[]): Scanned['money'] => {
    const read = amountColumns.map((c) => parseAmount(at(row, c)));
    const bad = read.find((r) => !r.ok && r.error !== 'empty');
    if (bad !== undefined && !bad.ok) return bad.error === 'empty' ? 'amount_empty' : bad.error;
    if (read.every((r) => !r.ok)) return 'amount_empty';
    const nonZero = read.flatMap((r, i) => (r.ok && r.value !== 0 ? [i] : []));
    if (nonZero.length > 1) return 'both_amounts';
    const column = nonZero[0] ?? read.findIndex((r) => r.ok);
    const r = read[column]!;
    return { column, written: { value: r.ok ? r.value : 0, mark: amountMark(at(row, amountColumns[column])) } };
  };

  /** null: en blanco. */
  const scan = (row: readonly Cell[]): Scanned | null => {
    const written = row.filter((c) => !isBlank(c));
    if (written.length === 0) return null;
    const dateCell = at(row, mapping.date.column);
    const date = parseDateCell(dateCell, dateFormat, { today: ctx.today });
    const money = moneyOf(row);
    const firstText = written.find((c): c is string => typeof c === 'string' && /\p{L}/u.test(c)) ?? '';
    const description = 'fixed' in mapping.description ? mapping.description.fixed.trim() : textAt(row, mapping.description.column);
    const label = normalizeSearch(date === null ? firstText : description || firstText);
    const is = (kind: Kind): Scanned => ({ kind, label, dateCell, date, money, description });
    if (isBalanceLabel(label)) return is('total');
    if (date === null) {
      // «Total», un título en medio, la cabecera repetida en cada página: hablan de la tabla, no son un movimiento.
      if (((isSummaryLabel(label) || SUM_RE.test(label)) && !OPENING_RE.test(label)) || CARRIED_RE.test(label)) return is('total');
      if ((written.length === 1 && money === 'amount_empty') || row.map((c) => normHeader(cellToText(c))).filter((x) => x !== '').join('|') === headerText) return is('title');
    }
    const status = normalizeSearch(textAt(row, mapping.status?.column));
    if (VOIDED_RE.test(status)) return is('voided');
    if (PENDING_RE.test(status)) return is('pending');
    if (date !== null && DATED_TOTAL_RE.test(label)) return is('dated_total');
    if (!OPENING_RE.test(normalizeSearch(description)) && normalizeSearch(textAt(row, typeColumn)) !== 'saldo inicial') return is('movement');
    // Un saldo cuya cifra solo está en la columna del saldo dice lo que había: no es un movimiento ni un saldo en cero.
    const nothing = money === 'amount_empty' || (typeof money === 'object' && money.written.value === 0);
    return is(nothing && !isBlank(at(row, balanceColumn)) ? 'carried' : 'opening');
  };
  const scanned = raw.rows.map(scan);

  // Cómo escribe cada columna sus signos, mirando solo los movimientos.
  const usual = amountColumns.map((_, i) => scanned.flatMap((s) => (s?.kind === 'movement' && typeof s.money === 'object' && s.money.column === i ? [s.money.written] : [])));
  const sides: Direction[] = amount.mode === 'split' ? ['in', 'out'] : amount.mode === 'signed' && (amount.positive === 'in' || amount.positive === 'out') ? [amount.positive] : [];
  const columns = sides.map((side, i) => sidedColumn(side, usual[i]!));
  // En una tarjeta hay bancos que escriben las compras en positivo: si son mayoría, la columna es de cargos.
  if (amount.mode === 'signed' && amount.positive === undefined && mapping.account === undefined && ctx.accounts.find((a) => a.id === ctx.accountId)?.type === 'card') {
    const charges = sidedColumn('out', usual[0]!);
    if (charges.sign >= 0) columns[0] = charges;
  }
  const signed = usual[0]!.some((w) => w.value < 0);
  const typeOf = (row: readonly Cell[]): Extract<Basis, { by: 'type' }>['type'] => {
    if (amount.mode !== 'with_type') return null;
    const value = normalizeSearch(textAt(row, amount.typeColumn));
    if (inValues.has(value)) return 'in';
    if (OUT_TYPE_VALUES.has(value)) return 'out';
    return TRANSFER_TYPE_VALUES.has(value) && textAt(row, mapping.counterpart?.column) !== '' ? 'transfer' : null;
  };
  const basisOf = (row: readonly Cell[], column: number): Basis => {
    if (amount.mode === 'one_side') return { by: 'said', side: amount.side };
    const sided = columns[column];
    if (sided !== undefined) return { by: 'column', column: sided };
    if (amount.mode === 'with_type') return { by: 'type', type: typeOf(row), signed };
    return amount.mode === 'signed' && amount.positive === 'each' ? { by: 'row' } : { by: 'sign' };
  };

  // La moneda de las columnas «Moneda» (una de origen y otra de destino), la que acompaña al monto o la de su cabecera.
  const currencyColumns = raw.headers.flatMap((h, i) => (!amountColumns.includes(i) && headerKind(normHeader(h)) === 'currency' ? [i] : []));
  const headerCurrency = amountColumns.map((c) => currencyIn(raw.headers[c] ?? ''));
  const isForeign = (row: readonly Cell[]): boolean => {
    // Un número ahí («Moneda Nacional», un código) no nombra una moneda.
    const said = currencyColumns.map((c) => textAt(row, c)).filter((x) => x !== '' && !/\d/.test(x));
    if (said.length > 0) return said.some((x) => !isCurrency(x, ctx.currency));
    return amountColumns.some((c, i) => {
      const named = isBlank(at(row, c)) ? null : (currencyIn(cellToText(at(row, c))) ?? headerCurrency[i]);
      return named != null && named !== ctx.currency.code;
    });
  };

  /** Un total del archivo frente a lo que tiene encima. null: no trae cifra. */
  const compare = (row: readonly Cell[], index: number, label: string): (StatedTotal & { good: boolean }) | null => {
    const stated = amountColumns.map((c) => {
      const r = parseAmount(at(row, c));
      return r.ok ? Math.abs(r.value) : null;
    });
    const given = stated.filter((v) => v !== null);
    if (given.length === 0) return null;
    const net = (s: Sums) => Math.abs(s.in - s.out);
    // Lo que suma cada columna, o el neto si solo trae una cifra.
    const fits = (s: Sums) => stated.every((v, i) => v === null || v === Math.abs(s.columns[i]!)) || (given.length === 1 && given[0] === net(s));
    // Nuestro pie suma cada cosa en su renglón; el de otro archivo, lo que tenga encima.
    const own = OWN_TOTALS[label];
    const good = fits(buckets[own ?? 'flow']) || fits(block) || fits(all) || fits(moved);
    const base = own === undefined ? all : buckets[own];
    const sumOf = (i: number) => (amountColumns.length === 1 ? net(base) : Math.abs(base.columns[i]!));
    const worst = Math.max(0, stated.findIndex((v, i) => v !== null && v !== sumOf(i)));
    const statedMinor = stated[worst] ?? 0;
    return { index, statedMinor, sumMinor: good ? statedMinor : sumOf(worst), good };
  };

  const readRow = (row: readonly Cell[], index: number): ImportPreviewRow => {
    const base = emptyRow(index, row.map(cellToText));
    const s = scanned[index];
    if (s == null) return base;
    const { money, description } = s;
    // La fecha de arriba es la de la última fila que trae una, también si no entra.
    if (s.date !== null) above = s.date;
    if (s.kind === 'total' || s.kind === 'dated_total') {
      const total = compare(row, index, s.label);
      // Con fecha y sin cuadrar, es un movimiento que se llama así.
      if (s.kind === 'total' || total === null || total.good) {
        if (total !== null) {
          statedTotals.push({ index, statedMinor: total.statedMinor, sumMinor: total.sumMinor });
          block = zero();
        }
        return ignored(base, 'total_row');
      }
    }
    if (s.kind === 'carried') return ignored(base, 'total_row');
    if (s.kind === 'title') return ignored(base, 'title_row');
    if (s.kind === 'voided') return ignored(base, 'voided_row');
    if (s.kind === 'pending') return ignored(base, 'pending');

    const issues = new Set<ImportIssue>();
    let { date } = s;
    if (date === null && isBlank(s.dateCell) && above !== null && typeof money === 'object') {
      // Una celda combinada, o una fecha que solo se escribe la primera vez.
      date = above;
      issues.add('date_from_above');
    } else if (date === null) issues.add('unparseable_date');
    if (isForeign(row)) issues.add('foreign_currency');
    else if (typeof money !== 'object') issues.add(money);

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

    let side: Direction | null = null;
    let amountMinor: Minor = 0;
    if (typeof money === 'object') {
      const basis = basisOf(row, money.column);
      let found = directionOf(money.written, basis, s.kind === 'opening', () => guessSide(description, values, ctx));
      // Un «Total» con fecha no contó para saber cómo escribe su columna: si la contradice, se pregunta.
      if (s.kind === 'dated_total' && basis.by === 'column' && money.written.mark === null && found.side !== basis.column.side) found = { side: basis.column.side, sure: false };
      side = found.side;
      amountMinor = Math.abs(money.written.value);
      if (!found.sure) issues.add('unclear_kind');
      // Se suma lo escrito, también el otro lado de una transferencia, que no entra.
      const bucket: Bucket = /^programad/.test(normalizeSearch(textAt(row, mapping.status?.column))) ? 'scheduled'
        : s.kind === 'opening' ? 'opening'
        : textAt(row, mapping.counterpart?.column) !== '' || TRANSFER_TYPE_VALUES.has(normalizeSearch(textAt(row, typeColumn))) ? 'transfer' : 'flow';
      for (const sum of issues.has('foreign_currency') ? [all, block] : [all, block, buckets[bucket], ...(s.kind === 'opening' ? [] : [moved])]) {
        sum[side] = clamp(sum[side] + amountMinor);
        sum.columns[money.column] = clamp(sum.columns[money.column]! + money.written.value);
      }
    }

    const other = accountAt(row, mapping.counterpart?.column, issues);
    const transfer = other === null || other === accountId || side === null || amountMinor === 0
      ? null
      : side === 'out' ? { fromAccountId: accountId, toAccountId: other } : { fromAccountId: other, toAccountId: accountId };
    // Una transferencia viene en dos filas, una por cuenta, y es un solo movimiento, escriba lo que escriba cada banco.
    const key = transfer === null ? '' : `${transfer.fromAccountId}|${transfer.toAccountId}|${amountMinor}`;
    const others = transfer === null || date === null ? [] : (waiting.get(key) ?? []).filter((w) => w.side !== side);
    const twin = others.find((w) => w.date === date);
    if (twin !== undefined) {
      waiting.get(key)!.splice(waiting.get(key)!.indexOf(twin), 1);
      return ignored(base, 'other_side');
    }
    if (others.some((w) => Math.abs(diffDays(w.date, date!)) <= 3)) issues.add('possible_duplicate');

    const notes = mapping.notes === undefined ? '' : cellToText(at(row, mapping.notes.column)).trim();
    if (description === '') issues.add('description_required');
    const done = finishRow({
      ...base,
      transfer,
      draft: date === null || side === null ? null : { accountId, kind: side === 'out' ? 'expense' : 'income', amountMinor, date, description, ...(notes === '' ? {} : { notes }), values },
    }, issues, ctx);
    if (done.transfer !== null && done.draft !== null) waiting.set(key, [...(waiting.get(key) ?? []), { side: side!, date: done.draft.date }]);
    return done;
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

  const openings = new Set(scanned.flatMap((s, i) => (s?.kind === 'opening' ? [i] : [])));
  for (const [index, row] of raw.rows.entries()) {
    rows.push(readRow(row, index));
    const part = textAt(row, partColumn);
    if (partColumn >= 0 && /^\d+ de \d+$/.test(part)) parts.set(index, part);
    await pace('read', index + 1, raw.rows.length);
  }
  return { rows, newOptions: [...newOptions.values()], unknownAccounts: [...unknownAccounts.values()], statedTotals, resolved: { dateFormat, amountLocale }, parts, openings };
}

// ── Casar las columnas ───────────────────────────────────────────────────────────────

const TYPE_SETS = [IN_TYPE_VALUES, OUT_TYPE_VALUES, TRANSFER_TYPE_VALUES] as const;
const typeCellsOf = (raw: RawTable, column: number): string[] => columnCells(raw, column).map((c) => cellToText(c).trim());

/** Qué valores de una columna de tipo son entradas: puede no haber ninguna. null: no se reconoce nada, hay que preguntarlo. */
export function entryTypes(raw: RawTable, column: number): string[] | null {
  const cells = typeCellsOf(raw, column);
  if (!cells.some((c) => TYPE_SETS.some((set) => set.has(normalizeSearch(c))))) return null;
  return [...new Map(cells.filter((c) => IN_TYPE_VALUES.has(normalizeSearch(c))).map((c) => [normalizeSearch(c), c])).values()];
}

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
  const typeCells = type === undefined ? [] : typeCellsOf(raw, type);
  const typed = typeCells.filter((c) => TYPE_SETS.some((set) => set.has(normalizeSearch(c)))).length;
  let amountCells: Cell[] = [];
  if (inColumn !== undefined && outColumn !== undefined) {
    out.amount = { mode: 'split', inColumn, outColumn };
    amountCells = [...columnCells(raw, inColumn), ...columnCells(raw, outColumn)];
  } else {
    const column = amount ?? inColumn ?? outColumn;
    if (column !== undefined) {
      amountCells = columnCells(raw, column);
      const locale = detectNumberLocale(amountCells);
      const signs = amountCells.some((c) => {
        const r = parseAmountCell(c, locale, PROBE_CURRENCY);
        return r.ok && r.value < 0;
      });
      // Sin signos, «Tipo» es lo único que dice el lado: basta que se reconozca algo y lo demás se pregunta. Con ellos
      // tiene que reconocerse casi siempre. «Contado» o «Crédito» es cómo se pagó.
      const paid = typeCells.some((c) => normalizeSearch(c) === 'contado');
      if (type !== undefined && !paid && typed > 0 && (!signs || typed * 2 > typeCells.length)) {
        out.amount = { mode: 'with_type', column, typeColumn: type, inValues: entryTypes(raw, type) ?? [] };
      } else {
        // Una columna «Gasto» sola son gastos. Un «Monto» sin ningún signo no lo dice: se mira cada fila.
        const positive = amount === undefined ? (inColumn !== undefined ? 'in' : 'out') : signs ? undefined : 'each';
        out.amount = { mode: 'signed', column, ...(positive === undefined ? {} : { positive }) };
      }
    }
  }
  // Si depende de cuántos decimales tenga la moneda, lo decide quien lee con ella.
  const locale = detectNumberLocale(amountCells);
  out.amountLocale = locale === detectNumberLocale(amountCells, 3) ? locale : 'auto';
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
  const locale = mapping.amountLocale === undefined || mapping.amountLocale === 'auto' ? detectNumberLocale(columnCells(raw, balance), currency.minorDigits) : mapping.amountLocale;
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

/**
 * Un archivo del banco que no viene en columnas (OFX, QIF, MT940…), como tabla. Sus montos ya traen el lado: lo que entra
 * va marcado con «+», que un archivo sin ningún cargo no deja otra señal. La moneda la compara antes quien lo abre.
 */
export function statementTable(lines: readonly ParsedLine[], minorDigits: number): RawTable {
  return {
    headers: ['Fecha', 'Descripción', 'Monto', 'Referencia'],
    rows: lines.map((l) => [l.date, l.description, `${l.amountMinor > 0 ? '+' : ''}${Money.toDecimalString(l.amountMinor, minorDigits)}`, l.reference]),
  };
}
