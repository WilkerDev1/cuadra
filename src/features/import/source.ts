// Un archivo o un texto → algo que se puede revisar. Reconoce qué es por lo que trae dentro, no por su nombre: una hoja, una
// lista escrita, un archivo del banco o un libro de Cuadra, que se abre en otro sitio.
import { filledSheets, readWorkbook, type WorkbookSheet } from '../../app/data/workbook';
import { MAX_BACKUP_BYTES } from '../../app/data/backupFile';
import { pdfText } from '../../app/data/pdf';
import { invoiceInPages } from '../../app/record/pdfPaper';
import {
  attachmentName, DomainError, fileInvalid, hasText, isComplete, isDomainError, normalizeSearch, pdfTables, rowTotals, sniffMime, statementTable,
  type Account, type BalanceCheck, type ColumnMapping, type Cuadra, type Currency, type Field, type Id, type ImportIssue, type ImportPreview, type ImportPreviewRow, type IsoDate, type Minor, type PaceOptions, type PdfTable, type RawTable, type SkippedRow,
} from '../../core';
import type { Reading } from './logic';

export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
/** Filas de una tabla. Más, y analizarla congela la pantalla. Los extractos del banco tienen además su propio tope. */
export const MAX_IMPORT_ROWS = 50_000;
/** Lo que se tolera de más antes de analizar (título, cabecera); el tope exacto se mira sobre las filas. */
const PREAMBLE = 50;
/** Android no conoce `.ofx` ni `.sta`: los da como `octet-stream`, y sin nombrarlo salen en gris en su selector. */
export const IMPORT_ACCEPT = '.xlsx,.csv,.tsv,.txt,.ofx,.qfx,.qif,.xml,.sta,.mt940,.zip,.cuadra,.json,.pdf,application/pdf,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream';

export type ReadFailure = 'unsupported' | 'xls' | 'password' | 'empty' | 'tooBig' | 'tooMany' | 'failed' | 'image' | 'fakePdf' | 'invoice';

/** Un estado de cuenta en PDF, ya abierto: no hay que volver a pedir su contraseña, que no se guarda en ningún sitio. */
export interface Paper {
  /** Las tablas que se sacaron de sus páginas: con ellas se vuelve a leer para otra cuenta. */
  sheetsRead: readonly PdfTable[];
  /** En qué página estaba cada fila de la tabla. */
  pages: ReadonlyArray<number | null>;
  /** Una por cuenta que trae: si sus saldos cuadran con sus líneas. */
  checks: ReadonlyArray<{ account: string | null; check: BalanceCheck }>;
  /** Es el estado de una tarjeta de crédito. */
  card: boolean;
}

/** Una línea en otra moneda, con lo suyo para enseñarla como se escribe aquí. */
export interface ForeignMoney {
  date: IsoDate;
  minor: Minor;
  currency: string;
}

/** Una línea que el lector del banco deja fuera: se enseña con su texto y su motivo. */
export interface LeftOut {
  issue: ImportIssue;
  raw: string[];
  money?: ForeignMoney;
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
      /** null: no es un PDF. */
      paper: Paper | null;
    }
  | { kind: 'text'; name: string; text: string };

export type ReadResult =
  | { ok: true; source: Source }
  /** Un libro de Cuadra: un respaldo, el de un cliente o lo que devuelve el contador. */
  | { ok: false; book: File; review: boolean }
  /** `DomainError`: el lector sabe decir por qué. `photo`: lo que se llama PDF y es una foto, con su nombre de verdad. */
  | { ok: false; reason: ReadFailure | DomainError; photo?: File };

export interface ReadContext {
  cuadra: Cuadra;
  accountId: Id;
  accounts: ReadonlyArray<Pick<Account, 'id' | 'name' | 'archivedAt'>>;
  /** Lo que la persona ya dijo: qué cuenta de aquí es cada una del archivo. */
  accountMap?: Record<string, Id> | undefined;
  fields: readonly Field[];
  currency: Currency;
  today: IsoDate;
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
  paper?: Paper;
}

function tableOf(ctx: ReadContext, raw: RawTable, over: TableOver): ReadResult {
  const leftOut = over.leftOut ?? [];
  if (raw.rows.length === 0 && leftOut.length === 0) return { ok: false, reason: 'empty' };
  if (raw.rows.length > MAX_IMPORT_ROWS) return { ok: false, reason: 'tooMany' };
  const { importCsv } = ctx.cuadra;
  const suggested = importCsv.suggestMapping(raw, [...ctx.fields]);
  const statement = over.statement ?? importCsv.looksLikeStatement(raw, suggested, [...ctx.fields], ctx.currency);
  return { ok: true, source: { kind: 'table', name: over.name, raw, sheets: over.sheets ?? [], sheet: over.sheet ?? null, file: over.file, statement, suggested, leftOut, unlisted: over.unlisted ?? 0, reconciled: over.reconciled ?? null, paper: over.paper ?? null } };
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

/**
 * OFX, QIF, CAMT, MT940 o las tablas de un PDF: las líneas las lee quien concilia. Si trae varias cuentas, cada línea dice
 * de cuál es.
 */
async function readBank(ctx: ReadContext, file: File, from: Uint8Array | readonly PdfTable[]): Promise<ReadResult> {
  // La moneda se compara aquí y lo conciliado se mira fila a fila: una cuenta en dólares o ya conciliada no echa abajo
  // las demás.
  const papers = from instanceof Uint8Array ? null : from;
  // De un archivo se pide la cuenta `i`; de un PDF, su tabla `i`, que trae una sola.
  const read = (i: number, accountId: Id) => {
    const paper = papers?.[i];
    return ctx.cuadra.reconciliation.preview({
      accountId, ignoreCurrency: true, listReconciled: true,
      ...(paper === undefined ? { source: { kind: 'bytes', bytes: from as Uint8Array }, index: i } : { source: { kind: 'rows', rows: paper.rows, pages: paper.pages }, index: 0 }),
    });
  };
  let first = await read(0, ctx.accountId);
  const accounts = papers === null ? first.accounts : [first, ...(await Promise.all(papers.slice(1).map((_, i) => read(i + 1, ctx.accountId))))].map((p, i) => ({ ...p.accounts[0]!, currency: papers[i]!.currency }));
  const { code, minorDigits } = ctx.currency;
  const isForeign = (i: number) => accounts[i]?.currency != null && accounts[i]?.currency !== code;
  // En un PDF la tabla en otra moneda se queda fuera entera: no hace falta decir de qué cuenta es la que queda.
  const many = papers === null ? accounts.length > 1 : accounts.filter((_, i) => !isForeign(i)).length > 1;
  const nameOf = (i: number) => accounts[i]?.name ?? accounts[i]?.number ?? String(i + 1);
  // Con varias cuentas, cada una se lee como la de aquí que va a ser: el signo de la tarjeta elegida no es el de las otras.
  const said = new Map(Object.entries(ctx.accountMap ?? {}).map(([name, id]) => [normalizeSearch(name), id]));
  const targetOf = (i: number) => {
    const name = normalizeSearch(nameOf(i));
    return said.get(name) ?? ctx.accounts.find((a) => a.archivedAt === null && normalizeSearch(a.name) === name)?.id ?? ctx.accountId;
  };
  if (many && targetOf(0) !== ctx.accountId) first = await read(0, targetOf(0));
  const tables = [first, ...(await Promise.all(accounts.slice(1).map((_, i) => read(i + 1, targetOf(i + 1)))))];
  const foreign = tables.map((_, i) => (isForeign(i) ? accounts[i]!.currency : null));
  const [other] = foreign;
  if (other != null && foreign.every((c) => c !== null)) return { ok: false, reason: new DomainError('statement_file_invalid', { reason: 'currency', currency: other, expected: code }) };

  const headers = statementTable([], minorDigits).headers;
  const rows: RawTable['rows'][number][] = [];
  const leftOut: LeftOut[] = [];
  let unlisted = 0;
  const reconciled = new Set<number>();
  const pages: Array<number | null> = [];
  const checks: Paper['checks'][number][] = [];
  tables.forEach((p, i) => {
    const name = many ? [nameOf(i)] : [];
    // La línea que no cuadra, donde quede entre las filas de todas las cuentas.
    if (foreign[i] === null && p.check !== null) checks.push({ account: many ? nameOf(i) : null, check: { ...p.check, at: p.check.at === null ? null : rows.length + p.check.at } });
    // Todas en su sitio, también las conciliadas: así una fila es la misma se lea con la cuenta que se lea.
    const all = [...p.lines];
    for (const { at, line } of p.reconciled) all.splice(at, 0, line);
    if (foreign[i] === null) for (const { at } of p.reconciled) reconciled.add(rows.length + at);
    const lines = statementTable(all, minorDigits).rows.map((r) => [...r, ...name]);
    if (foreign[i] === null) {
      rows.push(...lines);
      pages.push(...all.map((l) => l.page ?? null));
    }
    else leftOut.push(...lines.map((r, k) => ({ issue: 'foreign_currency' as const, raw: r.map(String), money: { date: all[k]!.date, minor: all[k]!.amountMinor, currency: foreign[i]! } })));
    leftOut.push(...p.skipped.map((s) => ({ issue: SKIPPED[s.reason], raw: ['', s.text, '', '', ...name] })));
    const skipped = p.notes.find((n) => n.code === 'rows_skipped');
    if (skipped !== undefined && 'count' in skipped) unlisted += skipped.count - p.skipped.length;
  });

  const own = papers?.filter((_, i) => foreign[i] === null) ?? [];
  // De un PDF se concilian sus filas, que ya están leídas.
  const sheets = own.length === 1 ? [{ sheet: file.name, data: own[0]!.rows }] : [];
  // Una tabla en la que no se reconocen las columnas se enseña para señalarlas.
  if (own.length === 1 && rows.length === 0 && tables.some((p) => p.notes.some((n) => n.code === 'columns_unknown'))) return pickSheet(ctx, sheets, file, file.name);
  const paper = papers === null ? {} : { paper: { sheetsRead: papers, pages, checks, card: papers.some((x) => x.card === true) }, ...(sheets.length === 0 ? {} : { sheets, sheet: file.name }) };
  // Sin nada nuevo no hay qué conciliar.
  return tableOf(ctx, { headers: many ? [...headers, 'Cuenta'] : headers, rows }, { name: file.name, file, statement: !many && tables.some((p, i) => foreign[i] === null && p.lines.length > 0), leftOut, unlisted, reconciled, ...paper });
}

/** Lo que se va a revisar: la vista previa del motor y, detrás, lo que el lector del banco dejó fuera. */
export async function previewOf(cuadra: Cuadra, workspaceId: Id, accountId: Id, source: Source, mapping: ColumnMapping | null, pace: PaceOptions = {}): Promise<ImportPreview> {
  if (source.kind === 'text') return cuadra.importCsv.previewText(workspaceId, accountId, source.text, pace);
  const preview = await cuadra.importCsv.preview(workspaceId, accountId, source.raw, mapping!, pace);
  // Lo conciliado se lee con lo demás, para saber qué movimiento es el de cada una, y después se queda fuera.
  const rows = preview.rows.map((r): ImportPreviewRow =>
    source.reconciled?.has(r.index) === true ? { ...r, status: 'ignored', skipByDefault: true, opening: null, transfer: null, issues: [RECONCILED], pendingOptions: [], filled: null, match: null } : r,
  );
  const left = source.leftOut.map(({ issue, raw, money }, i): ImportPreviewRow & { money?: ForeignMoney | undefined } => ({
    index: rows.length + i, status: 'error', skipByDefault: true, draft: null, opening: null, transfer: null, issues: [issue], pendingOptions: [], duplicateOf: null, filled: null, match: null, raw, money,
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

/** La misma fuente, leída para la cuenta de `ctx`: lo del banco se lee otra vez, y un PDF ya está abierto. */
export const reread = (ctx: ReadContext, source: Source): Promise<ReadResult> =>
  source.kind !== 'table' || source.reconciled === null ? Promise.resolve({ ok: true, source }) : source.paper !== null ? readBank(ctx, source.file!, source.paper.sheetsRead) : readFile(ctx, source.file!);

async function readPaper(ctx: ReadContext, file: File, password: string | undefined): Promise<ReadResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pages = await pdfText(bytes, password);
  // La factura de un gasto no es un estado de cuenta: va a Nuevo, como la foto que sería. Un papel largo ni se mira.
  if (await invoiceInPages(file, bytes, pages, ctx.today, password)) return { ok: false, reason: 'invoice', photo: file };
  if (!hasText(pages)) throw fileInvalid('scanned');
  const tables = pdfTables(pages, ctx.today);
  if (tables.length === 0) throw fileInvalid('no_lines');
  return readBank(ctx, file, tables);
}

async function readBook(ctx: ReadContext, file: File): Promise<ReadResult | null> {
  const kind = await ctx.cuadra.reviews.kindOf(file).catch(() => 'unknown' as const);
  return kind === 'unknown' ? null : { ok: false, book: file, review: kind === 'review' };
}

/** `password`: la de un PDF que la pide. Se usa para abrirlo y no se guarda. */
export async function readFile(ctx: ReadContext, file: File, password?: string): Promise<ReadResult> {
  const ext = extension(file.name);
  try {
    const head = new Uint8Array(await file.slice(0, 1_024).arrayBuffer());
    // Lo que es de verdad, se llame como se llame.
    const kind = sniffMime(head);
    if (kind === 'application/pdf') return file.size > MAX_IMPORT_BYTES ? { ok: false, reason: 'tooBig' } : await readPaper(ctx, file, password);
    if (file.type.startsWith('image/') || kind !== null) {
      // Con el nombre y el tipo de lo que es: al anotarla con ella, se ve y se le lee el QR.
      const photo = ext === 'pdf' && kind !== null && kind !== 'image/heic' ? { photo: new File([file], attachmentName(file.name, kind), { type: kind }) } : {};
      return { ok: false, reason: ext === 'pdf' ? 'fakePdf' : 'image', ...photo };
    }
    if (ext === 'pdf') return { ok: false, reason: fileInvalid('broken') };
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
    // Lo que no es texto trae bytes de control.
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000e-\u001a]/.test(text.slice(0, 2_000))) return { ok: false, reason: 'unsupported' };
    return readText(ctx, text, file.name, file);
  } catch (error) {
    if (isDomainError(error)) return { ok: false, reason: error };
    if (import.meta.env.DEV) console.warn('[import] no se pudo leer el archivo', error);
    return { ok: false, reason: 'failed' };
  }
}
