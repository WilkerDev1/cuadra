// Un archivo o un texto → algo que se puede revisar. Reconoce qué es por lo que trae dentro, no por su nombre: una hoja, una
// lista escrita, un archivo del banco o un libro de Cuadra, que se abre en otro sitio.
import { filledSheets, readWorkbook, type WorkbookSheet } from '../../app/data/workbook';
import { MAX_BACKUP_BYTES } from '../../app/data/backupFile';
import { isComplete, isDomainError, statementTable, type Cuadra, type Currency, type Field, type Id, type RawTable } from '../../core';

export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
export const IMPORT_ACCEPT = '.xlsx,.csv,.tsv,.txt,.ofx,.qfx,.qif,.xml,.sta,.mt940,.zip,.cuadra,.json,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type ReadFailure = 'unsupported' | 'xls' | 'empty' | 'tooBig' | 'failed' | 'image';

export type Source =
  | { kind: 'table'; name: string; raw: RawTable; sheets: readonly WorkbookSheet[]; sheet: string | null; /** Del banco: se puede conciliar. */ file: File | null; statement: boolean }
  | { kind: 'text'; name: string; text: string };

export type ReadResult =
  | { ok: true; source: Source }
  /** Un libro de Cuadra: un respaldo, el de un cliente o lo que devuelve el contador. */
  | { ok: false; book: File; review: boolean }
  | { ok: false; reason: ReadFailure };

export interface ReadContext {
  cuadra: Cuadra;
  accountId: Id;
  fields: readonly Field[];
  currency: Currency;
}

const extension = (name: string): string => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
const BANK = /^\s*(?:OFXHEADER|<\?OFX|<OFX|!(?:Type|Account|Option):|:20:|\{1:)|<(?:Document|BkToCstmrStmt|OFX)[\s>]/i;

function tableOf(ctx: ReadContext, raw: RawTable, over: { name: string; file: File | null; sheets?: readonly WorkbookSheet[]; sheet?: string; statement?: boolean }): ReadResult {
  if (raw.rows.length === 0) return { ok: false, reason: 'empty' };
  const { importCsv } = ctx.cuadra;
  const statement = over.statement ?? importCsv.looksLikeStatement(raw, importCsv.suggestMapping(raw, [...ctx.fields]), [...ctx.fields], ctx.currency);
  return { ok: true, source: { kind: 'table', name: over.name, raw, sheets: over.sheets ?? [], sheet: over.sheet ?? null, file: over.file, statement } };
}

/** La hoja pedida o la primera que se entiende: un libro suele empezar por una portada o un resumen. */
export function pickSheet(ctx: ReadContext, sheets: readonly WorkbookSheet[], file: File | null, name: string, wanted?: string): ReadResult {
  const { importCsv } = ctx.cuadra;
  const tables = sheets.map((s) => ({ s, raw: importCsv.fromRows(s.data as never) }));
  const chosen = tables.find((x) => x.s.sheet === wanted) ?? tables.find((x) => isComplete(importCsv.suggestMapping(x.raw, [...ctx.fields]))) ?? tables[0];
  return chosen === undefined ? { ok: false, reason: 'empty' } : tableOf(ctx, chosen.raw, { name, file, sheets, sheet: chosen.s.sheet });
}

/** Un texto pegado o de un archivo: una tabla o renglones sueltos. */
export function readText(ctx: ReadContext, text: string, name: string, file: File | null = null): ReadResult {
  if (text.trim() === '') return { ok: false, reason: 'empty' };
  const raw = ctx.cuadra.importCsv.pastedTable(text);
  if (raw !== null) return tableOf(ctx, raw, { name, file });
  // Una sola fila con su cabecera también es una tabla si se entiende.
  if (file !== null && extension(file.name) !== 'txt') {
    const parsed = ctx.cuadra.importCsv.parse(text);
    if (parsed.headers.length > 1) return tableOf(ctx, parsed, { name, file });
  }
  return { ok: true, source: { kind: 'text', name, text } };
}

/** OFX, QIF, CAMT o MT940: las líneas las lee quien concilia. Si trae varias cuentas, cada línea dice de cuál es. */
async function readBank(ctx: ReadContext, file: File, bytes: Uint8Array): Promise<ReadResult> {
  const input = { accountId: ctx.accountId, source: { kind: 'bytes' as const, bytes }, ignoreCurrency: true };
  const first = await ctx.cuadra.reconciliation.preview(input);
  const tables = [first, ...(await Promise.all(first.accounts.slice(1).map((_, i) => ctx.cuadra.reconciliation.preview({ ...input, index: i + 1 }))))];
  const many = tables.length > 1;
  const parts = tables.map((p) => {
    const raw = statementTable(p.lines, ctx.currency.minorDigits);
    const account = p.accounts[p.index];
    return many ? { headers: [...raw.headers, 'Cuenta'], rows: raw.rows.map((r) => [...r, account?.name ?? account?.number ?? String(p.index + 1)]) } : raw;
  });
  return tableOf(ctx, { headers: parts[0]!.headers, rows: parts.flatMap((p) => p.rows) }, { name: file.name, file, statement: !many });
}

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
    if (head[0] === 0xd0 && head[1] === 0xcf) return { ok: false, reason: 'xls' };
    // Un Excel también es un ZIP, y compartido desde el teléfono puede llegar sin su extensión.
    const workbook = zip && (ext === 'xlsx' || (await file.slice(-65_536).text()).includes('xl/workbook.xml'));
    if (file.size <= MAX_BACKUP_BYTES && !workbook && (zip || ['json', 'cuadra', 'zip', ''].includes(ext))) {
      const book = await readBook(ctx, file);
      if (book !== null) return book;
    }
    if (file.size > MAX_IMPORT_BYTES) return { ok: false, reason: 'tooBig' };
    if (zip) return pickSheet(ctx, filledSheets(await readWorkbook(file)), file, file.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { text } = ctx.cuadra.importCsv.decode(bytes);
    if (BANK.test(text.slice(0, 2_000))) return await readBank(ctx, file, bytes);
    // Lo que no es texto (un PDF, una foto) trae bytes de control.
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000e-\u001a]/.test(text.slice(0, 2_000)) || text.startsWith('%PDF')) return { ok: false, reason: 'unsupported' };
    return readText(ctx, text, file.name, file);
  } catch (error) {
    if (isDomainError(error)) return { ok: false, reason: 'empty' };
    if (import.meta.env.DEV) console.warn('[import] no se pudo leer el archivo', error);
    return { ok: false, reason: 'failed' };
  }
}
