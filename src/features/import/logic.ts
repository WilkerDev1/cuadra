// Lo que la pantalla de traer calcula sin React: qué es cada columna, lo que se está revisando y las filas por días. Se
// prueba en logic.test.ts.
import { decide, startReview, type Cell, type ColumnMapping, type Cuadra, type DateFormat, type Decision, type Direction, type Doubt, type ExpectedMatch, type Field, type Id, type ImportPreview, type ImportPreviewRow, type IsoDate, type Minor, type RawTable, type Review, type StatementPreview } from '../../core';
import type { Source } from './source';

// ── Qué es cada columna ─────────────────────────────────────────────────────────────

/** A qué va una columna del archivo. `field:<id>` es un campo del espacio. */
export type Target = 'ignore' | 'date' | 'description' | 'notes' | 'amount' | 'in' | 'out' | 'type' | 'account' | 'counterpart' | 'status' | `field:${string}`;

export const BASE_TARGETS: readonly Target[] = ['ignore', 'date', 'description', 'amount', 'in', 'out', 'type', 'account', 'counterpart', 'notes', 'status'];

/** Cada destino está en una sola columna, y un monto solo no convive con Entra y Sale: poner uno suelta al otro. */
export function assignTarget(targets: readonly Target[], column: number, target: Target): Target[] {
  const against: readonly Target[] = target === 'amount' ? ['in', 'out'] : target === 'in' || target === 'out' ? ['amount', 'type'] : [];
  return targets.map((t, i) => (i === column ? target : target !== 'ignore' && (t === target || against.includes(t)) ? 'ignore' : t));
}

export function targetsFromMapping(width: number, mapping: Partial<ColumnMapping>): Target[] {
  const out: Target[] = Array.from({ length: width }, () => 'ignore');
  const put = (column: number | undefined, target: Target) => {
    if (column !== undefined && out[column] === 'ignore') out[column] = target;
  };
  put(mapping.date?.column, 'date');
  const { amount } = mapping;
  if (amount?.mode === 'split') {
    put(amount.inColumn, 'in');
    put(amount.outColumn, 'out');
  } else if (amount !== undefined) {
    put(amount.column, amount.mode === 'signed' && (amount.positive === 'in' || amount.positive === 'out') ? amount.positive : 'amount');
    if (amount.mode === 'with_type') put(amount.typeColumn, 'type');
  }
  // Una columna que es dato y concepto a la vez («Categoría», sin otra con palabras) se queda como dato: `wordsColumn` recuerda lo otro.
  const words = wordsOf(mapping);
  if (!Object.values(mapping.fields ?? {}).some((f) => f.column === words)) put(words, 'description');
  for (const key of ['notes', 'account', 'counterpart', 'status'] as const) put(mapping[key]?.column, key);
  for (const [fieldId, { column }] of Object.entries(mapping.fields ?? {})) put(column, `field:${fieldId}`);
  return out;
}

export interface MapOptions {
  dateFormat: DateFormat;
  /** `auto`, `es-DO` (1,234.56) o `es-ES` (1.234,56). */
  amountLocale: string;
  /** Un monto sin signos: todos entran, todos salen o lo que diga cada fila. null: el archivo trae los signos. */
  positive: Direction | 'each' | null;
  /** Valores de la columna de tipo que son entradas; puede no haber ninguna. null: no se sabe. */
  inValues: readonly string[] | null;
  /** De dónde sale el concepto si ninguna columna lo es. */
  wordsColumn?: number | undefined;
}

const wordsOf = ({ description }: Partial<ColumnMapping>): number | undefined => (description !== undefined && 'column' in description ? description.column : undefined);

export const optionsOf = (mapping: Partial<ColumnMapping>): MapOptions => ({
  dateFormat: 'auto',
  amountLocale: 'auto',
  positive: mapping.amount?.mode === 'one_side' ? mapping.amount.side : mapping.amount?.mode === 'signed' && mapping.amount.positive === 'each' ? 'each' : null,
  inValues: mapping.amount?.mode === 'with_type' ? mapping.amount.inValues : null,
  wordsColumn: wordsOf(mapping),
});

/** Lo que falta para poder leer. */
export type Missing = 'date' | 'amount' | 'description' | 'type_values';
export type MappingResult = { ok: true; mapping: ColumnMapping } | { ok: false; missing: Missing[] };

export function mappingFromTargets(targets: readonly Target[], opts: MapOptions): MappingResult {
  const at = (target: Target): number | undefined => {
    const i = targets.indexOf(target);
    return i < 0 ? undefined : i;
  };
  const [date, amount, inColumn, outColumn, typeColumn] = [at('date'), at('amount'), at('in'), at('out'), at('type')];
  const fields = Object.fromEntries(targets.flatMap((t, column) => (t.startsWith('field:') ? [[t.slice('field:'.length), { column }]] : [])));
  // Sin concepto vale lo que haya con palabras: la persona o la categoría.
  const named = Object.values(fields).map((f) => f.column);
  const description = at('description') ?? named.find((c) => c === opts.wordsColumn) ?? named[0];
  let money: ColumnMapping['amount'] | undefined;
  if (amount !== undefined && typeColumn !== undefined) money = { mode: 'with_type', column: amount, typeColumn, inValues: [...(opts.inValues ?? [])] };
  // «Todos entran» o «Todos salen» dicho sobre el monto es literal; una columna Entra o Sale sigue la mayoría.
  else if (amount !== undefined && (opts.positive === 'in' || opts.positive === 'out')) money = { mode: 'one_side', column: amount, side: opts.positive };
  else if (amount !== undefined) money = { mode: 'signed', column: amount, ...(opts.positive === 'each' ? { positive: 'each' } : {}) };
  else if (inColumn !== undefined && outColumn !== undefined) money = { mode: 'split', inColumn, outColumn };
  else if (inColumn !== undefined || outColumn !== undefined) money = { mode: 'signed', column: (inColumn ?? outColumn)!, positive: inColumn === undefined ? 'out' : 'in' };
  const missing: Missing[] = [
    ...(date === undefined ? (['date'] as const) : []),
    ...(money === undefined ? (['amount'] as const) : []),
    ...(money?.mode === 'with_type' && opts.inValues === null ? (['type_values'] as const) : []),
    ...(description === undefined ? (['description'] as const) : []),
  ];
  if (missing.length > 0 || date === undefined || money === undefined || description === undefined) return { ok: false, missing };
  const mapping: ColumnMapping = { date: { column: date, format: opts.dateFormat }, amount: money, amountLocale: opts.amountLocale, description: { column: description }, fields, createMissingOptions: true };
  for (const key of ['notes', 'account', 'counterpart', 'status'] as const) {
    const column = at(key);
    if (column !== undefined) mapping[key] = { column };
  }
  return { ok: true, mapping };
}

// ── Lo que se está revisando ────────────────────────────────────────────────────────

/** Lo leído y con qué se leyó, para que lo que se enseña sea lo que se guarda, y las decisiones tomadas sobre ello. */
export interface Reading {
  source: Source;
  mapping: ColumnMapping | null;
  accountId: Id;
  base: ImportPreview;
  log: readonly Decision[];
  review: Review;
}

const replay = (base: ImportPreview, log: readonly Decision[], fields: readonly Field[]): Review => log.reduce((r, d) => decide(r, d, fields), startReview(base));

/** Un archivo del banco abierto otra vez para otra cuenta es el mismo: sus filas siguen en su sitio. */
const sameSource = (a: Source, b: Source): boolean => a === b || (a.kind === 'table' && b.kind === 'table' && a.reconciled !== null && a.file === b.file);

/**
 * Lo que sigue valiendo tras releer. Lo puesto a mano se queda; un «está bien» no, si la fila cambió de lado o de
 * parecido, y un «traer» o «no traer», si ya no es la misma pregunta de repetidos.
 */
function carried(was: Reading, base: ImportPreview): readonly Decision[] {
  const before = new Map(was.base.rows.map((r) => [r.index, r]));
  const now = new Map(base.rows.map((r) => [r.index, r]));
  return was.log.map((d) => {
    if (d.do === 'change') return d;
    const rows = d.rows.filter((i) => before.get(i)?.duplicateOf?.transactionId === now.get(i)?.duplicateOf?.transactionId && (d.do === 'include' || before.get(i)?.draft?.kind === now.get(i)?.draft?.kind));
    return rows.length === d.rows.length ? d : { ...d, rows };
  });
}

/** Releer lo mismo (otra cuenta, otras columnas) conserva lo corregido, fila por fila; otra cosa empieza de cero. */
export function readingOf(was: Reading | null, read: Omit<Reading, 'log' | 'review'>, fields: readonly Field[]): Reading {
  const log = was !== null && sameSource(was.source, read.source) ? carried(was, read.base) : [];
  return { ...read, log, review: replay(read.base, log, fields) };
}

export const decided = (r: Reading, ds: readonly Decision[], fields: readonly Field[]): Reading => ({ ...r, log: [...r.log, ...ds], review: ds.reduce((now, d) => decide(now, d, fields), r.review) });

/** Deshace esas decisiones, aunque después se hayan tomado otras. */
export function undone(r: Reading, ds: readonly Decision[], fields: readonly Field[]): Reading {
  const log = r.log.filter((d) => !ds.includes(d));
  return { ...r, log, review: replay(r.base, log, fields) };
}

// ── Celdas ───────────────────────────────────────────────────────────────────────────

/** Una celda para enseñarla. read-excel-file da las fechas a medianoche UTC. */
export const cellText = (c: Cell): string => (c === null || c === undefined ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : String(c).trim());

/** Los primeros valores distintos de una columna. */
export function sampleOf(raw: RawTable, column: number, count: number): string[] {
  const seen = new Set<string>();
  for (const row of raw.rows) {
    const text = cellText(row[column]);
    if (text !== '') seen.add(text);
    if (seen.size >= count) break;
  }
  return [...seen];
}

// ── Las filas, como se verán en el libro ─────────────────────────────────────────────

/** Qué filas se enseñan: todas, las de una duda, las que se quedan fuera o las de una opción nueva. */
export type Showing = 'all' | 'out' | Doubt | { rows: readonly number[]; label: string };

/** Fuera y por qué. Una fila en blanco no cuenta, y lo que no se pudo leer se dice aparte. */
export function outOf({ rows, include }: Review): ImportPreviewRow[] {
  return rows.filter((r) => r.status !== 'empty' && r.status !== 'error' && !include.has(r.index));
}

/** Las que van a entrar con sus impuestos de siempre: los de una categoría que solo se parece aún no entran. */
export function taxedOf({ rows, include }: Review): ImportPreviewRow[] {
  return rows.filter((r) => include.has(r.index) && r.filled?.taxIds != null && r.filled.taxIds.confidence !== 'low');
}

export type RowItem =
  | { type: 'day'; key: string; date: IsoDate | null; in: number; out: number }
  | { type: 'row'; key: string; row: ImportPreviewRow; place: 'first' | 'middle' | 'last' | 'only' };

/** Por días, lo último primero, como en Movimientos. Lo que no tiene fecha va delante. */
export function byDay(rows: readonly ImportPreviewRow[], include: ReadonlySet<number>): RowItem[] {
  const days = new Map<string, ImportPreviewRow[]>();
  for (const r of rows) {
    const date = r.draft?.date ?? '';
    const list = days.get(date);
    if (list === undefined) days.set(date, [r]);
    else list.push(r);
  }
  const order = [...days.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a < b ? 1 : -1));
  return order.flatMap((date): RowItem[] => {
    const list = days.get(date)!;
    const sum = { in: 0, out: 0 };
    // Con una sola fila, el total del día sería la misma cifra dos veces.
    if (list.length > 1) for (const r of list) if (include.has(r.index) && r.draft !== null && r.transfer === null && r.opening === null) sum[r.draft.kind === 'income' ? 'in' : 'out'] += r.draft.amountMinor;
    return [
      { type: 'day', key: `d${date}`, date: date === '' ? null : date, ...sum },
      ...list.map((row, i): RowItem => ({ type: 'row', key: `r${row.index}`, row, place: list.length === 1 ? 'only' : i === 0 ? 'first' : i === list.length - 1 ? 'last' : 'middle' })),
    ];
  });
}


const NUMBER_CELL = /^\s*[-+(]?\s*(?:RD|US)?\$?\s*[-+(]?\d[\d.,\s]*\)?-?\s*$/;
/** Una celda del archivo tal cual, salvo que se hayan escondido los montos: entonces `mask` tapa los suyos. */
export const shownCell = (text: string, mask: string | null): string => (mask !== null && NUMBER_CELL.test(text) ? mask : text);

// ── Pagos de lo que ya se esperaba ──────────────────────────────────────────────────

/** Un movimiento traído y el fijo o la deuda que paga. */
export interface ExpectedPayment {
  transactionId: Id;
  match: ExpectedMatch;
}
/** Lo ya enlazado, con la acción que marcó su fijo como pagado: al deshacer hay que volver a pedirlo, y anular no basta. */
export type Linked = Map<Id, Id | null>;

/**
 * Enlaza lo que falte y lo apunta en `linked` según entra. Uno que no se pueda no frena a los demás: vuelve su error, y
 * otra pasada solo intenta los que quedan.
 */
export async function linkExpected({ schedules, debts }: Pick<Cuadra, 'schedules' | 'debts'>, expected: readonly ExpectedPayment[], linked: Linked): Promise<unknown[]> {
  const failed: unknown[] = [];
  for (const { transactionId, match } of expected) {
    if (linked.has(transactionId)) continue;
    try {
      if (match.as === 'schedule') linked.set(transactionId, (await schedules.link(match.scheduleId, match.dueDate, transactionId)).auditActionId);
      else {
        await debts.addPayment(match.debtId, { transactionId });
        linked.set(transactionId, null);
      }
    } catch (error) {
      failed.push(error);
    }
  }
  return failed;
}

// ── Conciliar ───────────────────────────────────────────────────────────────────────

/**
 * De lo escrito al empezar a conciliar (cuánto dice el banco y a qué fecha), lo que vale para este archivo. La fecha que
 * dice el archivo manda; la de su última línea, no: el saldo puede ser de un día posterior. Un saldo de otra fecha no
 * es el de este archivo, y se vuelve a preguntar.
 */
export function saidFor(read: Pick<StatementPreview, 'throughDate' | 'throughDeclared'>, said: { saldo: string | null; fecha: string | null } | null): { closingMinor: Minor | null; throughDate: IsoDate | null } {
  const date = (said?.fecha ?? null) as IsoDate | null;
  const sameDay = date === null || read.throughDate === null || (read.throughDeclared ? date === read.throughDate : date >= read.throughDate);
  return {
    closingMinor: said?.saldo == null || !sameDay ? null : Number(said.saldo),
    throughDate: sameDay && !read.throughDeclared ? date : null,
  };
}
