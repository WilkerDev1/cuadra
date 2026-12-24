// Ajustes de instalación y por espacio (ARCHITECTURE.md 3.5). Viven en `settings` como JSON; las claves
// `sys.*` son internas (modo mantenimiento) y este servicio no las expone. Cada clave tiene valor por
// defecto y validación de tipo, para que un valor raro no llegue nunca a la interfaz.
import { TEMPLATE_DESTINATIONS, type TemplateDestination } from '../../templates/schema';
import { isFiscalMonth } from '../books/fiscal';
import { DomainError } from '../errors';
import { Money } from '../money';
import { PAPER_MODES, type PaperMode } from '../paper-sum';
import type { StatementLayout } from '../statements/types';
import type { TaxInput } from '../tax-math';
import { parseProfile, PAY_CADENCES, type PayCadence, type Profile } from '../profile';
import { CALENDAR, isIsoDate, LAST_MONTH_START } from '../dates';
import type { FieldValues, Id, InvoiceKind, IsoDate, Minor, Timestamp } from '../types';
import { mutate, type CoreDeps, type UowCtx } from '../uow';

export interface SettingsMap {
  // claves conocidas y su tipo
  locale: string; // 'es-DO'
  theme: 'system' | 'light' | 'dark';
  'disclaimer.acceptedAt': Timestamp | null;
  'backup.lastVerifiedAt': Timestamp | null;
  'backup.reminderDays': number; // 30
  'workspace.lastOpened': Id | null;
  'demo.offered': boolean;
  /** Lo pospuesto que no es de ningún espacio (el respaldo). */
  'attention.snoozed': Record<string, IsoDate>;
  /** Avisos de este aparato: no viajan en el respaldo (backup.ts, `isLocalOnlySetting`). */
  'notices.enabled': boolean;
  /** Hora en punto del resumen, de 7 a 21. */
  'notices.hour': number;
  /** Escritorio: arrancar con el sistema para avisar también con Cuadra cerrada. */
  'notices.whenClosed': boolean;
  /** Ya se ofreció avisar, al anotar algo con fecha. No se vuelve a ofrecer. */
  'notices.asked': boolean;
  /** Montos con el teclado del sistema en vez del teclado propio (accesibilidad, lectores de pantalla). */
  'capture.systemKeyboard': boolean;
}
export interface WorkspaceSettingsMap {
  'capture.lastAccountId': Id | null;
  /** Con qué tipo abre Nuevo. `last`: el que más se anota últimamente. */
  'capture.kind': 'last' | 'income' | 'expense';
  /** Con qué cuenta abre Nuevo. null: la última que se usó. */
  'capture.accountId': Id | null;
  /** Campos sin los que no se guarda un movimiento nuevo. */
  'capture.required': Id[];
  /** El 0.20 % al pagar por transferencia. ask: se ofrece; on: ya viene marcado; off: no se ofrece. */
  'capture.transferTax': 'ask' | 'on' | 'off';
  /** Un lote a medio anotar. Se retoma donde se dejó y se vacía al guardarlo o descartarlo. */
  'capture.draft': CaptureDrafts;
  /** Columnas de «Anotar varios» que se quieren siempre, además de las de siempre. */
  'capture.columns': string[];
  'home.cards': string[]; // ids de HomeCardDef visibles y su orden; vacío: las de la plantilla
  'ledger.columns': Id[];
  /** Por cuenta: cómo se leyó su último estado de cuenta (3.12). Lo escribe `reconciliation.start`. */
  'reconciliation.accounts': Record<Id, StatementMemory>;
  /** Mes en que empieza el año fiscal, 1 a 12. */
  'books.fiscalYearStart': number;
  /** Destinos de la barra inferior del móvil; vacío: los de la plantilla. */
  'nav.bar': TemplateDestination[];
  /** Orden de los destinos en el riel, la barra y lo que queda detrás del nombre del espacio; vacío: el de siempre. */
  'nav.order': TemplateDestination[];
  /** Módulos puestos o quitados a mano. Sin valor, el de la plantilla. Cuáles existen lo dice `app/registry/modules`. */
  modules: Record<string, boolean>;
  /** Cuándo se ofreció cada módulo: se ofrece una sola vez. */
  'modules.offered': Record<string, Timestamp>;
  /** Suscripciones propuestas a las que se dijo que no (ScheduleSuggestion.key). */
  'subscriptions.dismissed': string[];
  /** Suscripciones que se dijo que se siguen usando, y qué día se dijo. */
  'subscriptions.kept': Record<Id, IsoDate>;
  /** ITBIS que la tarjeta retuvo cada mes ('YYYY-MM'), como lo dice la Oficina Virtual: casilla 27 del Anexo A del IT-1. */
  'taxes.cardWithheld': Record<string, Minor>;
  /** Fijos propuestos a los que se dijo que no (ScheduleSuggestion.key). */
  'schedules.dismissed': string[];
  /** Cómo se repartió la última vez, para proponerlo la siguiente. */
  'allocation.last': AllocationMemory;
  /** Cómo salió la última verificación del libro. La escribe la pantalla que verifica, al terminar. */
  'integrity.last': { checkedAt: Timestamp; problemCount: number } | null;
  /** Desde qué monto avisa una señal. 0: desde cualquiera. */
  'signals.minMinor': Minor;
  /** Pendientes pospuestos: clave del asunto (AttentionItem.key) y el día en que vuelve. */
  'attention.snoozed': Record<string, IsoDate>;
  /** Hasta cuándo se miró lo que hizo cada conexión (`app`: el asistente de dentro). Lo que entró solo después sigue en Pendientes. */
  'agent.seenAt': Record<string, Timestamp>;
  /** Este espacio no avisa ni suma en el icono de la app. */
  'attention.muted': boolean;
  /** Hasta cuánto es un gasto hormiga. null: el que sale de lo que gasta cada quien. */
  'smallSpend.capMinor': Minor | null;
  /** Lo que se contestó al empezar (core/profile). null: el espacio nació sin preguntas. */
  profile: Profile | null;
  /** De qué cobro a qué cobro se mira el dinero. */
  'period.unit': PayCadence;
  /** Día en que empieza el mes, 1 a 28 (core/dates PeriodRules). */
  'period.monthStart': number;
  /** 1: la semana empieza el lunes; 7: el domingo. */
  'period.weekStart': 1 | 7;
  /** Tareas del principio que ya no hay que enseñar (ProfileService.tasks). */
  'setup.done': string[];
  /** Esperar el doble sueldo en diciembre si hay un sueldo fijo. */
  'salary.bonus': boolean;
  /** Quién factura, como sale en el papel. Con perfil fiscal, el nombre legal y el RNC son los suyos (invoices.ts, `loadIssuer`). */
  'invoices.issuer': InvoiceIssuerSettings;
  /** Por qué número empieza cada documento cuando todavía no hay ninguno: quien viene de un talonario sigue su cuenta. */
  'invoices.start': Partial<Record<InvoiceKind, number>>;
  /** Cuándo se le escribió a cada quien para recordarle lo que debe, por contacto. */
  'contacts.reminded': Record<Id, Timestamp>;
  /** Pares que se parecen y ya se dijo que son personas distintas: los dos ids en orden, con «+» en medio. */
  'contacts.distinct': string[];
}

/** Lo que queda a medias en «Anotar varios». `keypad` y `grid` son de versiones anteriores: al abrirla pasan a la hoja. */
export interface CaptureDrafts {
  sheet?: CaptureSheetDraft;
  keypad?: { accountId: Id; kind: 'income' | 'expense'; /** Total de control, como se escribió. */ control: string; lines: CaptureDraftLine[]; /** El lote que ya se guardó a medias: lo que queda se le añade. */ batchId?: Id };
  grid?: { accountId: Id; kind: 'income' | 'expense'; control: string; label: string; date: IsoDate; /** Lo escrito en cada celda, por columna. */ rows: Array<Record<string, string>>; batchId?: Id };
}
/** La hoja de varios: lo dicho para todas, las filas como se escribieron y qué papel se tenía al lado. */
export interface CaptureSheetDraft {
  accountId: Id;
  date: IsoDate;
  /** El tipo de lo que no dice si entra o sale. */
  kind: 'income' | 'expense' | 'transfer';
  label: string;
  /** Lo que suma el papel, como se escribió. */
  paper: string;
  /** Qué se compara con el papel: todo, solo lo que entró o solo lo que salió. */
  mode: PaperMode;
  /** Lo que se repite en todas, por campo. */
  values: Record<Id, string>;
  /**
   * `declined`: campos cuya propuesta se quitó en esa fila y no vuelve. `proposal`: la propuesta de una IA de la que salió;
   * al guardar la fila se quita.
   */
  rows: Array<{ cells: Record<string, string>; usual?: string[]; declined?: string[]; ask?: true; photo?: string; line?: number; paper?: string; taxes?: readonly TaxInput[]; proposal?: Id }>;
  /** El contenido de una foto vive en el aparato, fuera del libro; un texto pegado va aquí. */
  papers: Array<{ id: string; name: string; text?: string }>;
  /** El lote que ya se guardó a medias: lo que queda se le añade. */
  batchId?: Id;
}
export interface CaptureDraftLine {
  minor: Minor;
  description: string;
  values: FieldValues;
}

export interface InvoiceIssuerSettings {
  legalName: string;
  taxId: string;
  address: string;
  phone: string;
  email: string;
  /** Nota al pie: cuenta para transferir, garantía, gracias. */
  footer: string;
}

/** Lo que se apartó en cada apartado y se pasó a cada cuenta de ahorro la última vez. */
export interface AllocationMemory {
  /** El ingreso que ya se repartió (o para el que se dijo «Ahora no»): no se vuelve a ofrecer. */
  transactionId: Id | null;
  goals: Record<Id, Minor>;
  savings: Record<Id, Minor>;
}

/** Lo que un espacio decide de su marco al crearlo. Lo que falte lo pone la plantilla. */
export interface SpaceSetup {
  modules?: Record<string, boolean>;
  navBar?: TemplateDestination[];
  homeCards?: string[];
  /** Lo que se contestó, y de qué cobro a qué cobro se mira. */
  profile?: Profile;
  period?: PayCadence;
}

export interface StatementMemory {
  /** Número de cuenta que traía el archivo. */
  number: string | null;
  /** Cabeceras de la tabla a la que vale `layout`. */
  signature: string | null;
  layout: StatementLayout | null;
}

export interface SettingsService {
  get<K extends keyof SettingsMap>(key: K): Promise<SettingsMap[K]>;
  set<K extends keyof SettingsMap>(key: K, value: SettingsMap[K]): Promise<void>;
  getWs<K extends keyof WorkspaceSettingsMap>(workspaceId: Id, key: K): Promise<WorkspaceSettingsMap[K]>;
  setWs<K extends keyof WorkspaceSettingsMap>(workspaceId: Id, key: K, value: WorkspaceSettingsMap[K]): Promise<void>;
  /** Todos a la vez, con su valor por defecto donde no hay nada guardado: es lo que lee la pantalla de Ajustes. */
  all(): Promise<SettingsMap>;
  allWs(workspaceId: Id): Promise<WorkspaceSettingsMap>;
  /** Varios de un espacio en la misma transacción: o entran todos o ninguno (elegir un perfil, deshacerlo). */
  patchWs(workspaceId: Id, patch: Partial<WorkspaceSettingsMap>): Promise<void>;
}

interface Spec<T> {
  fallback: T;
  valid(value: unknown): value is T;
}

const isNullableString = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v !== '');
const isTimestamp = (v: unknown): v is Timestamp | null =>
  v === null || (typeof v === 'string' && !Number.isNaN(Date.parse(v)));
const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= 200 && v.every((s) => typeof s === 'string' && s !== '');
const isDestinations = (v: unknown): v is TemplateDestination[] => isStringArray(v) && v.every((d) => (TEMPLATE_DESTINATIONS as readonly string[]).includes(d));

/** Cuántos pendientes pospuestos caben. Los que ya volvieron se quitan al escribir. */
export const MAX_SNOOZED = 500;
/** Entre qué horas puede sonar un aviso. */
export const NOTICE_HOURS = { first: 7, last: 21 } as const;

/** Por módulo. Se aceptan los que esta versión no conoce: pueden venir de una más nueva. */
const isByModule = <T>(ok: (v: unknown) => v is T) => (v: unknown): v is Record<string, T> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length <= 50 && Object.entries(v).every(([k, x]) => /^[a-z][a-z0-9_]{0,39}$/.test(k) && ok(x));
const isAmounts = (v: unknown): v is Record<Id, Minor> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length <= 200 && Object.values(v).every((n) => Money.isValidAmount(n));
const isSnoozed = (v: unknown): v is Record<string, IsoDate> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length <= MAX_SNOOZED && Object.values(v).every(isIsoDate);
const isSeen = (v: unknown): v is Record<string, Timestamp> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length <= 200 && Object.values(v).every((at) => isTimestamp(at) && at !== null);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isDate = (v: unknown): v is Timestamp => isTimestamp(v) && v !== null;

const ISSUER_FIELDS: Record<keyof InvoiceIssuerSettings, number> = { legalName: 200, taxId: 40, address: 300, phone: 60, email: 120, footer: 1_000 };
const isIssuer = (v: unknown): v is InvoiceIssuerSettings =>
  typeof v === 'object' && v !== null && Object.keys(v).length === Object.keys(ISSUER_FIELDS).length &&
  Object.entries(ISSUER_FIELDS).every(([k, max]) => typeof (v as Record<string, unknown>)[k] === 'string' && (v as Record<string, string>)[k]!.length <= max);
const isStartNumbers = (v: unknown): v is Partial<Record<InvoiceKind, number>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) &&
  Object.entries(v).every(([k, n]) => ['quote', 'invoice', 'credit_note'].includes(k) && Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 1_000_000_000);
const isByContact = (v: unknown): v is Record<Id, Timestamp> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length <= 5_000 && Object.entries(v).every(([k, x]) => k !== '' && isDate(x));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const MAX_DRAFT = 2_000;
const isDraft = (v: unknown, list: 'lines' | 'rows', each: (x: Record<string, unknown>) => boolean): boolean => {
  if (v === undefined) return true;
  if (!isRecord(v) || typeof v['accountId'] !== 'string' || (v['kind'] !== 'income' && v['kind'] !== 'expense') || typeof v['control'] !== 'string') return false;
  const items = v[list];
  return Array.isArray(items) && items.length <= MAX_DRAFT && items.every((x) => isRecord(x) && each(x));
};
const isTexts = (v: unknown): boolean => isRecord(v) && Object.values(v).every((x) => typeof x === 'string');
const isOneOf = (v: unknown, ...options: string[]): boolean => typeof v === 'string' && options.includes(v);
const isSheetDraft = (v: unknown): boolean =>
  v === undefined ||
  (isRecord(v) && ['accountId', 'date', 'label', 'paper'].every((k) => typeof v[k] === 'string') && (v['batchId'] === undefined || typeof v['batchId'] === 'string') &&
    isOneOf(v['kind'], 'income', 'expense', 'transfer') && isOneOf(v['mode'], ...PAPER_MODES) && isTexts(v['values']) &&
    Array.isArray(v['rows']) && v['rows'].length <= MAX_DRAFT &&
    v['rows'].every((r) => isRecord(r) && isTexts(r['cells']) && (r['usual'] === undefined || isStringArray(r['usual'])) && (r['declined'] === undefined || isStringArray(r['declined'])) && (r['ask'] === undefined || r['ask'] === true) && (r['photo'] === undefined || typeof r['photo'] === 'string') && (r['line'] === undefined || Number.isInteger(r['line'])) && (r['paper'] === undefined || typeof r['paper'] === 'string')) &&
    Array.isArray(v['papers']) && v['papers'].length <= 50 &&
    v['papers'].every((p) => isRecord(p) && typeof p['id'] === 'string' && typeof p['name'] === 'string' && (p['text'] === undefined || typeof p['text'] === 'string')));
const isDrafts = (v: unknown): v is CaptureDrafts =>
  isRecord(v) &&
  isSheetDraft(v['sheet']) &&
  isDraft(v['keypad'], 'lines', (x) => Money.isValidAmount(x['minor']) && typeof x['description'] === 'string' && isRecord(x['values'])) &&
  isDraft(v['grid'], 'rows', (x) => Object.values(x).every((cell) => typeof cell === 'string'));

export const SETTINGS_SPEC: { [K in keyof SettingsMap]: Spec<SettingsMap[K]> } = {
  locale: { fallback: 'es-DO', valid: (v): v is string => typeof v === 'string' && /^[a-z]{2,3}(-[A-Z]{2})?$/.test(v) },
  theme: { fallback: 'system', valid: (v): v is SettingsMap['theme'] => v === 'system' || v === 'light' || v === 'dark' },
  'disclaimer.acceptedAt': { fallback: null, valid: isTimestamp },
  'backup.lastVerifiedAt': { fallback: null, valid: isTimestamp },
  'backup.reminderDays': {
    fallback: 30,
    valid: (v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 365,
  },
  'workspace.lastOpened': { fallback: null, valid: isNullableString },
  'demo.offered': { fallback: false, valid: (v): v is boolean => typeof v === 'boolean' },
  'attention.snoozed': { fallback: {}, valid: isSnoozed },
  'notices.enabled': { fallback: false, valid: isBool },
  'notices.hour': { fallback: 8, valid: (v): v is number => Number.isInteger(v) && (v as number) >= NOTICE_HOURS.first && (v as number) <= NOTICE_HOURS.last },
  'notices.whenClosed': { fallback: false, valid: isBool },
  'notices.asked': { fallback: false, valid: isBool },
  'capture.systemKeyboard': { fallback: false, valid: (v): v is boolean => typeof v === 'boolean' },
};

export const WORKSPACE_SETTINGS_SPEC: { [K in keyof WorkspaceSettingsMap]: Spec<WorkspaceSettingsMap[K]> } = {
  'capture.lastAccountId': { fallback: null, valid: isNullableString },
  'capture.kind': { fallback: 'last', valid: (v): v is WorkspaceSettingsMap['capture.kind'] => v === 'last' || v === 'income' || v === 'expense' },
  'capture.accountId': { fallback: null, valid: isNullableString },
  'capture.required': { fallback: [], valid: isStringArray },
  'capture.transferTax': { fallback: 'ask', valid: (v): v is WorkspaceSettingsMap['capture.transferTax'] => v === 'ask' || v === 'on' || v === 'off' },
  'capture.draft': { fallback: {}, valid: isDrafts },
  'capture.columns': { fallback: [], valid: isStringArray },
  'home.cards': { fallback: [], valid: isStringArray },
  'ledger.columns': { fallback: [], valid: isStringArray },
  'reconciliation.accounts': {
    fallback: {},
    valid: (v): v is Record<Id, StatementMemory> =>
      typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((m) => typeof m === 'object' && m !== null && 'layout' in m && 'signature' in m),
  },
  'nav.bar': { fallback: [], valid: isDestinations },
  'nav.order': { fallback: [], valid: isDestinations },
  modules: { fallback: {}, valid: isByModule(isBool) },
  'modules.offered': { fallback: {}, valid: isByModule(isDate) },
  'subscriptions.dismissed': { fallback: [], valid: isStringArray },
  'subscriptions.kept': { fallback: {}, valid: isSnoozed },
  'schedules.dismissed': { fallback: [], valid: isStringArray },
  'taxes.cardWithheld': { fallback: {}, valid: (v): v is Record<string, Minor> => isAmounts(v) },
  'allocation.last': {
    fallback: { transactionId: null, goals: {}, savings: {} },
    valid: (v): v is AllocationMemory => typeof v === 'object' && v !== null && 'goals' in v && 'savings' in v && 'transactionId' in v && isNullableString(v.transactionId) && isAmounts(v.goals) && isAmounts(v.savings),
  },
  profile: { fallback: null, valid: (v): v is Profile | null => v === null || parseProfile(v) !== null },
  'period.unit': { fallback: 'month', valid: (v): v is PayCadence => (PAY_CADENCES as readonly unknown[]).includes(v) },
  'period.monthStart': { fallback: CALENDAR.monthStart, valid: (v): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= LAST_MONTH_START },
  'period.weekStart': { fallback: CALENDAR.weekStart, valid: (v): v is 1 | 7 => v === 1 || v === 7 },
  'setup.done': { fallback: [], valid: isStringArray },
  'salary.bonus': { fallback: true, valid: isBool },
  'integrity.last': {
    fallback: null,
    valid: (v): v is WorkspaceSettingsMap['integrity.last'] => {
      if (v === null) return true;
      const x = v as { checkedAt?: unknown; problemCount?: unknown };
      return typeof v === 'object' && isDate(x.checkedAt) && Number.isSafeInteger(x.problemCount) && (x.problemCount as number) >= 0;
    },
  },
  'signals.minMinor': { fallback: 0, valid: (v): v is Minor => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 },
  'attention.snoozed': { fallback: {}, valid: isSnoozed },
  'agent.seenAt': { fallback: {}, valid: isSeen },
  'attention.muted': { fallback: false, valid: isBool },
  'smallSpend.capMinor': { fallback: null, valid: (v): v is Minor | null => v === null || (Money.isValidAmount(v) && v > 0) },
  'books.fiscalYearStart': { fallback: 1, valid: isFiscalMonth },
  'invoices.issuer': { fallback: { legalName: '', taxId: '', address: '', phone: '', email: '', footer: '' }, valid: isIssuer },
  'invoices.start': { fallback: {}, valid: isStartNumbers },
  'contacts.reminded': { fallback: {}, valid: isByContact },
  'contacts.distinct': { fallback: [], valid: (v): v is string[] => Array.isArray(v) && v.length <= 2_000 && v.every((x) => typeof x === 'string') },
};

/** Cambian cómo se lee el libro sin tocar ni un movimiento: queda en el historial quién manda desde cuándo. */
const IN_HISTORY: ReadonlyMap<string, 'audit.workspace.periods' | 'audit.workspace.signals'> = new Map<keyof WorkspaceSettingsMap, 'audit.workspace.periods' | 'audit.workspace.signals'>([
  ['period.monthStart', 'audit.workspace.periods'],
  ['period.weekStart', 'audit.workspace.periods'],
  ['books.fiscalYearStart', 'audit.workspace.periods'],
  // Desde qué monto avisa una señal es un control: bajarlo o subirlo no puede pasar sin rastro.
  ['signals.minMinor', 'audit.workspace.signals'],
]);

function specOf(table: Record<string, Spec<unknown>>, key: string): Spec<unknown> {
  const spec = Object.hasOwn(table, key) ? table[key] : undefined;
  if (spec === undefined) throw new DomainError('invalid_setting', { key, reason: 'unknown' });
  return spec;
}

/** Valor por defecto, copiado para que nadie mute el compartido. */
const fallbackOf = (spec: Spec<unknown>): unknown => structuredClone(spec.fallback);

/** Lo guardado, si todavía cumple. Un valor de una versión vieja o editado a mano vuelve al de por defecto. */
function valueOf(spec: Spec<unknown>, json: string): unknown {
  try {
    const value: unknown = JSON.parse(json);
    return spec.valid(value) ? value : fallbackOf(spec);
  } catch {
    return fallbackOf(spec);
  }
}

/** Un ajuste de un espacio dentro de una transacción ajena. */
export async function readWsSetting<K extends keyof WorkspaceSettingsMap>(tx: Pick<CoreDeps['driver'], 'get'>, workspaceId: Id, key: K): Promise<WorkspaceSettingsMap[K]> {
  const row = await tx.get<{ value: string }>('SELECT value FROM settings WHERE scope_id = ? AND key = ?', [workspaceId, key]);
  const spec = WORKSPACE_SETTINGS_SPEC[key] as Spec<unknown>;
  return (row === undefined ? fallbackOf(spec) : valueOf(spec, row.value)) as WorkspaceSettingsMap[K];
}

/** Escribe un ajuste ya dentro de una transacción (crear un espacio con su marco). Devuelve si cambió algo. */
async function writeTx(ctx: UowCtx, scope: string, key: string, value: unknown, table: Record<string, Spec<unknown>>): Promise<{ old: unknown } | null> {
  if (!specOf(table, key).valid(value)) throw new DomainError('invalid_setting', { key, reason: 'invalid_value' });
  const json = JSON.stringify(value);
  const current = await ctx.tx.get<{ value: string }>('SELECT value FROM settings WHERE scope_id = ? AND key = ?', [scope, key]);
  const old = current === undefined ? fallbackOf(specOf(table, key)) : valueOf(specOf(table, key), current.value);
  if (current?.value === json) return null;
  await ctx.tx.run(
    `INSERT INTO settings (scope_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [scope, key, json, ctx.clock.now().toISOString()],
  );
  ctx.touch('settings');
  return JSON.stringify(old) === json ? null : { old };
}

export async function writeSpaceSetupTx(ctx: UowCtx, workspaceId: Id, setup: SpaceSetup): Promise<void> {
  if (setup.modules !== undefined) await writeTx(ctx, workspaceId, 'modules', setup.modules, WORKSPACE_SETTINGS_SPEC);
  if (setup.navBar !== undefined) await writeTx(ctx, workspaceId, 'nav.bar', setup.navBar, WORKSPACE_SETTINGS_SPEC);
  if (setup.homeCards !== undefined) await writeTx(ctx, workspaceId, 'home.cards', setup.homeCards, WORKSPACE_SETTINGS_SPEC);
  if (setup.profile !== undefined) await writeTx(ctx, workspaceId, 'profile', setup.profile, WORKSPACE_SETTINGS_SPEC);
  if (setup.period !== undefined) await writeTx(ctx, workspaceId, 'period.unit', setup.period, WORKSPACE_SETTINGS_SPEC);
}

/** Los que valen igual para un espacio que para toda la instalación (`scope` vacío). */
type SharedKey = keyof SettingsMap & keyof WorkspaceSettingsMap;
const tableOf = (scope: string): Record<string, Spec<unknown>> => (scope === '' ? SETTINGS_SPEC : WORKSPACE_SETTINGS_SPEC);
export async function readSetting<K extends SharedKey>(tx: Pick<CoreDeps['driver'], 'get'>, scope: string, key: K): Promise<SettingsMap[K]> {
  const row = await tx.get<{ value: string }>('SELECT value FROM settings WHERE scope_id = ? AND key = ?', [scope, key]);
  const spec = specOf(tableOf(scope), key);
  return (row === undefined ? fallbackOf(spec) : valueOf(spec, row.value)) as SettingsMap[K];
}
export async function writeSetting<K extends SharedKey>(ctx: UowCtx, scope: string, key: K, value: SettingsMap[K]): Promise<void> {
  await writeTx(ctx, scope, key, value, tableOf(scope));
}

/** Escribirlo dentro de la transacción de quien llama. */
export async function writeWsSetting<K extends keyof WorkspaceSettingsMap>(ctx: UowCtx, workspaceId: Id, key: K, value: WorkspaceSettingsMap[K]): Promise<void> {
  await writeTx(ctx, workspaceId, key, value, WORKSPACE_SETTINGS_SPEC);
}

export function createSettingsService(deps: CoreDeps): SettingsService {
  async function read(scope: string, key: string, table: Record<string, Spec<unknown>>): Promise<unknown> {
    const spec = specOf(table, key);
    const row = await deps.driver.get<{ value: string }>('SELECT value FROM settings WHERE scope_id = ? AND key = ?', [
      scope,
      key,
    ]);
    if (row === undefined) return fallbackOf(spec);
    return valueOf(spec, row.value);
  }

  async function readAll(scope: string, table: Record<string, Spec<unknown>>): Promise<Record<string, unknown>> {
    const rows = await deps.driver.all<{ key: string; value: string }>('SELECT key, value FROM settings WHERE scope_id = ?', [scope]);
    const saved = new Map(rows.map((r) => [r.key, r.value]));
    return Object.fromEntries(Object.entries(table).map(([key, spec]) => [key, saved.has(key) ? valueOf(spec, saved.get(key)!) : fallbackOf(spec)]));
  }

  async function write(scope: string, patch: Record<string, unknown>, table: Record<string, Spec<unknown>>): Promise<void> {
    const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
    for (const [key, value] of entries) {
      if (!specOf(table, key).valid(value)) throw new DomainError('invalid_setting', { key, reason: 'invalid_value' });
    }
    if (entries.length === 0) return;
    const workspaceId = scope === '' ? null : scope;
    await mutate(deps, workspaceId, `settings.${entries.map(([key]) => key).join('+')}`, async (ctx) => {
      const ws = workspaceId === null ? undefined : await ctx.tx.get<{ name: string }>('SELECT name FROM workspaces WHERE id = ?', [workspaceId]);
      if (workspaceId !== null && ws === undefined) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
      const logged = new Map<'audit.workspace.periods' | 'audit.workspace.signals', Array<{ entityId: Id; path: string; old: unknown; new: unknown }>>();
      for (const [key, value] of entries) {
        const changed = await writeTx(ctx, scope, key, value, table);
        const message = IN_HISTORY.get(key);
        if (changed === null || workspaceId === null || message === undefined) continue;
        logged.set(message, [...(logged.get(message) ?? []), { entityId: workspaceId, path: `setting:${key}`, old: changed.old, new: value }]);
      }
      if (workspaceId === null) return;
      for (const [message, changes] of logged) {
        // Los montos no cambian, pero lo que suma cada período sí: hay que volver a leerlos.
        if (message === 'audit.workspace.periods') ctx.touch('transactions');
        await ctx.audit.record(ctx.tx, {
          workspaceId, action: 'config', entityType: 'workspace', entityId: workspaceId, accountId: null, batchId: null,
          message, params: { name: ws!.name }, changes,
        });
      }
    });
  }

  return {
    get: async (key) => (await read('', key, SETTINGS_SPEC)) as never,
    set: (key, value) => write('', { [key]: value }, SETTINGS_SPEC),
    getWs: async (workspaceId, key) => (await read(workspaceId, key, WORKSPACE_SETTINGS_SPEC)) as never,
    setWs: (workspaceId, key, value) => write(workspaceId, { [key]: value }, WORKSPACE_SETTINGS_SPEC),
    all: async () => (await readAll('', SETTINGS_SPEC)) as unknown as SettingsMap,
    allWs: async (workspaceId) => (await readAll(workspaceId, WORKSPACE_SETTINGS_SPEC)) as unknown as WorkspaceSettingsMap,
    patchWs: (workspaceId, patch) => write(workspaceId, patch, WORKSPACE_SETTINGS_SPEC),
  };
}
