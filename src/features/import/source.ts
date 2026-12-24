// Un archivo o un texto → algo que se puede revisar. Reconoce qué es por lo que trae dentro, no por su nombre: una hoja, una
// lista escrita, un archivo del banco o un libro de Cuadra, que se abre en otro sitio.
import { filledSheets, readWorkbook, type WorkbookSheet } from '../../app/data/workbook';
import { MAX_BACKUP_BYTES } from '../../app/data/backupFile';
import {
  DomainError, isComplete, isDomainError, normalizeSearch, rowTotals, statementTable,
  type Account, type ColumnMapping, type Cuadra, type Currency, type Field, type Id, type ImportIssue, type ImportPreview, type ImportPreviewRow, type PaceOptions, type RawTable, type SkippedRow,
} from '../../core';
import type { Reading } from './logic';

export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
/** Filas de una tabla. Más, y analizarla congela la pantalla. Los extractos del banco tienen además su propio tope. */
export const MAX_IMPORT_ROWS = 50_000;
/** Lo que se tolera de más antes de analizar (título, cabecera); el tope exacto se mira sobre las filas. */
const PREAMBLE = 50;
export const IMPORT_ACCEPT = '.xlsx,.csv,.tsv,.txt,.ofx,.qfx,.qif,.xml,.sta,.mt940,.zip,.cuadra,.json,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type ReadFailure = 'unsupported' | 'xls' | 'password' | 'empty' | 'tooBig' | 'tooMany' | 'failed' | 'image';

/** Una línea que el lector del banco deja fuera: se enseña con su texto y su motivo. */
export interface LeftOut {
  issue: ImportIssue;
  raw: string[];
}

export type Source =
  | {
      kind: 'table';
      name: string;
      raw: RawTable;
      sheets: readonly WorkbookSheet[];
      sheet: string | null;
      /** Del banco: se puede conciliar. */
      file: File | null;
      statement: boolean;
      /** Las columnas deducidas al abrirlo: se deducen una sola vez. */
      suggested: Partial<ColumnMapping>;
      leftOut: readonly LeftOut[];
      /** Líneas ilegibles de las que el lector no guardó el texto. */
      unlisted: number;
      /**
       * Solo en un archivo del banco, que se lee según la cuenta (lo conciliado, el signo de una tarjeta): las filas ya
       * conciliadas. null: se lee igual en cualquiera.
       */
      reconciled: ReadonlySet<number> | null;
    }
  | { kind: 'text'; name: string; text: string };

export type ReadResult =
  | { ok: true; source: Source }
  /** Un libro de Cuadra: un respaldo, el de un cliente o lo que devuelve el contador. */
  | { ok: false; book: File; review: boolean }
  /** `DomainError`: el lector sabe decir por qué. */
  | { ok: false; reason: ReadFailure | DomainError };

export interface ReadContext {
  cuadra: Cuadra;
  accountId: Id;
  accounts: ReadonlyArray<Pick<Account, 'id' | 'name' | 'archivedAt'>>;
  /** Lo que la persona ya dijo: qué cuenta de aquí es cada una del archivo. */
  accountMap?: Record<string, Id> | undefined;
  fields: readonly Field[];
  currency: Currency;
}

const extension = (name: string): string => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
const BANK = /^\s*(?:OFXHEADER|<\?OFX|<OFX|!(?:Type|Account|Option):|:20:|\{1:)|<(?:Document|BkToCstmrStmt|OFX)[\s>]/i;

interface TableOver {
  name: string;
  file: File | null;
  sheets?: readonly WorkbookSheet[];
  sheet?: string;
  statement?: boolean;
  leftOut?: readonly LeftOut[];
  unlisted?: number;
  reconciled?: ReadonlySet<number>;
}

function tableOf(ctx: ReadContext, raw: RawTable, over: TableOver): ReadResult {
  const leftOut = over.leftOut ?? [];
  if (raw.rows.length === 0 && leftOut.length === 0) return { ok: false, reason: 'empty' };
  if (raw.rows.length > MAX_IMPORT_ROWS) return { ok: false, reason: 'tooMany' };
  const { importCsv } = ctx.cuadra;
  const suggested = importCsv.suggestMapping(raw, [...ctx.fields]);
  const statement = over.statement ?? importCsv.looksLikeStatement(raw, suggested, [...ctx.fields], ctx.currency);
  return { ok: true, source: { kind: 'table', name: over.name, raw, sheets: over.sheets ?? [], sheet: over.sheet ?? null, file: over.file, statement, suggested, leftOut, unlisted: over.unlisted ?? 0, reconciled: over.reconciled ?? null } };
}

/** La hoja pedida, la de «Movimientos» o la primera que se entiende: un libro suele empezar por una portada o un resumen. */
export function pickSheet(ctx: ReadContext, sheets: readonly WorkbookSheet[], file: File | null, name: string, wanted?: string): ReadResult {
  const { importCsv } = ctx.cuadra;
  if (sheets.some((s) => s.data.length > MAX_IMPORT_ROWS + PREAMBLE)) return { ok: false, reason: 'tooMany' };
  // Una hoja sin filas bajo su cabecera (una portada, un resumen de un título) ni se elige ni se ofrece.
  const tables = sheets.map((s) => ({ s, raw: importCsv.fromRows(s.data as never) })).filter((x) => x.raw.rows.length > 0);
  const readable = tables.filter((x) => isComplete(importCsv.suggestMapping(x.raw, [...ctx.fields])));
  // En un informe de Cuadra, las transferencias también se leen: lo que entró y salió está en «Movimientos».
  const chosen = tables.find((x) => x.s.sheet === wanted) ?? readable.find((x) => normalizeSearch(x.s.sheet) === 'movimientos') ?? readable[0] ?? tables[0];
  return chosen === undefined ? { ok: false, reason: 'empty' } : tableOf(ctx, chosen.raw, { name, file, sheets: tables.map((x) => x.s), sheet: chosen.s.sheet });
}

/** Un texto pegado o de un archivo: una tabla o renglones sueltos. */
export function readText(ctx: ReadContext, text: string, name: string, file: File | null = null): ReadResult {
  if (text.trim() === '') return { ok: false, reason: 'empty' };
  // Se cuenta antes de analizar nada.
  if (text.split(/\r\n?|\n/, MAX_IMPORT_ROWS + PREAMBLE + 1).length > MAX_IMPORT_ROWS + PREAMBLE) return { ok: false, reason: 'tooMany' };
  const { importCsv } = ctx.cuadra;
  // Un CSV se analiza una vez; con una sola fila y su cabecera también es una tabla si se entiende.
  if (file !== null && extension(file.name) !== 'txt') {
    const parsed = importCsv.parse(text);
    if (parsed.headers.length > 1) return tableOf(ctx, parsed, { name, file });
  }
  const raw = importCsv.pastedTable(text);
  return raw === null ? { ok: true, source: { kind: 'text', name, text } } : tableOf(ctx, raw, { name, file });
}

const SKIPPED: Record<SkippedRow['reason'], ImportIssue> = {
  no_date: 'unparseable_date',
  no_amount: 'amount_empty',
  invalid_amount: 'not_a_number',
  both_amounts: 'both_amounts',
  pending: 'pending',
};
/** No es un aviso del motor: solo lo dice la pantalla. */
const RECONCILED = 'reconciled' as ImportIssue;

/** OFX, QIF, CAMT o MT940: las líneas las lee quien concilia. Si trae varias cuentas, cada línea dice de cuál es. */
async function readBank(ctx: ReadContext, file: File, bytes: Uint8Array): Promise<ReadResult> {
  // La moneda se compara aquí y lo conciliado se mira fila a fila: una cuenta en dólares o ya conciliada no echa abajo
  // las demás.
  const input = { accountId: ctx.accountId, source: { kind: 'bytes' as const, bytes }, ignoreCurrency: true, listReconciled: true };
  let first = await ctx.cuadra.reconciliation.preview({ ...input, index: 0 });
  const many = first.accounts.length > 1;
  const nameOf = (i: number) => first.accounts[i]?.name ?? first.accounts[i]?.number ?? String(i + 1);
  // Con varias cuentas, cada una se lee como la de aquí que va a ser: el signo de la tarjeta elegida no es el de las otras.
  const said = new Map(Object.entries(ctx.accountMap ?? {}).map(([name, id]) => [normalizeSearch(name), id]));
  const targetOf = (i: number) => {
    const name = normalizeSearch(nameOf(i));
    return said.get(name) ?? ctx.accounts.find((a) => a.archivedAt === null && normalizeSearch(a.name) === name)?.id ?? ctx.accountId;
  };
  if (many && targetOf(0) !== ctx.accountId) first = await ctx.cuadra.reconciliation.preview({ ...input, accountId: targetOf(0), index: 0 });
  const tables = [first, ...(await Promise.all(first.accounts.slice(1).map((_, i) => ctx.cuadra.reconciliation.preview({ ...input, accountId: targetOf(i + 1), index: i + 1 }))))];
  const { code, minorDigits } = ctx.currency;
  const foreign = tables.map((p) => {
    const currency = p.accounts[p.index]?.currency;
    return currency != null && currency !== code ? currency : null;
  });
  const [other] = foreign;
  if (other != null && foreign.every((c) => c !== null)) return { ok: false, reason: new DomainError('statement_file_invalid', { reason: 'currency', currency: other, expected: code }) };

  const headers = statementTable([], minorDigits).headers;
  const rows: RawTable['rows'][number][] = [];
  const leftOut: LeftOut[] = [];
  let unlisted = 0;
  const reconciled = new Set<number>();
  tables.forEach((p, i) => {
    const name = many ? [nameOf(p.index)] : [];
    // Todas en su sitio, también las conciliadas: así una fila es la misma se lea con la cuenta que se lea.
    const all = [...p.lines];
    for (const { at, line } of p.reconciled) all.splice(at, 0, line);
    if (foreign[i] === null) for (const { at } of p.reconciled) reconciled.add(rows.length + at);
    const lines = statementTable(all, minorDigits).rows.map((r) => [...r, ...name]);
    if (foreign[i] === null) rows.push(...lines);
    else leftOut.push(...lines.map((r) => ({ issue: 'foreign_currency' as const, raw: r.map(String) })));
    leftOut.push(...p.skipped.map((s) => ({ issue: SKIPPED[s.reason], raw: ['', s.text, '', '', ...name] })));
    const skipped = p.notes.find((n) => n.code === 'rows_skipped');
    if (skipped !== undefined && 'count' in skipped) unlisted += skipped.count - p.skipped.length;
  });
  // Sin nada nuevo no hay qué conciliar.
  return tableOf(ctx, { headers: many ? [...headers, 'Cuenta'] : headers, rows }, { name: file.name, file, statement: !many && first.lines.length > 0, leftOut, unlisted, reconciled });
}

/** Lo que se va a revisar: la vista previa del motor y, detrás, lo que el lector del banco dejó fuera. */
export async function previewOf(cuadra: Cuadra, workspaceId: Id, accountId: Id, source: Source, mapping: ColumnMapping | null, pace: PaceOptions = {}): Promise<ImportPreview> {
  if (source.kind === 'text') return cuadra.importCsv.previewText(workspaceId, accountId, source.text, pace);
  const preview = await cuadra.importCsv.preview(workspaceId, accountId, source.raw, mapping!, pace);
  // Lo conciliado se lee con lo demás, para saber qué movimiento es el de cada una, y después se queda fuera.
  const rows = preview.rows.map((r): ImportPreviewRow =>
    source.reconciled?.has(r.index) === true ? { ...r, status: 'ignored', skipByDefault: true, opening: null, transfer: null, issues: [RECONCILED], pendingOptions: [], filled: null, match: null } : r,
  );
  const left = source.leftOut.map(({ issue, raw }, i): ImportPreviewRow => ({
    index: rows.length + i, status: 'error', skipByDefault: true, draft: null, opening: null, transfer: null, issues: [issue], pendingOptions: [], duplicateOf: null, filled: null, match: null, raw,
  }));
  return { ...preview, rows: [...rows, ...left] };
}

/** Traer lo revisado, tal como se leyó: la cuenta y las columnas son las de la lectura, no las del selector. */
export function bring(cuadra: Cuadra, workspaceId: Id, reading: Reading, opts: PaceOptions & { taxes: boolean }) {
  const { source, mapping, accountId, base, review: { rows, include } } = reading;
  // Lo que no es un movimiento, o ya está conciliado, no cuenta en lo que suma el archivo.
  return cuadra.importCsv.commit(workspaceId, accountId, { ...base, rows: [...rows], fileTotals: rowTotals(rows, (r) => r.status !== 'ignored') }, {
    include: [...include], fill: [...include], fileName: source.name, ...(mapping === null ? {} : { mapping }), ...opts,
  });
}

/** La misma fuente, leída para la cuenta de `ctx`: lo del banco se abre otra vez. */
export const reread = (ctx: ReadContext, source: Source): Promise<ReadResult> =>
  source.kind === 'table' && source.reconciled !== null ? readFile(ctx, source.file!) : Promise.resolve({ ok: true, source });

async function readBook(ctx: ReadContext, file: File): Promise<ReadResult | null> {
  const kind = await ctx.cuadra.reviews.kindOf(file).catch(() => 'unknown' as const);
  return kind === 'unknown' ? null : { ok: false, book: file, review: kind === 'review' };
}

export async function readFile(ctx: ReadContext, file: File): Promise<ReadResult> {
  const ext = extension(file.name);
  if (file.type.startsWith('image/')) return { ok: false, reason: 'image' };
  try {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const zip = head[0] === 0x50 && head[1] === 0x4b;
    // Un .xlsx con contraseña va dentro del mismo envoltorio que un .xls antiguo.
    if (head[0] === 0xd0 && head[1] === 0xcf) return { ok: false, reason: ext === 'xlsx' ? 'password' : 'xls' };
    // Un Excel también es un ZIP, y compartido desde el teléfono puede llegar sin su extensión.
    const workbook = zip && (ext === 'xlsx' || (await file.slice(-65_536).text()).includes('xl/workbook.xml'));
    if (file.size <= MAX_BACKUP_BYTES && !workbook && (zip || ['json', 'cuadra', 'zip', ''].includes(ext))) {
      const book = await readBook(ctx, file);
      if (book !== null) return book;
    }
    if (file.size > MAX_IMPORT_BYTES) return { ok: false, reason: 'tooBig' };
    if (zip && !workbook) return { ok: false, reason: 'unsupported' };
    if (zip) return pickSheet(ctx, filledSheets(await readWorkbook(file)), file, file.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { text } = ctx.cuadra.importCsv.decode(bytes);
    if (BANK.test(text.slice(0, 2_000))) return await readBank(ctx, file, bytes);
    // Hay bancos que mandan como «.xls» una página web: leída como lista saldrían movimientos inventados.
    if (/^\s*<(?:!doctype|html|\?xml|table|meta|workbook|head|body|div)/i.test(text)) return { ok: false, reason: ext === 'xls' ? 'xls' : 'unsupported' };
    // Lo que no es texto (un PDF, una foto) trae bytes de control.
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000e-\u001a]/.test(text.slice(0, 2_000)) || text.startsWith('%PDF')) return { ok: false, reason: 'unsupported' };
    return readText(ctx, text, file.name, file);
  } catch (error) {
    if (isDomainError(error)) return { ok: false, reason: error };
    if (import.meta.env.DEV) console.warn('[import] no se pudo leer el archivo', error);
    return { ok: false, reason: 'failed' };
  }
}
