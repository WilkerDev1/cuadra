// Upgraders de respaldos (ARCHITECTURE.md 3.7). Un respaldo hecho con una versión de esquema anterior se
// lleva a la actual EN MEMORIA, antes de insertar nada, aplicando en cadena un upgrader por cada migración
// (n → n+1). La cadena no admite huecos: una migración que no cambia la forma de las tablas respaldadas
// (índices, triggers) registra uno que devuelve el archivo tal cual.
//
// Además, el sobre (formatVersion) se normaliza con FORMAT_UPGRADERS.
import { DomainError } from '../../errors';
import type { SqlValue } from '../../ports';
import { COLUMNS } from '../../sql/rows';
import type { BackupFile, BackupTable } from '../backup';

/** Lleva un respaldo de `from` a `to` (= from + 1). Puede mutar la copia que recibe y devolverla. */
export interface BackupUpgrader {
  from: number;
  to: number;
  upgrade(file: BackupFile): BackupFile;
}

/** Normaliza el sobre de una versión antigua de formato a la siguiente. Devuelve otro objeto: no toca el que recibe. */
export interface FormatUpgrader {
  from: number;
  to: number;
  upgrade(raw: Record<string, unknown>): Record<string, unknown>;
}

const SCHEMA_2_TABLES = [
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
] as const satisfies readonly BackupTable[];

const SCHEMA_4_TABLES = [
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
] as const satisfies readonly BackupTable[];

const SCHEMA_5_TABLES = [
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
] as const satisfies readonly BackupTable[];

const SCHEMA_6_TABLES = ['subscriptions', 'card_terms', 'sans', 'san_members', 'san_payments'] as const satisfies readonly BackupTable[];

/** Versión actual del sobre del respaldo. */
export const CURRENT_FORMAT_VERSION = 2;

/** Un upgrader por migración a partir de la 002. */
export const SCHEMA_UPGRADERS: readonly BackupUpgrader[] = [
  {
    // 002 solo añade tablas. Sin cadena: el libro la estrena con la siguiente acción (core/integrity).
    from: 1,
    to: 2,
    upgrade(file) {
      for (const table of SCHEMA_2_TABLES) file.tables[table] = { columns: [...COLUMNS[table]], rows: [] };
      return file;
    },
  },
  // 003 solo cambia índices.
  { from: 2, to: 3, upgrade: (file) => file },
  {
    // 004 añade tablas y dos columnas que admiten NULL.
    from: 3,
    to: 4,
    upgrade(file) {
      addColumn(file, 'debts', 'contact_option_id', null);
      addColumn(file, 'debt_entries', 'category_option_id', null);
      for (const table of SCHEMA_4_TABLES) file.tables[table] = { columns: [...COLUMNS[table]], rows: [] };
      return file;
    },
  },
  {
    // 005 da fecha a los enlaces contables y vigencia a los impuestos. Lo que había vale desde siempre.
    from: 4,
    to: 5,
    upgrade(file) {
      addColumn(file, 'ledger_links', 'from_date', '1000-01-01');
      addColumn(file, 'taxes', 'valid_from', null);
      addColumn(file, 'taxes', 'valid_to', null);
      addColumn(file, 'invoices', 'related_invoice_id', null);
      for (const table of SCHEMA_5_TABLES) file.tables[table] = { columns: [...COLUMNS[table]], rows: [] };
      return file;
    },
  },
  {
    // 006 añade tablas y una marca a las cuentas que guardan un san. Ninguna de las que había lo hace.
    from: 5,
    to: 6,
    upgrade(file) {
      addColumn(file, 'accounts', 'held_for', null);
      for (const table of SCHEMA_6_TABLES) file.tables[table] = { columns: [...COLUMNS[table]], rows: [] };
      return file;
    },
  },
  // 007 solo cambia un índice.
  { from: 6, to: 7, upgrade: (file) => file },
  {
    // 008 da detalle al perfil fiscal y a los comprobantes, y cifras a lo presentado.
    from: 7,
    to: 8,
    upgrade(file) {
      addColumn(file, 'fiscal_profiles', 'details', '{}');
      addColumn(file, 'vouchers', 'details', '{}');
      addColumn(file, 'filings', 'figures', null);
      return file;
    },
  },
  // 009 solo cambia un disparador.
  { from: 8, to: 9, upgrade: (file) => file },
  // 010 solo reordena disparadores de mantenimiento.
  { from: 9, to: 10, upgrade: (file) => file },
  // 011 añade una tabla del aparato, que no viaja en el respaldo.
  { from: 10, to: 11, upgrade: (file) => file },
  { from: 11, to: 12, upgrade: (file) => file },
];

/** Upgraders del sobre. La versión 1 es la primera publicada. */
export const FORMAT_UPGRADERS: readonly FormatUpgrader[] = [
  {
    // En el 1 las fotos iban en base64 dentro de su tabla. En el 2 la tabla solo dice cuáles hay (quien abre el archivo
    // se queda antes con las que traía dentro).
    from: 1,
    to: 2,
    upgrade(raw) {
      const tables = raw['tables'] as Partial<BackupFile['tables']>;
      const photos = tables.attachment_blobs;
      if (photos === undefined) return { ...raw };
      const at = photos.columns.indexOf('sha256');
      return { ...raw, tables: { ...tables, attachment_blobs: { columns: ['sha256'], rows: photos.rows.map((r) => [r[at] ?? null]) } } };
    },
  },
];

function clone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * Aplica los upgraders de esquema necesarios para llevar `file` a `targetSchema`. No muta la entrada.
 * Falta un eslabón de la cadena → DomainError('backup_invalid'). Más nuevo que el destino →
 * DomainError('backup_from_newer_version').
 */
export function upgradeBackup(
  file: BackupFile,
  targetSchema: number,
  upgraders: readonly BackupUpgrader[] = SCHEMA_UPGRADERS,
): BackupFile {
  if (file.schemaVersion > targetSchema) {
    throw new DomainError('backup_from_newer_version', { schemaVersion: file.schemaVersion, current: targetSchema });
  }
  if (file.schemaVersion === targetSchema) return file; // lo normal, y copiar un libro entero cuesta
  let current = clone(file);
  while (current.schemaVersion < targetSchema) {
    const step = upgraders.find((u) => u.from === current.schemaVersion);
    if (step === undefined || step.to !== step.from + 1) {
      throw new DomainError('backup_invalid', { reason: 'missing_upgrader', from: current.schemaVersion });
    }
    current = step.upgrade(current);
    current.schemaVersion = step.to;
    for (const table of Object.keys(current.tables) as BackupTable[]) {
      current.counts[table] = current.tables[table]?.rows.length ?? 0;
    }
  }
  return current;
}

/** La versión de formato que dice tener un archivo, si esta versión de la app la entiende. */
export function declaredFormat(raw: Record<string, unknown>): number {
  const version = raw['formatVersion'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new DomainError('backup_invalid', { reason: 'format_version' });
  if (version > CURRENT_FORMAT_VERSION) throw new DomainError('backup_from_newer_version', { formatVersion: version, current: CURRENT_FORMAT_VERSION });
  return version;
}

/** Normaliza el sobre (formatVersion) hasta la versión actual. No muta la entrada. */
export function upgradeFormat(raw: Record<string, unknown>, upgraders: readonly FormatUpgrader[] = FORMAT_UPGRADERS): Record<string, unknown> {
  let current = raw;
  for (let version = declaredFormat(raw); version < CURRENT_FORMAT_VERSION; version++) {
    const step = upgraders.find((u) => u.from === version && u.to === version + 1);
    if (step === undefined) throw new DomainError('backup_invalid', { reason: 'missing_format_upgrader', from: version });
    current = { ...step.upgrade(current), formatVersion: step.to };
  }
  return current;
}

// ── Ayudas para escribir upgraders de una línea ──────────────────────────────────────────

/** Añade una columna con un valor por defecto (si no existe). */
export function addColumn(file: BackupFile, table: BackupTable, column: string, value: SqlValue): BackupFile {
  const t = file.tables[table];
  if (!t.columns.includes(column)) {
    t.columns.push(column);
    for (const row of t.rows) row.push(value);
  }
  return file;
}

/** Renombra una columna (si existe). */
export function renameColumn(file: BackupFile, table: BackupTable, from: string, to: string): BackupFile {
  const t = file.tables[table];
  const at = t.columns.indexOf(from);
  if (at >= 0) t.columns[at] = to;
  return file;
}

/** Quita una columna (si existe). */
export function dropColumn(file: BackupFile, table: BackupTable, column: string): BackupFile {
  const t = file.tables[table];
  const at = t.columns.indexOf(column);
  if (at >= 0) {
    t.columns.splice(at, 1);
    for (const row of t.rows) row.splice(at, 1);
  }
  return file;
}
