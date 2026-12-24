// Respaldo versionado (ARCHITECTURE.md 3.5, 3.7, ADR-8).
//
// - El archivo es un ZIP sin comprimir: `libro.json`, un volcado fiel de las tablas (incluye seq, next_seq e historial)
//   con su checksum y sus conteos, y `fotos/<sha-256>.<ext>`, cada adjunto por su huella. Se escribe y se lee por
//   partes: lo único que está entero en memoria son las tablas, nunca las fotos.
// - Al exportar se vuelve a leer lo escrito, fotos incluidas, y se compara antes de devolverlo (F-81/83/84).
// - Cifrado opcional: con contraseña, el ZIP entero va dentro de src/core/archive/sealed.ts (AES-GCM por bloques).
// - Los respaldos de formato 1 (un JSON con las fotos en base64, suelto o en un sobre cifrado) se siguen abriendo.
// - Restaurar todo (F-87): copia previa, guardada y releída → modo mantenimiento → DELETE en orden inverso de FK →
//   INSERT en orden de FK → PRAGMA foreign_key_check vacío o ROLLBACK → acción backup_restore.
// - Importar un espacio (F-88): entra como espacio NUEVO con todos sus ids reasignados (también los que
//   viven dentro de JSON: recetas, parámetros del historial, ajustes) y conservando seq.
// - Versiones: un respaldo de un esquema anterior se lleva al actual en memoria (backup-upgrades/).
import { blobSink, blobSource, type ByteSource } from '../archive/bytes';
import { createSealer, openSealed, readSealedHeader } from '../archive/sealed';
import { createZipWriter, openZip, type ZipReader } from '../archive/zip';
import { MAX_ATTACHMENT_BYTES, sniffMime } from '../attachments';
import { base64ToBytes, decryptText, isCryptoAvailable, isEncryptedEnvelope, keyOf, type BackupKey, type CryptoOptions } from '../crypto';
import { DomainError, isDomainError, type ErrorCode } from '../errors';
import { MAX_MINOR } from '../money';
import { TABLE_NAMES } from '../events';
import { ensureSealed } from '../integrity/start';
import { verifyTables } from '../integrity/verify';
import { ROWS_PER_TRIP, runManyInTrips, type SqlExecutor, type SqlValue } from '../ports';
import { COLUMNS, toWorkspace, type WorkspaceRecord } from '../sql/rows';
import { sha256Hex } from '../sha256';
import { normalizeSearch } from '../text';
import type { Id, Mutation, Timestamp, Workspace } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { createMemoryCopyStore, rotateCopies, type CopyReason, type CopyStore, type SafetyCopy } from './copies';
import { CURRENT_FORMAT_VERSION, declaredFormat, SCHEMA_UPGRADERS, upgradeBackup, upgradeFormat, type BackupUpgrader } from './backup-upgrades';

export type BackupTable =
  | 'workspaces'
  | 'accounts'
  | 'batches'
  | 'fields'
  | 'field_options'
  | 'transactions'
  | 'transaction_field_values'
  | 'saved_views'
  | 'audit_log'
  | 'audit_log_changes'
  | 'settings'
  | 'debts'
  | 'debt_entries'
  | 'schedules'
  | 'schedule_field_values'
  | 'schedule_occurrences'
  | 'audit_chain'
  | 'audit_seals'
  | 'period_closings'
  | 'cash_counts'
  | 'signal_reviews'
  | 'verification_codes'
  | 'contacts'
  | 'taxes'
  | 'transaction_taxes'
  | 'invoices'
  | 'invoice_lines'
  | 'invoice_payments'
  | 'statements'
  | 'statement_lines'
  | 'statement_items'
  | 'ledger_accounts'
  | 'ledger_links'
  | 'journal_entries'
  | 'journal_lines'
  | 'budget_lines'
  | 'goals'
  | 'goal_moves'
  | 'attachment_blobs'
  | 'attachments'
  | 'transaction_groups'
  | 'option_taxes'
  | 'option_fiscal'
  | 'debt_entry_taxes'
  | 'fiscal_profiles'
  | 'vouchers'
  | 'voucher_links'
  | 'fiscal_sequences'
  | 'filings'
  | 'questions'
  | 'question_items'
  | 'ledger_notes'
  | 'subscriptions'
  | 'card_terms'
  | 'sans'
  | 'san_members'
  | 'san_payments';

/**
 * Tablas respaldadas en orden de claves foráneas (se insertan así y se borran al revés). Las nuevas van AL
 * FINAL: el checksum de un respaldo antiguo se calcula con las primeras n, en este mismo orden.
 */
export const BACKUP_TABLES: readonly BackupTable[] = [
  'workspaces',
  'accounts',
  'batches',
  'fields',
  'field_options',
  'transactions',
  'transaction_field_values',
  'saved_views',
  'audit_log',
  'audit_log_changes',
  'settings',
  // esquema 2
  'debts',
  'debt_entries',
  'schedules',
  'schedule_field_values',
  'schedule_occurrences',
  'audit_chain',
  'audit_seals',
  'period_closings',
  'cash_counts',
  'signal_reviews',
  'verification_codes',
  // esquema 4
  'contacts',
  'taxes',
  'transaction_taxes',
  'invoices',
  'invoice_lines',
  'invoice_payments',
  'statements',
  'statement_lines',
  'statement_items',
  'ledger_accounts',
  'ledger_links',
  'journal_entries',
  'journal_lines',
  'budget_lines',
  'goals',
  'goal_moves',
  'attachment_blobs',
  'attachments',
  'transaction_groups',
  // esquema 5
  'option_taxes',
  'option_fiscal',
  'debt_entry_taxes',
  'fiscal_profiles',
  'vouchers',
  'voucher_links',
  'fiscal_sequences',
  'filings',
  'questions',
  'question_items',
  'ledger_notes',
  // esquema 6
  'subscriptions',
  'card_terms',
  'sans',
  'san_members',
  'san_payments',
];

/** Esquema en que apareció cada tabla que no estaba en el 1. */
const TABLE_SINCE: Partial<Record<BackupTable, number>> = {
  debts: 2,
  debt_entries: 2,
  schedules: 2,
  schedule_field_values: 2,
  schedule_occurrences: 2,
  audit_chain: 2,
  audit_seals: 2,
  period_closings: 2,
  cash_counts: 2,
  signal_reviews: 2,
  verification_codes: 2,
  contacts: 4,
  taxes: 4,
  transaction_taxes: 4,
  invoices: 4,
  invoice_lines: 4,
  invoice_payments: 4,
  statements: 4,
  statement_lines: 4,
  statement_items: 4,
  ledger_accounts: 4,
  ledger_links: 4,
  journal_entries: 4,
  journal_lines: 4,
  budget_lines: 4,
  goals: 4,
  goal_moves: 4,
  attachment_blobs: 4,
  attachments: 4,
  transaction_groups: 4,
  option_taxes: 5,
  option_fiscal: 5,
  debt_entry_taxes: 5,
  fiscal_profiles: 5,
  vouchers: 5,
  voucher_links: 5,
  fiscal_sequences: 5,
  filings: 5,
  questions: 5,
  question_items: 5,
  ledger_notes: 5,
  subscriptions: 6,
  card_terms: 6,
  sans: 6,
  san_members: 6,
  san_payments: 6,
};

/** Tablas que tiene un respaldo de esa versión de esquema. */
export function backupTablesOf(schemaVersion: number): readonly BackupTable[] {
  return BACKUP_TABLES.filter((t) => (TABLE_SINCE[t] ?? 1) <= schemaVersion);
}

export interface BackupFile {
  format: 'cuadra-backup';
  /** 2: un ZIP, con las fotos en su propio archivo. 1: un JSON con las fotos en base64 dentro de `attachment_blobs`. */
  formatVersion: 1 | 2;
  schemaVersion: number; // migración de la BD que lo produjo (001 → 1)
  appVersion: string; // package.json version
  createdAt: Timestamp;
  scope: 'all' | 'workspace';
  workspaceIds: Id[];
  /** sha-256 hex de JSON.stringify(tables) con claves en orden fijo. Las fotos entran por su huella. */
  checksum: string;
  counts: Record<BackupTable, number>;
  tables: Record<BackupTable, { columns: string[]; rows: SqlValue[][] }>;
}

export interface BackupInspection {
  ok: boolean;
  error?: ErrorCode;
  /** El archivo es un sobre cifrado (haga falta o no la contraseña para leer el resto). */
  encrypted: boolean;
  formatVersion: number;
  schemaVersion: number;
  appVersion: string;
  createdAt: Timestamp;
  scope: 'all' | 'workspace';
  workspaces: Array<{ id: Id; name: string; transactions: number; accounts: number }>;
  /** Conteos por tabla (vacío si no se pudo leer). */
  counts: Partial<Record<BackupTable, number>>;
  needsUpgrade: boolean;
}

/** Lo que se abre: el archivo elegido o, en un respaldo de formato 1, también su texto. */
export type BackupInput = Blob | string;

/** Un respaldo leído y comprobado. Las fotos se piden de una en una; cada una llega ya contrastada con su huella. */
export interface OpenBackup {
  file: BackupFile;
  photo: PhotoReader;
}
export type PhotoReader = (sha256: string) => Promise<Uint8Array>;

/** `photos: false`: sin las fotos, para que quepa en un mensaje. La huella del libro las cuenta: sin ellas es otra. */
export type BackupScope = { scope: 'all' } | { scope: 'workspace'; workspaceId: Id; photos?: boolean };

export interface BackupExport {
  /** El archivo a guardar. */
  blob: Blob;
  bytes: number;
  encrypted: boolean;
  verified: true;
  createdAt: Timestamp;
  counts: Record<BackupTable, number>;
  suggestedName: string; // cuadra-2026-11-26.cuadra.zip, o .cuadra si va cifrado
}

export interface BackupService {
  /** F-81/83/84: escribe el archivo, lo vuelve a leer entero y compara antes de devolverlo. */
  export(opts: BackupScope & { password?: BackupKey }): Promise<BackupExport>;
  /** La UI llama esto cuando el archivo ya se guardó/descargó. */
  markVerified(at?: Timestamp): Promise<void>;
  /** Sin escribir nada. Un respaldo cifrado sin contraseña da ok:false, encrypted:true, password_required. */
  inspect(input: BackupInput, opts?: { password?: BackupKey }): Promise<BackupInspection>;
  /** El archivo leído, comprobado y subido a la versión actual. Lanza lo mismo que `inspect` dice en `error`. */
  read(input: BackupInput, opts?: { password?: BackupKey }): Promise<OpenBackup>;
  /** F-87: reemplaza TODO. Antes guarda una copia de lo que hay y comprueba que se puede leer. */
  restoreAll(input: BackupInput, opts: { confirm: true; password?: BackupKey }): Promise<Restored>;
  /** F-88: un espacio del respaldo entra como espacio NUEVO, con ids nuevos. */
  importWorkspace(input: BackupInput, sourceWorkspaceId: Id, opts?: { rename?: string; password?: BackupKey }): Promise<Mutation<Workspace>>;

  /**
   * Guarda una copia de todo lo que hay ahora, antes de cambiarlo por el contenido de un archivo, y la relee. Si no se
   * puede, `copy_failed`: no se debe seguir. `settle()` se llama cuando el cambio ya está hecho y retira las más viejas.
   */
  copyBefore(reason: CopyReason): Promise<{ copy: SafetyCopy; settle(): Promise<void> }>;
  /** Las copias guardadas, de la más reciente a la más antigua. */
  copies(): Promise<SafetyCopy[]>;
  /** El archivo de una copia, para guardarlo fuera. */
  copyFile(id: Id): Promise<Blob>;
  /** Vuelve a una copia: reemplaza TODO, guardando antes lo que hay. */
  restoreCopy(id: Id, opts: { confirm: true }): Promise<Restored>;
  deleteCopy(id: Id): Promise<void>;
}

export interface Restored {
  workspaces: number;
  transactions: number;
  /** Lo que había antes de restaurar. */
  copy: SafetyCopy;
}

export interface BackupServiceOptions {
  /** Dónde se guardan las copias previas. Por defecto, en memoria. */
  copies?: CopyStore;
  /** Versión de la app que se escribe en el respaldo. */
  appVersion?: string;
  /** Versión de esquema actual; por defecto PRAGMA user_version. */
  schemaVersion?: number;
  /** Cadena de upgraders (pruebas). */
  upgraders?: readonly BackupUpgrader[];
  /** Parámetros del cifrado (pruebas: pocas iteraciones). */
  encryption?: CryptoOptions;
}

/** Versión de package.json. El núcleo no puede importar package.json: el integrador la inyecta. */
export const APP_VERSION = '0.1.0';
/** Donde guardaba la copia previa la 0.1: dentro del propio libro. Se saca de ahí en cuanto se ve. */
const OLD_COPY_KEY = 'sys.backup.autoCopy';
const MAINTENANCE_KEY = 'sys.maintenance';
/** Libros de ejemplo que faltan por llegar (services/demo.ts). */
export const DEMO_PENDING_KEY = 'sys.demo.pending';
/**
 * Ajustes que pertenecen al equipo y nunca viajan en un respaldo: `sys.*` (estado interno) y `auth.*`
 * (hashes de la contraseña local). Restaurar conserva los del equipo: un respaldo no cambia la contraseña.
 */
// Ajustes que son de este equipo y no viajan en el respaldo: los del sistema, los de la sesión y la marca del
// último respaldo comprobado (restaurar un archivo viejo no debe hacer creer que el último respaldo es ese). Tampoco los
// avisos: un libro abierto en otro aparato no empieza a sonar allí.
export const LOCAL_ONLY_SQL = "key NOT LIKE 'sys.%' AND key NOT LIKE 'auth.%' AND key NOT LIKE 'notices.%' AND key <> 'backup.lastVerifiedAt'";
export const isLocalOnlySetting = (key: string): boolean =>
  key.startsWith('sys.') || key.startsWith('auth.') || key.startsWith('notices.') || key === 'backup.lastVerifiedAt';

// ── Checksum ─────────────────────────────────────────────────────────────────────────

function canonicalTables(tables: BackupFile['tables']): BackupFile['tables'] {
  const out = {} as BackupFile['tables'];
  for (const table of BACKUP_TABLES) {
    // Un respaldo de un esquema anterior no trae las tablas nuevas: no entran en su checksum.
    const t = tables[table] as BackupFile['tables'][BackupTable] | undefined;
    if (t !== undefined) out[table] = { columns: t.columns, rows: t.rows };
  }
  return out;
}

/** WebCrypto si lo hay (no lo hay en http://<ip-lan>, y allí también hay que poder respaldar). */
async function digestHex(bytes: Uint8Array): Promise<string> {
  if (!isCryptoAvailable()) return sha256Hex(bytes);
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const tablesBytes = (tables: BackupFile['tables']): Uint8Array => new TextEncoder().encode(JSON.stringify(canonicalTables(tables)));

/** sha-256 hex de las tablas con claves en orden fijo (BACKUP_TABLES; columns antes que rows). */
export const computeChecksum = (tables: BackupFile['tables']): Promise<string> => digestHex(tablesBytes(tables));

// ── Validación del archivo ───────────────────────────────────────────────────────────

const invalid = (reason: string, extra: Record<string, unknown> = {}) => new DomainError('backup_invalid', { reason, ...extra });

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

// ── El archivo por dentro ─────────────────────────────────────────────────────────────

const BOOK = 'libro.json';
const ZIP_MARK = [0x50, 0x4b, 3, 4];
const ARCHIVE_NAME = /^(?:libro\.json|fotos\/[0-9a-f]{64}\.[a-z0-9]{1,5})$/;
const MAX_ENTRIES = 250_000;
/** Las tablas sí se leen enteras: más que esto no cabe en un texto de JavaScript. */
const MAX_BOOK_BYTES = 400 * 1024 * 1024;
const EXTENSIONS = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf', 'image/heic': 'heic' } as const;

/** Para que quien abra el ZIP pueda ver la foto. Cuadra no se fía de ella al leer. */
function photoExtension(bytes: Uint8Array): string {
  const mime = sniffMime(bytes);
  return mime === null ? 'bin' : EXTENSIONS[mime];
}

const isZip = (head: Uint8Array): boolean => head.length >= ZIP_MARK.length && ZIP_MARK.every((b, i) => head[i] === b);

/** Qué es un archivo por su principio, sin leerlo entero ni abrirlo. */
export async function envelopeOf(input: BackupInput): Promise<'zip' | 'sealed' | 'text'> {
  if (typeof input === 'string') return 'text';
  if (isZip(new Uint8Array(await input.slice(0, ZIP_MARK.length).arrayBuffer()))) return 'zip';
  return (await readSealedHeader(blobSource(input))) === null ? 'text' : 'sealed';
}

/** ¿Ese ZIP es un libro? Por el nombre de lo que trae, al principio o en su índice: abrirlo y dar por bueno lo de dentro es `load`. */
export async function isBookZip(input: Blob): Promise<boolean> {
  const edges = await Promise.all([input.slice(0, 128).text(), input.slice(-65_536).text()]);
  return edges.some((edge) => edge.includes(BOOK));
}

function parseBook(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw invalid('json');
  }
}

function utf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw invalid('json');
  }
}

/** De dónde sale cada foto. Las que trae el archivo y las que dice el libro tienen que ser las mismas, ni una más. */
function photoSource(file: BackupFile, formatVersion: number, zip: ZipReader | null): (sha256: string) => Promise<Uint8Array | null> {
  const t = file.tables.attachment_blobs as BackupFile['tables'][BackupTable] | undefined;
  const wanted = (t?.rows ?? []).map((r) => cell(r, col(t!, 'sha256')));
  if (new Set(wanted).size !== wanted.length) throw invalid('attachment', { problem: 'duplicate' });
  if (formatVersion === 1) {
    const inline = new Map((t?.rows ?? []).map((r) => [cell(r, col(t!, 'sha256')), cell(r, col(t!, 'bytes'))]));
    return async (sha256) => {
      try {
        return base64ToBytes(String(inline.get(sha256)));
      } catch {
        return null;
      }
    };
  }
  const names = new Map<string, string>();
  for (const { name, size } of zip?.entries.values() ?? []) {
    if (name === BOOK) continue;
    const sha256 = name.slice(6, 70);
    if (names.has(sha256) || size > MAX_ATTACHMENT_BYTES) throw invalid('attachment', { sha256 });
    names.set(sha256, name);
  }
  if (names.size !== wanted.length || !wanted.every((sha) => typeof sha === 'string' && names.has(sha))) throw invalid('attachment', { problem: 'missing' });
  return async (sha256) => {
    const name = names.get(sha256);
    return name === undefined || zip === null ? null : zip.read(name);
  };
}

/** Información que se va sabiendo del archivo mientras se lee (para inspect cuando algo falla). */
interface PartialInfo {
  encrypted: boolean;
  formatVersion: number;
  schemaVersion: number;
  appVersion: string;
  createdAt: Timestamp;
  scope: 'all' | 'workspace';
}

function validateShape(raw: unknown, info: PartialInfo): BackupFile {
  if (!isRecord(raw) || raw['format'] !== 'cuadra-backup') throw invalid('format');
  const env = raw;
  info.formatVersion = declaredFormat(env);
  const { schemaVersion, appVersion, createdAt, scope, workspaceIds, checksum, counts, tables } = env;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 1) throw invalid('schema_version');
  info.schemaVersion = schemaVersion;
  if (typeof appVersion !== 'string') throw invalid('app_version');
  info.appVersion = appVersion;
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) throw invalid('created_at');
  info.createdAt = createdAt;
  if (scope !== 'all' && scope !== 'workspace') throw invalid('scope');
  info.scope = scope;
  if (!Array.isArray(workspaceIds) || !workspaceIds.every((w) => typeof w === 'string')) throw invalid('workspace_ids');
  if (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum)) throw invalid('checksum_shape');
  if (!isRecord(counts) || !isRecord(tables)) throw invalid('tables');
  const expected = backupTablesOf(schemaVersion);
  for (const key of Object.keys(tables)) {
    // Una versión más nueva puede traer tablas que esta no conoce: load() lo rechaza después con su motivo.
    if (!(expected as readonly string[]).includes(key) && !(BACKUP_TABLES as readonly string[]).includes(key)) {
      throw invalid('unknown_table', { table: key });
    }
  }
  for (const table of expected) {
    const t = tables[table];
    if (!isRecord(t) || !Array.isArray(t['columns']) || !Array.isArray(t['rows'])) throw invalid('table_shape', { table });
    const columns = t['columns'] as unknown[];
    if (columns.length === 0 || !columns.every((c) => typeof c === 'string' && /^[a-z][a-z0-9_]*$/.test(c))) {
      throw invalid('columns', { table });
    }
    if (new Set(columns).size !== columns.length) throw invalid('columns', { table });
    for (const row of t['rows'] as unknown[]) {
      if (!Array.isArray(row) || row.length !== columns.length) throw invalid('row_shape', { table });
      for (const v of row) {
        if (v !== null && typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) {
          throw invalid('value', { table });
        }
      }
    }
    if (counts[table] !== (t['rows'] as unknown[]).length) throw invalid('counts', { table });
  }
  return env as unknown as BackupFile;
}

// ── Lectura de tablas ────────────────────────────────────────────────────────────────

const ORDER_BY: Record<BackupTable, string> = {
  workspaces: 'id',
  accounts: 'id',
  batches: 'id',
  fields: 'id',
  field_options: 'id',
  transactions: 'id',
  transaction_field_values: 'transaction_id, field_id',
  saved_views: 'id',
  audit_log: 'id',
  audit_log_changes: 'action_id, ord',
  settings: 'scope_id, key',
  debts: 'id',
  debt_entries: 'id',
  schedules: 'id',
  schedule_field_values: 'schedule_id, field_id',
  schedule_occurrences: 'schedule_id, due_date',
  audit_chain: 'scope, pos',
  audit_seals: 'action_id, transaction_id',
  period_closings: 'id',
  cash_counts: 'id',
  signal_reviews: 'id',
  verification_codes: 'id',
  contacts: 'option_id',
  taxes: 'id',
  transaction_taxes: 'transaction_id, tax_id',
  invoices: 'id',
  invoice_lines: 'invoice_id, ord',
  invoice_payments: 'invoice_id, debt_entry_id',
  statements: 'id',
  statement_lines: 'id',
  statement_items: 'transaction_id',
  ledger_accounts: 'id',
  ledger_links: 'workspace_id, source, source_id, from_date',
  journal_entries: 'id',
  journal_lines: 'entry_id, ord',
  budget_lines: 'id',
  goals: 'id',
  goal_moves: 'id',
  attachment_blobs: 'sha256',
  attachments: 'id',
  transaction_groups: 'transaction_id',
  option_taxes: 'option_id, direction, tax_id',
  option_fiscal: 'option_id',
  debt_entry_taxes: 'debt_entry_id, tax_id',
  fiscal_profiles: 'workspace_id, from_date',
  vouchers: 'id',
  voucher_links: 'id',
  fiscal_sequences: 'workspace_id, prefix, from_number',
  filings: 'id',
  questions: 'id',
  question_items: 'question_id, transaction_id',
  ledger_notes: 'ledger_account_id, period',
  subscriptions: 'schedule_id',
  card_terms: 'account_id',
  sans: 'id',
  san_members: 'san_id, number',
  san_payments: 'san_id, round, number',
};

function scopeFilter(table: BackupTable, scope: BackupScope): { where: string; params: SqlValue[] } {
  if (scope.scope === 'all') {
    return table === 'settings' ? { where: `WHERE ${LOCAL_ONLY_SQL}`, params: [] } : { where: '', params: [] };
  }
  const ws = scope.workspaceId;
  switch (table) {
    case 'workspaces':
      return { where: 'WHERE id = ?', params: [ws] };
    case 'field_options':
      return { where: 'WHERE field_id IN (SELECT id FROM fields WHERE workspace_id = ?)', params: [ws] };
    case 'transaction_field_values':
      return { where: 'WHERE transaction_id IN (SELECT id FROM transactions WHERE workspace_id = ?)', params: [ws] };
    case 'audit_log_changes':
      return { where: 'WHERE action_id IN (SELECT id FROM audit_log WHERE workspace_id = ?)', params: [ws] };
    case 'settings':
      return { where: `WHERE scope_id = ? AND ${LOCAL_ONLY_SQL}`, params: [ws] };
    case 'debt_entries':
      return { where: 'WHERE debt_id IN (SELECT id FROM debts WHERE workspace_id = ?)', params: [ws] };
    case 'schedule_field_values':
    case 'schedule_occurrences':
      return { where: 'WHERE schedule_id IN (SELECT id FROM schedules WHERE workspace_id = ?)', params: [ws] };
    case 'audit_chain':
      return { where: 'WHERE scope = ?', params: [ws] };
    case 'transaction_taxes':
    case 'transaction_groups':
      return { where: 'WHERE transaction_id IN (SELECT id FROM transactions WHERE workspace_id = ?)', params: [ws] };
    case 'invoice_lines':
    case 'invoice_payments':
      return { where: 'WHERE invoice_id IN (SELECT id FROM invoices WHERE workspace_id = ?)', params: [ws] };
    case 'statement_lines':
    case 'statement_items':
      return { where: 'WHERE statement_id IN (SELECT id FROM statements WHERE workspace_id = ?)', params: [ws] };
    case 'journal_lines':
      return { where: 'WHERE entry_id IN (SELECT id FROM journal_entries WHERE workspace_id = ?)', params: [ws] };
    case 'goal_moves':
      return { where: 'WHERE goal_id IN (SELECT id FROM goals WHERE workspace_id = ?)', params: [ws] };
    case 'attachment_blobs':
      return { where: 'WHERE sha256 IN (SELECT sha256 FROM attachments WHERE workspace_id = ?)', params: [ws] };
    case 'option_taxes':
    case 'option_fiscal':
      return { where: 'WHERE option_id IN (SELECT o.id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ?)', params: [ws] };
    case 'debt_entry_taxes':
      return { where: 'WHERE debt_entry_id IN (SELECT e.id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE d.workspace_id = ?)', params: [ws] };
    case 'voucher_links':
      return { where: 'WHERE voucher_id IN (SELECT id FROM vouchers WHERE workspace_id = ?)', params: [ws] };
    case 'question_items':
      return { where: 'WHERE question_id IN (SELECT id FROM questions WHERE workspace_id = ?)', params: [ws] };
    case 'subscriptions':
      return { where: 'WHERE schedule_id IN (SELECT id FROM schedules WHERE workspace_id = ?)', params: [ws] };
    case 'card_terms':
      return { where: 'WHERE account_id IN (SELECT id FROM accounts WHERE workspace_id = ?)', params: [ws] };
    case 'san_members':
    case 'san_payments':
      return { where: 'WHERE san_id IN (SELECT id FROM sans WHERE workspace_id = ?)', params: [ws] };
    case 'ledger_notes':
      return { where: 'WHERE ledger_account_id IN (SELECT id FROM ledger_accounts WHERE workspace_id = ?)', params: [ws] };
    case 'audit_seals':
      return { where: 'WHERE action_id IN (SELECT id FROM audit_log WHERE workspace_id = ?)', params: [ws] };
    default:
      return { where: 'WHERE workspace_id = ?', params: [ws] };
  }
}

export interface ReadTablesOptions {
  /** Sin ORDER BY (p. ej. demo.build al transferir un libro para instalarlo): evita ordenar tablas grandes. */
  unordered?: boolean;
  /** La base de origen solo tiene ese espacio (scratch): salta las subconsultas WHERE por espacio en tablas hijas. */
  singleWorkspace?: boolean;
}

export async function readTables(tx: SqlExecutor, scope: BackupScope, opts: ReadTablesOptions = {}): Promise<BackupFile['tables']> {
  const tables = {} as BackupFile['tables'];
  const useSingle = opts.singleWorkspace === true && scope.scope === 'workspace';
  for (const table of BACKUP_TABLES) {
    const columns = table === 'attachment_blobs' ? ['sha256'] : [...COLUMNS[table]]; // las fotos van en su propio archivo
    if (scope.scope === 'workspace' && scope.photos === false && (table === 'attachments' || table === 'attachment_blobs')) {
      tables[table] = { columns, rows: [] };
      continue;
    }
    const { where, params } =
      useSingle && table !== 'settings' && table !== 'audit_chain' && table !== 'audit_log' && table !== 'audit_log_changes' && table !== 'audit_seals'
        ? { where: '', params: [] as SqlValue[] }
        : scopeFilter(table, scope);
    const order = opts.unordered === true ? '' : ` ORDER BY ${ORDER_BY[table]}`;
    const sql = `SELECT ${columns.join(', ')} FROM ${table}${where ? ` ${where}` : ''}${order}`;
    const rows = tx.allArrays
      ? await tx.allArrays(sql, params)
      : (await tx.all(sql, params)).map((r) => columns.map((c) => r[c] ?? null));
    tables[table] = { columns, rows };
  }
  return tables;
}

function col(t: { columns: string[] }, name: string): number {
  return t.columns.indexOf(name);
}

function cell(row: SqlValue[], at: number): SqlValue {
  return at < 0 ? null : (row[at] ?? null);
}

function slug(text: string): string {
  return normalizeSearch(text)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

// ── Modo mantenimiento ───────────────────────────────────────────────────────────────

export async function enterMaintenance(tx: SqlExecutor, now: string): Promise<void> {
  await tx.run(
    `INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', ?, 'true', ?)
     ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [MAINTENANCE_KEY, now],
  );
  // Las filas que se referencian entre sí (field_options.merged_into_id) entran en cualquier orden.
  await tx.run('PRAGMA defer_foreign_keys = ON');
}

/**
 * Coherencia del libro tras insertar en modo mantenimiento (que salta el trigger de seq). El checksum no es
 * una firma: un archivo editado a mano con el checksum recalculado llega hasta aquí. Se comprueba, con SQL y
 * solo sobre los espacios restaurados, lo que el esquema no garantiza por sí mismo:
 * - I-7: seq de cada cuenta es 1..n y next_seq = n + 1 (si no, el siguiente alta chocaría con UNIQUE);
 * - I-9: cada transferencia son dos filas out/in, misma cuenta no, mismo espacio, monto, fecha y estado;
 * - fechas reales (el GLOB del esquema deja pasar '2026-02-31');
 * - techo de volumen: la suma de montos de cada espacio cabe en un entero seguro.
 */
async function assertLedgerIntegrity(tx: SqlExecutor, workspaceIds: readonly Id[] | null): Promise<void> {
  const scope = (column: string) =>
    workspaceIds === null ? { sql: '1 = 1', params: [] as SqlValue[] } : {
      sql: `${column} IN (${workspaceIds.map(() => '?').join(', ')})`,
      params: [...workspaceIds] as SqlValue[],
    };
  const acc = scope('a.workspace_id');
  const seq = await tx.get<{ id: string }>(
    `SELECT a.id FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id WHERE ${acc.sql}
     GROUP BY a.id HAVING COUNT(t.id) <> COALESCE(MAX(t.seq), 0) OR a.next_seq <> COALESCE(MAX(t.seq), 0) + 1 LIMIT 1`,
    acc.params,
  );
  if (seq !== undefined) throw invalid('integrity', { problem: 'seq', accountId: seq.id });

  const t = scope('workspace_id');
  const transfer = await tx.get<{ g: string }>(
    `SELECT transfer_group_id AS g FROM transactions WHERE transfer_group_id IS NOT NULL AND ${t.sql}
     GROUP BY transfer_group_id
     HAVING COUNT(*) <> 2 OR COUNT(DISTINCT direction) <> 2 OR COUNT(DISTINCT account_id) <> 2
         OR COUNT(DISTINCT workspace_id) <> 1 OR COUNT(DISTINCT amount_minor) <> 1 OR COUNT(DISTINCT date) <> 1
         OR COUNT(DISTINCT status) <> 1 OR SUM(kind <> 'transfer') > 0
     LIMIT 1`,
    t.params,
  );
  if (transfer !== undefined) throw invalid('integrity', { problem: 'transfer', transferGroupId: transfer.g });
  // Un grupo de transferencia compartido con otro espacio (fuera del alcance) también es incoherente.
  const crossed = await tx.get<{ g: string }>(
    `SELECT a.transfer_group_id AS g FROM transactions a JOIN transactions b
       ON b.transfer_group_id = a.transfer_group_id AND b.workspace_id <> a.workspace_id
     WHERE a.transfer_group_id IS NOT NULL AND ${scope('a.workspace_id').sql} LIMIT 1`,
    scope('a.workspace_id').params,
  );
  if (crossed !== undefined) throw invalid('integrity', { problem: 'transfer', transferGroupId: crossed.g });

  const badDate = await tx.get<{ id: string }>(
    `SELECT id FROM transactions WHERE date(date) IS NOT date AND ${t.sql} LIMIT 1`,
    t.params,
  );
  if (badDate !== undefined) throw invalid('integrity', { problem: 'date', transactionId: badDate.id });
  const tv = scope('t.workspace_id');
  // CROSS JOIN fija el orden: cuando se comprueba un solo espacio se recorren solo sus movimientos, no toda la base.
  const badValueDate = await tx.get<{ id: string }>(
    `SELECT v.transaction_id AS id FROM transactions t CROSS JOIN transaction_field_values v ON v.transaction_id = t.id
     WHERE ${tv.sql} AND v.value_date IS NOT NULL AND date(v.value_date) IS NOT v.value_date LIMIT 1`,
    tv.params,
  );
  if (badValueDate !== undefined) throw invalid('integrity', { problem: 'date', transactionId: badValueDate.id });

  // Como tx_same_workspace y tfv_type_check_ins se saltan en modo mantenimiento, se comprueban aquí en bloque.
  const badWs = await tx.get<{ id: string }>(
    `SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id
     WHERE t.workspace_id IS NOT a.workspace_id AND ${scope('t.workspace_id').sql} LIMIT 1`,
    scope('t.workspace_id').params,
  );
  if (badWs !== undefined) throw invalid('integrity', { problem: 'workspace_mismatch', transactionId: badWs.id });
  const badTfv = await tx.get<{ id: string }>(
    `SELECT v.transaction_id AS id
     FROM transactions t
     CROSS JOIN transaction_field_values v ON v.transaction_id = t.id
     JOIN fields f ON f.id = v.field_id
     LEFT JOIN field_options o ON o.id = v.value_option_id
     WHERE ${tv.sql}
       AND CASE f.type
             WHEN 'text'   THEN v.value_text IS NULL
             WHEN 'number' THEN v.value_number IS NULL
             WHEN 'date'   THEN v.value_date IS NULL
             WHEN 'bool'   THEN v.value_bool IS NULL
             WHEN 'list'   THEN v.value_option_id IS NULL OR o.field_id IS NOT v.field_id
             ELSE 1 END
     LIMIT 1`,
    tv.params,
  );
  if (badTfv !== undefined) throw invalid('integrity', { problem: 'field_value_type_mismatch', transactionId: badTfv.id });

  // total() es flotante y no desborda: sirve de criba; la suma exacta se hace con BigInt solo si hace falta
  // (SUM() de un archivo manipulado podría desbordar los 64 bits y salir como SqlError).
  const suspects = await tx.all<{ w: string }>(
    `SELECT workspace_id AS w FROM transactions WHERE ${t.sql} GROUP BY workspace_id HAVING total(amount_minor) > ?`,
    [...t.params, MAX_MINOR * 0.99],
  );
  for (const { w } of suspects) {
    const rows = await tx.all<{ a: number }>('SELECT amount_minor AS a FROM transactions WHERE workspace_id = ?', [w]);
    let sum = 0n;
    for (const r of rows) sum += BigInt(r.a);
    if (sum > BigInt(MAX_MINOR)) throw invalid('integrity', { problem: 'volume', workspaceId: w });
  }
}

export async function leaveMaintenance(
  tx: SqlExecutor,
  workspaceIds: readonly Id[] | null,
  opts?: { foreignKeysDeferred?: boolean },
): Promise<void> {
  if (opts?.foreignKeysDeferred !== true) {
    const fk = await tx.all('PRAGMA foreign_key_check');
    if (fk.length > 0) throw invalid('foreign_keys', { violations: fk.slice(0, 5) });
  }
  await assertLedgerIntegrity(tx, workspaceIds);
  await tx.run("DELETE FROM settings WHERE scope_id = '' AND key = ?", [MAINTENANCE_KEY]);
}

/**
 * Filas por INSERT. Con triggers, SQLite abre y vuelca un subdiario por SENTENCIA, no por fila: de una en una,
 * 100 000 movimientos escribían gigas de temporales. Limitado por el tope de 32 766 parámetros de SQLite.
 */
const MAX_ROWS_PER_INSERT = 500;
const MAX_PARAMS_PER_INSERT = 30_000;

function flattenRows(rows: readonly SqlValue[][], from: number, count: number, cols: number): SqlValue[] {
  const out = new Array<SqlValue>(count * cols);
  let k = 0;
  for (let i = from; i < from + count; i++) {
    const r = rows[i]!;
    for (let j = 0; j < cols; j++) out[k++] = r[j]!;
  }
  return out;
}

export async function insertRows(tx: SqlExecutor, table: BackupTable, t: { columns: string[]; rows: SqlValue[][] }, photo: PhotoReader): Promise<void> {
  if (t.rows.length === 0) return;
  const known = COLUMNS[table] as readonly string[];
  for (const c of t.columns) if (!known.includes(c)) throw invalid('unknown_column', { table, column: c });
  const cols = t.columns.length;
  const row = `(${t.columns.map(() => '?').join(', ')})`;
  if (table === 'attachment_blobs') {
    await insertPhotos(tx, t, photo);
    return;
  }
  const perInsert = Math.max(1, Math.min(MAX_ROWS_PER_INSERT, Math.floor(MAX_PARAMS_PER_INSERT / cols)));
  const insert = (count: number) => `INSERT INTO ${table} (${t.columns.join(', ')}) VALUES ${Array(count).fill(row).join(', ')}`;
  const whole = t.rows.length - (t.rows.length % perInsert);
  const blocks: SqlValue[][] = [];
  for (let at = 0; at < whole; at += perInsert) blocks.push(flattenRows(t.rows, at, perInsert, cols));
  try {
    if (blocks.length > 0) await runManyInTrips(tx, insert(perInsert), blocks, Math.max(1, Math.floor(ROWS_PER_TRIP / perInsert)));
    if (whole < t.rows.length) await tx.run(insert(t.rows.length - whole), flattenRows(t.rows, whole, t.rows.length - whole, cols));
  } catch (e) {
    // Un trigger o una restricción rechaza una fila: el archivo no es coherente. Se informa como respaldo
    // inválido (con la causa) y la transacción entera hace ROLLBACK.
    const cause = isDomainError(e) ? e.code : e instanceof Error ? e.message : String(e);
    throw invalid('insert', { table, cause });
  }
}

/** De una en una: juntas no caben en la memoria de un teléfono. La misma foto puede estar ya en otro espacio. */
async function insertPhotos(tx: SqlExecutor, t: { columns: string[]; rows: SqlValue[][] }, photo: PhotoReader): Promise<void> {
  const shaAt = col(t, 'sha256');
  for (const r of t.rows) {
    const sha = String(cell(r, shaAt));
    if ((await tx.get('SELECT 1 AS ok FROM attachment_blobs WHERE sha256 = ?', [sha])) !== undefined) continue;
    await tx.run('INSERT INTO attachment_blobs (sha256, bytes) VALUES (?, ?)', [sha, await photo(sha)]);
  }
}

/** Quita filas de ajustes sys.* y auth.* que un archivo manipulado pudiera traer (nunca se exportan). */
function withoutSys(t: { columns: string[]; rows: SqlValue[][] }): { columns: string[]; rows: SqlValue[][] } {
  const at = col(t, 'key');
  return { columns: t.columns, rows: t.rows.filter((r) => !isLocalOnlySetting(String(cell(r, at)))) };
}

// ── Reasignación de ids (importar un espacio) ─────────────────────────────────────────

const ID_COLUMNS: Record<BackupTable, readonly string[]> = {
  workspaces: ['id'],
  accounts: ['id', 'workspace_id'],
  batches: ['id', 'workspace_id', 'account_id'],
  fields: ['id', 'workspace_id'],
  field_options: ['id', 'field_id', 'merged_into_id'],
  transactions: ['id', 'workspace_id', 'account_id', 'batch_id', 'transfer_group_id'],
  transaction_field_values: ['transaction_id', 'field_id', 'value_option_id'],
  saved_views: ['id', 'workspace_id'],
  audit_log: ['id', 'workspace_id', 'entity_id', 'account_id', 'batch_id'],
  audit_log_changes: ['action_id', 'entity_id', 'path'],
  settings: ['scope_id'],
  debts: ['id', 'workspace_id', 'contact_option_id'],
  debt_entries: ['id', 'debt_id', 'transaction_id', 'category_option_id'],
  schedules: ['id', 'workspace_id', 'account_id', 'to_account_id', 'debt_id'],
  schedule_field_values: ['schedule_id', 'field_id', 'value_option_id'],
  schedule_occurrences: ['schedule_id', 'transaction_id'],
  audit_chain: [],
  audit_seals: [],
  period_closings: ['id', 'workspace_id'],
  cash_counts: ['id', 'workspace_id', 'account_id', 'adjustment_transaction_id'],
  signal_reviews: ['id', 'workspace_id', 'signal_key'],
  verification_codes: [],
  contacts: ['option_id', 'workspace_id'],
  taxes: ['id', 'workspace_id'],
  transaction_taxes: ['transaction_id', 'tax_id'],
  invoices: ['id', 'workspace_id', 'contact_option_id', 'category_option_id', 'quote_id', 'debt_entry_id', 'related_invoice_id'],
  invoice_lines: ['invoice_id', 'tax_id'],
  invoice_payments: ['invoice_id', 'debt_entry_id'],
  statements: ['id', 'workspace_id', 'account_id'],
  statement_lines: ['id', 'statement_id'],
  statement_items: ['transaction_id', 'statement_id', 'line_id'],
  ledger_accounts: ['id', 'workspace_id'],
  ledger_links: ['workspace_id', 'source_id', 'ledger_account_id'],
  journal_entries: ['id', 'workspace_id'],
  journal_lines: ['entry_id', 'ledger_account_id'],
  budget_lines: ['id', 'workspace_id', 'option_id'],
  goals: ['id', 'workspace_id', 'account_id'],
  goal_moves: ['id', 'goal_id'],
  attachment_blobs: [],
  attachments: ['id', 'workspace_id', 'transaction_id'],
  transaction_groups: ['transaction_id', 'group_id'],
  option_taxes: ['option_id', 'tax_id'],
  option_fiscal: ['option_id'],
  debt_entry_taxes: ['debt_entry_id', 'tax_id'],
  fiscal_profiles: ['workspace_id'],
  vouchers: ['id', 'workspace_id', 'contact_option_id'],
  voucher_links: ['id', 'voucher_id', 'transaction_id', 'debt_entry_id', 'invoice_id'],
  fiscal_sequences: ['workspace_id'],
  filings: ['id', 'workspace_id'],
  questions: ['id', 'workspace_id'],
  question_items: ['question_id', 'transaction_id'],
  ledger_notes: ['ledger_account_id'],
  subscriptions: ['schedule_id'],
  card_terms: ['account_id'],
  sans: ['id', 'workspace_id', 'account_id', 'holder_option_id'],
  san_members: ['san_id'],
  san_payments: ['san_id'],
};
const JSON_COLUMNS: Record<BackupTable, readonly string[]> = {
  workspaces: [],
  accounts: [],
  batches: ['meta'],
  fields: [],
  field_options: [],
  transactions: [],
  transaction_field_values: [],
  saved_views: ['recipe'],
  audit_log: ['params', 'meta'],
  audit_log_changes: ['old_value', 'new_value'],
  settings: ['value'],
  debts: [],
  debt_entries: [],
  schedules: [],
  schedule_field_values: [],
  schedule_occurrences: [],
  audit_chain: [],
  audit_seals: [],
  period_closings: ['snapshot'],
  cash_counts: [],
  signal_reviews: [],
  verification_codes: [],
  contacts: [],
  taxes: [],
  transaction_taxes: [],
  invoices: [],
  invoice_lines: [],
  invoice_payments: [],
  statements: [],
  statement_lines: [],
  statement_items: [],
  ledger_accounts: [],
  ledger_links: [],
  journal_entries: [],
  journal_lines: [],
  budget_lines: [],
  goals: [],
  goal_moves: [],
  attachment_blobs: [],
  attachments: [],
  transaction_groups: [],
  option_taxes: [],
  option_fiscal: [],
  debt_entry_taxes: [],
  fiscal_profiles: ['details'],
  vouchers: ['details'],
  voucher_links: [],
  fiscal_sequences: [],
  filings: ['figures'],
  questions: [],
  question_items: [],
  ledger_notes: [],
  subscriptions: [],
  card_terms: [],
  sans: [],
  san_members: [],
  san_payments: [],
};

function createRemapper(map: ReadonlyMap<string, string>) {
  const str = (s: string): string => {
    const direct = map.get(s);
    if (direct !== undefined) return direct;
    // Claves compuestas: 'field:<id>' (historial), '<regla>:<id>:…' (señales), '<cuenta>|<tipo>|…' (suscripciones descartadas).
    return /[:|]/.test(s) ? s.split(/([:|])/).map((part) => map.get(part) ?? part).join('') : s;
  };
  const deep = (v: unknown): unknown => {
    if (typeof v === 'string') return str(v);
    if (Array.isArray(v)) return v.map(deep);
    if (isRecord(v)) {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v)) out[str(k)] = deep(val);
      return out;
    }
    return v;
  };
  const json = (v: SqlValue): SqlValue => {
    if (typeof v !== 'string') return v;
    try {
      return JSON.stringify(deep(JSON.parse(v)));
    } catch {
      return v;
    }
  };
  return { str, json };
}

/** Deja en pausa los fijos automáticos en marcha de unas filas aún sin insertar. Devuelve cuáles. */
function pauseAutomatic(t: { columns: string[]; rows: SqlValue[][] }, now: Timestamp): string[] {
  const [id, mode, paused, ended, updated] = ['id', 'mode', 'paused_at', 'ended_at', 'updated_at'].map((c) => col(t, c)) as [number, number, number, number, number];
  const running = t.rows.filter((r) => cell(r, mode) === 'auto' && cell(r, paused) === null && cell(r, ended) === null);
  for (const r of running) r[paused] = r[updated] = now;
  return running.map((r) => String(cell(r, id)));
}

/** Ajuste de un espacio que es una copia del libro de un cliente (services/reviews.ts). Es de este equipo: importar no lo trae. */
export const COPY_KEY = 'review.copy';

/**
 * Filas del espacio `ws` dentro de un respaldo (sea de todo o de un espacio). Con `chain`, también su cadena, sus
 * sellos y sus códigos: solo valen si entran con los mismos ids.
 */
export function rowsOfWorkspace(file: BackupFile, ws: Id, opts: { chain?: boolean } = {}): Record<BackupTable, { columns: string[]; rows: SqlValue[][] }> {
  const t = file.tables;
  const pick = (table: BackupTable, keep: (row: SqlValue[]) => boolean) => ({
    columns: [...t[table].columns],
    rows: t[table].rows.filter(keep).map((r) => [...r]),
  });
  const byWs = (table: BackupTable) => {
    const at = col(t[table], 'workspace_id');
    return pick(table, (r) => cell(r, at) === ws);
  };
  const idsOf = (x: { columns: string[]; rows: SqlValue[][] }, name = 'id') => {
    const at = col(x, name);
    return new Set(x.rows.map((r) => cell(r, at)));
  };
  const wsAt = col(t.workspaces, 'id');
  const workspaces = pick('workspaces', (r) => cell(r, wsAt) === ws);
  const fields = byWs('fields');
  const transactions = byWs('transactions');
  const audit = byWs('audit_log');
  const fieldIds = idsOf(fields);
  const txIds = idsOf(transactions);
  const actionIds = idsOf(audit);
  const optField = col(t.field_options, 'field_id');
  const tfvTx = col(t.transaction_field_values, 'transaction_id');
  const chAction = col(t.audit_log_changes, 'action_id');
  const debts = byWs('debts');
  const schedules = byWs('schedules');
  const debtIds = idsOf(debts);
  const scheduleIds = idsOf(schedules);
  const byParent = (table: BackupTable, column: string, ids: ReadonlySet<SqlValue>) => {
    const at = col(t[table], column);
    return pick(table, (r) => ids.has(cell(r, at)));
  };
  // Con ids nuevos cambia el contenido que se selló: ni la cadena ni los sellos ni los códigos del original
  // valen aquí. El libro importado estrena cadena con la acción que lo importa.
  const none = (table: BackupTable) => pick(table, () => false);
  const invoices = byWs('invoices');
  const statements = byWs('statements');
  const journal = byWs('journal_entries');
  const goals = byWs('goals');
  const attachments = byWs('attachments');
  const options = pick('field_options', (r) => fieldIds.has(cell(r, optField)));
  const optionIds = idsOf(options);
  const debtEntries = byParent('debt_entries', 'debt_id', debtIds);
  const ledgerAccounts = byWs('ledger_accounts');
  const vouchers = byWs('vouchers');
  const questions = byWs('questions');
  const chainScope = col(t.audit_chain, 'scope');
  const accounts = byWs('accounts');
  const sans = byWs('sans');
  const setScope = col(t.settings, 'scope_id');
  const setKey = col(t.settings, 'key');
  return {
    workspaces,
    accounts,
    batches: byWs('batches'),
    fields,
    field_options: options,
    transactions,
    transaction_field_values: pick('transaction_field_values', (r) => txIds.has(cell(r, tfvTx))),
    saved_views: byWs('saved_views'),
    audit_log: audit,
    audit_log_changes: pick('audit_log_changes', (r) => actionIds.has(cell(r, chAction))),
    settings: pick('settings', (r) => cell(r, setScope) === ws && !isLocalOnlySetting(String(cell(r, setKey))) && cell(r, setKey) !== COPY_KEY),
    debts,
    debt_entries: debtEntries,
    schedules,
    schedule_field_values: byParent('schedule_field_values', 'schedule_id', scheduleIds),
    schedule_occurrences: byParent('schedule_occurrences', 'schedule_id', scheduleIds),
    audit_chain: opts.chain ? pick('audit_chain', (r) => cell(r, chainScope) === ws) : none('audit_chain'),
    audit_seals: opts.chain ? byParent('audit_seals', 'action_id', actionIds) : none('audit_seals'),
    period_closings: byWs('period_closings'),
    cash_counts: byWs('cash_counts'),
    signal_reviews: byWs('signal_reviews'),
    verification_codes: opts.chain ? byWs('verification_codes') : none('verification_codes'),
    contacts: byWs('contacts'),
    taxes: byWs('taxes'),
    transaction_taxes: byParent('transaction_taxes', 'transaction_id', txIds),
    invoices,
    invoice_lines: byParent('invoice_lines', 'invoice_id', idsOf(invoices)),
    invoice_payments: byParent('invoice_payments', 'invoice_id', idsOf(invoices)),
    statements,
    statement_lines: byParent('statement_lines', 'statement_id', idsOf(statements)),
    statement_items: byParent('statement_items', 'statement_id', idsOf(statements)),
    ledger_accounts: ledgerAccounts,
    ledger_links: byWs('ledger_links'),
    journal_entries: journal,
    journal_lines: byParent('journal_lines', 'entry_id', idsOf(journal)),
    budget_lines: byWs('budget_lines'),
    goals,
    goal_moves: byParent('goal_moves', 'goal_id', idsOf(goals)),
    attachment_blobs: byParent('attachment_blobs', 'sha256', idsOf(attachments, 'sha256')),
    attachments,
    transaction_groups: byParent('transaction_groups', 'transaction_id', txIds),
    option_taxes: byParent('option_taxes', 'option_id', optionIds),
    option_fiscal: byParent('option_fiscal', 'option_id', optionIds),
    debt_entry_taxes: byParent('debt_entry_taxes', 'debt_entry_id', idsOf(debtEntries)),
    fiscal_profiles: byWs('fiscal_profiles'),
    vouchers,
    voucher_links: byParent('voucher_links', 'voucher_id', idsOf(vouchers)),
    fiscal_sequences: byWs('fiscal_sequences'),
    filings: byWs('filings'),
    questions,
    question_items: byParent('question_items', 'question_id', idsOf(questions)),
    ledger_notes: byParent('ledger_notes', 'ledger_account_id', idsOf(ledgerAccounts)),
    subscriptions: byParent('subscriptions', 'schedule_id', scheduleIds),
    card_terms: byParent('card_terms', 'account_id', idsOf(accounts)),
    sans,
    san_members: byParent('san_members', 'san_id', idsOf(sans)),
    san_payments: byParent('san_payments', 'san_id', idsOf(sans)),
  };
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createBackupService(deps: CoreDeps, options: BackupServiceOptions = {}): BackupService {
  const appVersion = options.appVersion ?? APP_VERSION;
  const upgraders = options.upgraders ?? SCHEMA_UPGRADERS;
  const store = options.copies ?? createMemoryCopyStore();

  async function currentSchema(): Promise<number> {
    if (options.schemaVersion !== undefined) return options.schemaVersion;
    const row = await deps.driver.get<{ user_version: number }>('PRAGMA user_version');
    return Number(row?.user_version ?? 0);
  }

  /** Del archivo elegido al JSON del libro y, en el formato 2, al ZIP de donde salen sus fotos. */
  async function unpack(input: BackupInput, key: BackupKey | undefined, info: PartialInfo): Promise<{ raw: unknown; zip: ZipReader | null }> {
    let text = input;
    if (typeof text !== 'string') {
      let source: ByteSource = blobSource(text);
      const sealed = await readSealedHeader(source);
      if (sealed !== null) {
        info.encrypted = true;
        if (key === undefined) throw new DomainError('password_required');
        source = await openSealed(source, sealed, key);
      }
      if (isZip(await source.read(0, Math.min(ZIP_MARK.length, source.size)))) {
        const zip = await openZip(source, { accept: (name) => ARCHIVE_NAME.test(name), maxEntries: MAX_ENTRIES });
        if ((zip.entries.get(BOOK)?.size ?? 0) > MAX_BOOK_BYTES) throw invalid('size');
        return { raw: parseBook(utf8(await zip.read(BOOK))), zip };
      }
      if (sealed !== null) throw invalid('format');
      if (text.size > MAX_BOOK_BYTES) throw invalid('size');
      text = await text.text();
    }
    const raw = parseBook(text);
    if (!isRecord(raw) || raw['format'] !== 'cuadra-encrypted') return { raw, zip: null };
    info.encrypted = true;
    if (!isEncryptedEnvelope(raw)) throw invalid('envelope_shape');
    if (key === undefined) throw new DomainError('password_required');
    return { raw: parseBook(await decryptText(key, raw)), zip: null };
  }

  /**
   * Abre un respaldo: descifra si hace falta, valida forma, checksum, fotos que trae y versión, y lo sube a la actual.
   * El contenido de cada foto se contrasta al pedirla (`checkPhotos` las pide todas).
   */
  async function load(input: BackupInput, key: BackupKey | undefined, info: PartialInfo): Promise<OpenBackup & { needsUpgrade: boolean }> {
    const { raw, zip } = await unpack(input, key === '' ? undefined : key, info);
    const declared = validateShape(raw, info);
    if (zip !== null && info.formatVersion < 2) throw invalid('format_version');
    if ((await computeChecksum(declared.tables)) !== declared.checksum) throw new DomainError('backup_checksum');
    const bytesOf = photoSource(declared, info.formatVersion, zip);
    const current = await currentSchema();
    if (declared.schemaVersion > current) {
      throw new DomainError('backup_from_newer_version', { schemaVersion: declared.schemaVersion, current });
    }
    const needsUpgrade = declared.schemaVersion < current || info.formatVersion < CURRENT_FORMAT_VERSION;
    const file = upgradeBackup(upgradeFormat(declared as unknown as Record<string, unknown>) as unknown as BackupFile, current, upgraders);
    return {
      file,
      needsUpgrade,
      async photo(sha256) {
        const bytes = await bytesOf(sha256);
        // Su nombre es su sha-256: si no coincide, el archivo está dañado o manipulado.
        if (bytes === null || (await digestHex(bytes)) !== sha256) throw invalid('attachment', { sha256 });
        return bytes;
      },
    };
  }

  /** Lee todas las fotos, de una en una, y comprueba que son las que el libro dice. */
  async function checkPhotos({ file, photo }: OpenBackup): Promise<void> {
    const t = file.tables.attachment_blobs;
    for (const r of t.rows) await photo(String(cell(r, col(t, 'sha256'))));
  }

  const freshInfo = (): PartialInfo => ({
    encrypted: false,
    formatVersion: 0,
    schemaVersion: 0,
    appVersion: '',
    createdAt: '',
    scope: 'all',
  });

  interface Written {
    blob: Blob;
    checksum: string;
    createdAt: Timestamp;
    counts: Record<BackupTable, number>;
    /** Nombre del espacio, si el respaldo es de uno. */
    name: string;
  }

  /** Escribe el archivo. Las tablas salen de una sola transacción; las fotos después, una a una: su contenido no cambia nunca. */
  async function write(scope: BackupScope, key: BackupKey | undefined): Promise<Written> {
    const tables = await readTx(deps, async (tx) => {
      if (scope.scope === 'workspace') {
        const ws = await tx.get('SELECT id FROM workspaces WHERE id = ?', [scope.workspaceId]);
        if (ws === undefined) throw new DomainError('not_found', { entity: 'workspace', id: scope.workspaceId });
      }
      return readTables(tx, scope);
    });
    const at = deps.clock.now();
    const createdAt = at.toISOString();
    const counts = {} as Record<BackupTable, number>;
    for (const table of BACKUP_TABLES) counts[table] = tables[table].rows.length;
    const ids = tables.workspaces.rows.map((r) => String(cell(r, col(tables.workspaces, 'id'))));
    const name = scope.scope === 'workspace' ? String(cell(tables.workspaces.rows[0] ?? [], col(tables.workspaces, 'name')) ?? '') : '';
    const photos = tables.attachment_blobs.rows.map((r) => String(r[0]));
    const body = tablesBytes(tables);
    const checksum = await digestHex(body);
    const head: Omit<BackupFile, 'tables'> = {
      format: 'cuadra-backup', formatVersion: CURRENT_FORMAT_VERSION, schemaVersion: await currentSchema(), appVersion, createdAt,
      scope: scope.scope, workspaceIds: ids, checksum, counts,
    };

    const out = blobSink();
    const sealer = key === undefined ? null : await createSealer(key, out.write, options.encryption);
    const zip = createZipWriter(sealer === null ? out.write : sealer.write, at);
    const encoder = new TextEncoder();
    // Las tablas se escriben con los mismos bytes con los que se calculó su checksum.
    await zip.add(BOOK, [encoder.encode(`${JSON.stringify(head).slice(0, -1)},"tables":`), body, encoder.encode('}')]);
    for (const sha256 of photos) {
      const row = await deps.driver.get<{ bytes: Uint8Array }>('SELECT bytes FROM attachment_blobs WHERE sha256 = ?', [sha256]);
      if (row === undefined) throw invalid('verify', { sha256 }); // borraron su espacio mientras se escribía
      await zip.add(`fotos/${sha256}.${photoExtension(row.bytes)}`, [row.bytes]);
    }
    await zip.finish();
    await sealer?.finish();
    return { blob: out.blob(key === undefined ? 'application/zip' : 'application/octet-stream'), checksum, createdAt, counts, name };
  }

  /** Lectura de comprobación: lo guardado se vuelve a abrir entero y debe dar lo mismo que se escribió. */
  async function verify(blob: Blob, key: BackupKey | undefined, written: Written): Promise<void> {
    const back = await load(blob, key, freshInfo());
    await checkPhotos(back);
    if (back.file.checksum !== written.checksum || BACKUP_TABLES.some((t) => back.file.counts[t] !== written.counts[t])) throw invalid('verify');
  }

  async function exportBackup(opts: BackupScope & { password?: BackupKey }): Promise<BackupExport> {
    const scope: BackupScope = opts.scope === 'all' ? { scope: 'all' } : { scope: 'workspace', workspaceId: opts.workspaceId, photos: opts.photos !== false };
    // La misma clave para escribir y para comprobar: derivarla es lento a propósito.
    const key = opts.password === undefined || opts.password === '' ? undefined : keyOf(opts.password);
    const written = await write(scope, key);
    await verify(written.blob, key, written);
    // Un respaldo cifrado no deja el nombre del cliente a la vista en el nombre del archivo.
    const name = key === undefined ? slug(written.name) : '';
    return {
      blob: written.blob,
      bytes: written.blob.size,
      encrypted: key !== undefined,
      verified: true,
      createdAt: written.createdAt,
      counts: written.counts,
      suggestedName: `cuadra${name === '' ? '' : `-${name}`}-${deps.clock.today()}.${key === undefined ? 'cuadra.zip' : 'cuadra'}`,
    };
  }

  /**
   * La 0.1 guardaba la copia previa dentro del propio libro, en `settings`: pesa, frena cada escritura y se pierde con
   * él. Pasa a las demás la primera vez que se ve. Sin un sitio que dure se queda donde está.
   */
  async function adoptOldCopy(): Promise<void> {
    if (options.copies === undefined) return;
    const row = await deps.driver.get<{ value: string }>("SELECT value FROM settings WHERE scope_id = '' AND key = ?", [OLD_COPY_KEY]);
    if (row === undefined) return;
    const old = JSON.parse(row.value) as { createdAt: Timestamp; backup: BackupFile };
    const file = new Blob([JSON.stringify(old.backup)], { type: 'application/json' });
    await store.save({ id: deps.ids.next(), createdAt: old.createdAt, reason: 'restore', bytes: file.size, workspaces: old.backup.counts.workspaces, transactions: old.backup.counts.transactions }, file);
    await deps.driver.run("DELETE FROM settings WHERE scope_id = '' AND key = ?", [OLD_COPY_KEY]);
  }

  async function copyBefore(reason: CopyReason): Promise<{ copy: SafetyCopy; settle(): Promise<void> }> {
    try {
      await adoptOldCopy();
      const written = await write({ scope: 'all' }, undefined);
      const copy: SafetyCopy = {
        id: deps.ids.next(), createdAt: written.createdAt, reason, bytes: written.blob.size,
        workspaces: written.counts.workspaces, transactions: written.counts.transactions,
      };
      await store.save(copy, written.blob);
      try {
        // Se relee la guardada, no la que está en memoria: es la que habrá que abrir si algo sale mal.
        await verify(await store.open(copy.id), undefined, written);
      } catch (error) {
        await store.remove(copy.id).catch(() => undefined);
        throw error;
      }
      return { copy, settle: () => rotateCopies(store).catch(() => undefined) };
    } catch (error) {
      throw new DomainError('copy_failed', { cause: isDomainError(error) ? error.code : error instanceof Error ? error.message : String(error) });
    }
  }

  async function replaceAll({ file, photo, needsUpgrade }: OpenBackup & { needsUpgrade: boolean }): Promise<Restored> {
    if (file.scope !== 'all') throw invalid('scope_workspace');
    const { copy, settle } = await copyBefore('restore'); // ANTES de tocar nada
    const counts = { workspaces: file.counts.workspaces, transactions: file.counts.transactions };
    await mutate(deps, null, 'backup.restore', async (ctx) => {
      await enterMaintenance(ctx.tx, ctx.clock.now().toISOString());
      await ctx.tx.run('DELETE FROM sys_unsealed');
      for (const table of [...BACKUP_TABLES].reverse()) {
        await ctx.tx.run(table === 'settings' ? `DELETE FROM settings WHERE ${LOCAL_ONLY_SQL}` : `DELETE FROM ${table}`);
      }
      for (const table of BACKUP_TABLES) {
        await insertRows(ctx.tx, table, table === 'settings' ? withoutSys(file.tables.settings) : file.tables[table], photo);
      }
      await leaveMaintenance(ctx.tx, null);
      // Este libro es otro: los ejemplos que venían en camino ya no van en él.
      await ctx.tx.run("DELETE FROM settings WHERE scope_id = '' AND key = ?", [DEMO_PENDING_KEY]);
      await ctx.audit.record(ctx.tx, {
        workspaceId: null,
        action: 'backup_restore',
        entityType: 'installation',
        entityId: null,
        accountId: null,
        batchId: null,
        message: 'audit.backup.restore',
        params: { ...counts, backupCreatedAt: file.createdAt, appVersion: file.appVersion, copyId: copy.id },
        changes: [],
      });
      ctx.touch(...TABLE_NAMES);
    });
    await settle();
    // Un respaldo de antes de la cadena la estrena ya, no con lo primero que se anote.
    if (needsUpgrade) await ensureSealed(deps);
    return { ...counts, copy };
  }

  return {
    export: exportBackup,
    copyBefore,

    async read(input, opts = {}) {
      const { file, photo } = await load(input, opts.password, freshInfo());
      return { file, photo };
    },

    async markVerified(at) {
      const value = at ?? deps.clock.now().toISOString();
      await mutate(deps, null, 'backup.markVerified', async (ctx) => {
        await ctx.tx.run(
          `INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'backup.lastVerifiedAt', ?, ?)
           ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          [JSON.stringify(value), ctx.clock.now().toISOString()],
        );
        ctx.touch('settings');
      });
    },

    async inspect(input, opts = {}) {
      const info = freshInfo();
      try {
        const open = await load(input, opts.password === undefined || opts.password === '' ? undefined : keyOf(opts.password), info);
        await checkPhotos(open);
        const { file, needsUpgrade } = open;
        const t = file.tables;
        const txWs = col(t.transactions, 'workspace_id');
        const accWs = col(t.accounts, 'workspace_id');
        const idAt = col(t.workspaces, 'id');
        const nameAt = col(t.workspaces, 'name');
        const countBy = (rows: SqlValue[][], at: number) => {
          const m = new Map<SqlValue, number>();
          for (const r of rows) m.set(cell(r, at), (m.get(cell(r, at)) ?? 0) + 1);
          return m;
        };
        const txCount = countBy(t.transactions.rows, txWs);
        const accCount = countBy(t.accounts.rows, accWs);
        return {
          ok: true,
          encrypted: info.encrypted,
          formatVersion: info.formatVersion,
          schemaVersion: info.schemaVersion,
          appVersion: file.appVersion,
          createdAt: file.createdAt,
          scope: file.scope,
          workspaces: t.workspaces.rows.map((r) => {
            const id = String(cell(r, idAt));
            return { id, name: String(cell(r, nameAt)), transactions: txCount.get(id) ?? 0, accounts: accCount.get(id) ?? 0 };
          }),
          counts: { ...file.counts },
          needsUpgrade,
        };
      } catch (e) {
        if (!(e instanceof DomainError) && !isDomainError(e)) throw e;
        return {
          ok: false,
          error: (e as DomainError).code,
          ...info,
          workspaces: [],
          counts: {},
          needsUpgrade: false,
        };
      }
    },

    async restoreAll(input, opts) {
      if (opts?.confirm !== true) throw new DomainError('confirmation_mismatch');
      return replaceAll(await load(input, opts.password, freshInfo()));
    },

    async copies() {
      await adoptOldCopy().catch(() => undefined); // si no cabe, sigue donde estaba
      return store.list();
    },
    copyFile: (id) => store.open(id),
    async restoreCopy(id, opts) {
      if (opts?.confirm !== true) throw new DomainError('confirmation_mismatch');
      return replaceAll(await load(await store.open(id), undefined, freshInfo()));
    },
    deleteCopy: (id) => store.remove(id),

    async importWorkspace(input, sourceWorkspaceId, opts = {}) {
      const { file, photo } = await load(input, opts.password, freshInfo());
      const rows = rowsOfWorkspace(file, sourceWorkspaceId);
      const source = rows.workspaces.rows[0];
      if (source === undefined) throw new DomainError('not_found', { entity: 'workspace', id: sourceWorkspaceId });
      // La cadena del original se queda en el archivo: aquí consta con qué hash acababa y si cuadraba. No impide
      // importar (puede ser justo lo que se quiere mirar).
      const chain = await verifyTables(file.tables, sourceWorkspaceId, () => new Promise((resolve) => setTimeout(resolve, 0)));

      // Mapa idViejo → idNuevo. Se generan en el orden de los ids viejos para conservar el orden temporal
      // de los uuidv7 (el historial se ordena por id).
      const old = new Set<string>();
      for (const table of BACKUP_TABLES) {
        const t = rows[table];
        for (const name of ['id', 'transfer_group_id', 'group_id']) {
          const at = col(t, name);
          if (at < 0 || (table === 'settings' && name === 'id')) continue;
          for (const r of t.rows) {
            const v = cell(r, at);
            if (typeof v === 'string') old.add(v);
          }
        }
      }
      const map = new Map<string, string>();
      for (const id of [...old].sort()) map.set(id, deps.ids.next());
      const remap = createRemapper(map);
      for (const table of BACKUP_TABLES) {
        const t = rows[table];
        const idCols = ID_COLUMNS[table].map((c) => col(t, c)).filter((i) => i >= 0);
        const jsonCols = JSON_COLUMNS[table].map((c) => col(t, c)).filter((i) => i >= 0);
        for (const r of t.rows) {
          for (const i of idCols) {
            const v = r[i];
            if (typeof v === 'string') r[i] = remap.str(v);
          }
          for (const i of jsonCols) r[i] = remap.json(r[i] ?? null);
        }
      }
      const newId = map.get(sourceWorkspaceId) as string;
      const ws = rows.workspaces;
      const nameAt = col(ws, 'name');
      const sourceName = String(cell(source, nameAt));

      const m = await mutate(deps, newId, 'backup.importWorkspace', async (ctx) => {
        const now = ctx.clock.now().toISOString();
        const existing = await ctx.tx.all<{ name: string }>('SELECT name FROM workspaces');
        const taken = new Set(existing.map((e) => normalizeSearch(e.name)));
        let name = opts.rename?.trim() ?? '';
        if (name === '') {
          name = sourceName;
          for (let n = 2; taken.has(normalizeSearch(name)); n++) name = `${sourceName} (${n})`;
        }
        const maxOrder = await ctx.tx.get<{ m: number | null }>('SELECT MAX(sort_order) AS m FROM workspaces');
        const row = ws.rows[0] as SqlValue[];
        row[nameAt] = name;
        const orderAt = col(ws, 'sort_order');
        if (orderAt >= 0) row[orderAt] = Number(maxOrder?.m ?? -1) + 1;
        const updatedAt = col(ws, 'updated_at');
        if (updatedAt >= 0) row[updatedAt] = now;

        // Es una copia: si sus fijos automáticos siguieran en marcha, anotaría sola y se apartaría del libro original.
        const paused = pauseAutomatic(rows.schedules, now);
        await enterMaintenance(ctx.tx, now);
        for (const table of BACKUP_TABLES) await insertRows(ctx.tx, table, rows[table], photo);
        await leaveMaintenance(ctx.tx, [newId]);
        if (paused.length > 0) ctx.warn({ code: 'schedules_paused', count: paused.length });
        await ctx.audit.record(ctx.tx, {
          workspaceId: newId,
          action: 'workspace_import',
          entityType: 'workspace',
          entityId: newId,
          accountId: null,
          batchId: null,
          message: paused.length === 0 ? 'audit.workspace.import' : 'audit.workspace.import_paused',
          params: {
            name,
            sourceName,
            accounts: rows.accounts.rows.length,
            transactions: rows.transactions.rows.length,
            backupCreatedAt: file.createdAt,
            sourceChainPos: chain?.pos ?? 0,
            sourceChainHash: chain?.hash ?? null,
            sourceChainOk: chain?.ok ?? null, // null: el respaldo no traía cadena
          },
          changes: paused.map((id) => ({ entityId: id, path: 'paused_at', old: null, new: now })),
        });
        ctx.touch(...TABLE_NAMES);
        const created = await ctx.tx.get<WorkspaceRecord>('SELECT * FROM workspaces WHERE id = ?', [newId]);
        return toWorkspace(created as WorkspaceRecord);
      });
      return m;
    },
  };
}
