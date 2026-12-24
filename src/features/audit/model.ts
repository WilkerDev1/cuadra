// Historial general: lógica pura (filtros ⇄ URL, atajos, texto de cada entrada, enlaces). Cómo se juntan, en `story.ts`.
import { isDomainError, isIsoDate, presetRange, toIsoDate, undoOutlook, type UndoOutlook } from '../../core';
import { formatPeriod } from '../../i18n/format';
import type { Account, Actor, AuditAction, AuditEntry, DateRange, Id, IsoDate, Minor, PeriodPreset, PeriodRules, TxKind } from '../../core';
import { PERIOD_PRESETS } from '../../core';
import { entryName, entryParts, type ChangeContext } from '../../app/data/changes';
import { movementsHref } from '../../app/data/txFilterUrl';
import { entityPath } from '../../app/registry/entities';
import { hrefFor } from '../../app/registry/links';
import type { ModuleId } from '../../app/registry/modules';

// ── Filtros ─────────────────────────────────────────────────────────────────────────────

/** Grupos de acciones que ofrece el filtro (varias acciones del núcleo se juntan en un solo concepto). */
export const ACTION_GROUPS = {
  record: ['create', 'batch_create', 'import', 'issue', 'post', 'journal', 'file'],
  edit: ['edit', 'merge', 'budget', 'reserve', 'attach', 'detach', 'settle', 'skip', 'pause', 'resume', 'end', 'review_apply'],
  void: ['void', 'batch_void', 'discard'],
  restore: ['restore', 'batch_restore', 'reopen'],
  check: ['count', 'reconcile', 'close', 'review'],
  structure: ['config', 'archive', 'unarchive', 'template_apply'],
  system: ['demo_seed', 'backup_restore', 'workspace_import', 'seal'],
} as const satisfies Record<string, readonly AuditAction[]>;
export type ActionGroup = keyof typeof ACTION_GROUPS;
export const ACTION_GROUP_KEYS = Object.keys(ACTION_GROUPS) as ActionGroup[];

/**
 * De qué cosas, juntadas como las piensa quien busca. Con `module`, solo se ofrece si el espacio lo lleva. Aquí está cada
 * tipo que escribe el núcleo en el historial de un espacio, una sola vez.
 */
export const THINGS = {
  movements: { types: ['transaction', 'transfer', 'split', 'batch'] },
  accounts: { types: ['account', 'cash_count', 'statement'] },
  schedules: { types: ['schedule'] },
  debts: { types: ['debt'] },
  san: { types: ['san'], module: 'san' },
  invoices: { types: ['invoice'], module: 'invoices' },
  budget: { types: ['budget'], module: 'budget' },
  goals: { types: ['goal'], module: 'goals' },
  taxes: { types: ['tax', 'voucher', 'filing', 'fiscal_profile', 'fiscal_sequence', 'field_option'], module: 'taxes' },
  books: { types: ['ledger_account', 'journal_entry'], module: 'books' },
  review: { types: ['closing', 'question', 'review', 'signal', 'code'] },
  lists: { types: ['option', 'field'] },
  setup: { types: ['view', 'workspace', 'settings'] },
} as const satisfies Record<string, { types: readonly string[]; module?: ModuleId }>;
export type Thing = keyof typeof THINGS;
export const THING_KEYS = Object.keys(THINGS) as Thing[];

/** Las que se ofrecen: las de los módulos que el espacio lleva, y la que ya esté puesta. */
export const offeredThings = (modules: readonly string[], chosen: Thing | null): Thing[] =>
  THING_KEYS.filter((k) => {
    const def: { types: readonly string[]; module?: ModuleId } = THINGS[k];
    return def.module === undefined || modules.includes(def.module) || k === chosen;
  });

/** Las archivadas también tienen historia: van detrás. La que guarda el dinero de un san, solo si ya está puesta. */
export const offeredAccounts = (accounts: readonly Account[], chosen: Id | null): Account[] =>
  accounts.filter((a) => a.heldFor === undefined || a.id === chosen).sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null));

export interface AuditFilters {
  period: DateRange;
  accountId: Id | null;
  group: ActionGroup | null;
  thing: Thing | null;
  /** Solo lo que hizo un asistente. */
  assisted: boolean;
  /** De ese, solo lo que llegó por ahí. null: por donde sea. */
  via: Actor['via'] | null;
}
/** Por dónde llega lo de un asistente, con lo que dice la dirección de la pantalla. */
export const VIA_PARAMS: Readonly<Record<Actor['via'], string>> = { assistant: 'dentro', mcp: 'programa', cli: 'terminal', android: 'telefono' };
export const VIA_KEYS = Object.keys(VIA_PARAMS) as Actor['via'][];

export const NO_FILTERS: AuditFilters = { period: { preset: 'all' }, accountId: null, group: null, thing: null, assisted: false, via: null };

/** Periodos del selector del historial. */
export const AUDIT_PERIODS: readonly PeriodPreset[] = ['today', 'last_30_days', 'this_month', 'last_month', 'this_year', 'all'];

export function isFiltered(f: AuditFilters): boolean {
  return !('preset' in f.period && f.period.preset === 'all') || f.accountId !== null || f.group !== null || f.thing !== null || f.assisted;
}

export function filtersFromParams(p: URLSearchParams): AuditFilters {
  const f: AuditFilters = { ...NO_FILTERS };
  const preset = p.get('periodo');
  const from = p.get('desde');
  const to = p.get('hasta');
  if (preset !== null && (PERIOD_PRESETS as readonly string[]).includes(preset)) f.period = { preset: preset as PeriodPreset };
  else if ((from !== null && isIsoDate(from)) || (to !== null && isIsoDate(to))) {
    f.period = {
      ...(from !== null && isIsoDate(from) ? { from } : {}),
      ...(to !== null && isIsoDate(to) ? { to } : {}),
    };
  }
  const account = p.get('cuenta');
  if (account !== null && account !== '') f.accountId = account;
  const group = p.get('accion');
  if (group !== null && (ACTION_GROUP_KEYS as string[]).includes(group)) f.group = group as ActionGroup;
  const thing = p.get('elemento');
  if (thing !== null) f.thing = THING_KEYS.find((k) => k === thing) ?? null;
  const con = p.get('con');
  f.via = VIA_KEYS.find((v) => VIA_PARAMS[v] === con) ?? null;
  f.assisted = con === 'asistente' || f.via !== null;
  return f;
}

export function filtersToParams(f: AuditFilters): URLSearchParams {
  const p = new URLSearchParams();
  if ('preset' in f.period) {
    if (f.period.preset !== 'all') p.set('periodo', f.period.preset);
  } else {
    if (f.period.from !== undefined) p.set('desde', f.period.from);
    if (f.period.to !== undefined) p.set('hasta', f.period.to);
  }
  if (f.accountId !== null) p.set('cuenta', f.accountId);
  if (f.group !== null) p.set('accion', f.group);
  if (f.thing !== null) p.set('elemento', f.thing);
  if (f.assisted) p.set('con', f.via === null ? 'asistente' : VIA_PARAMS[f.via]);
  return p;
}

export interface AuditQuery {
  from?: IsoDate;
  to?: IsoDate;
  accountId?: Id;
  actions?: AuditAction[];
  entityTypes?: string[];
  assisted?: boolean;
  via?: Actor['via'];
}

/** Filtros → entrada de `audit.list` (el periodo preestablecido se resuelve contra `today`). */
export function toQuery(f: AuditFilters, today: IsoDate, rules?: PeriodRules): AuditQuery {
  const range = 'preset' in f.period ? presetRange(f.period.preset, today, rules) : { from: f.period.from ?? null, to: f.period.to ?? null };
  return {
    ...(range.from === null ? {} : { from: range.from }),
    ...(range.to === null ? {} : { to: range.to }),
    ...(f.accountId === null ? {} : { accountId: f.accountId }),
    ...(f.group === null ? {} : { actions: [...ACTION_GROUPS[f.group]] }),
    ...(f.thing === null ? {} : { entityTypes: [...THINGS[f.thing].types] }),
    ...(!f.assisted ? {} : f.via === null ? { assisted: true } : { via: f.via }),
  };
}

// ── De un toque ─────────────────────────────────────────────────────────────────────────

/** Lo que un contador mira primero: qué se anuló este mes y qué se tocó desde que se cerró. */
export type Quick = 'voided' | 'sinceClosing';

/** Los filtros de cada atajo. `closedOn`: el día en que se cerró por última vez. */
export function quickFilters(quick: Quick, closedOn: IsoDate): AuditFilters {
  return quick === 'voided' ? { ...NO_FILTERS, period: { preset: 'this_month' }, group: 'void' } : { ...NO_FILTERS, period: { from: closedOn } };
}

/**
 * El atajo que está puesto. «Anulado este mes» es justo eso; «desde el cierre» es un corte en el tiempo, y lo demás que se
 * filtre lo acota sin quitarlo.
 */
export function quickOf(f: AuditFilters, closedOn: IsoDate | null): Quick | null {
  if (filtersToParams(f).toString() === filtersToParams(quickFilters('voided', '')).toString()) return 'voided';
  return closedOn !== null && !('preset' in f.period) && f.period.from === closedOn && f.period.to === undefined ? 'sinceClosing' : null;
}

/** Desde el cierre es desde que se cerró, no desde esa mañana: el núcleo filtra por días. */
export const sinceClosed = (entries: readonly AuditEntry[], quick: Quick | null, closedAt: string | null): readonly AuditEntry[] =>
  quick === 'sinceClosing' && closedAt !== null ? entries.filter((e) => e.at >= closedAt) : entries;

// ── Días ────────────────────────────────────────────────────────────────────────────────

/** Día de calendario local de una marca de tiempo UTC. */
export const localDay = (at: string): IsoDate => toIsoDate(new Date(at));

/** Une páginas sin repetir ids (una página nueva puede solaparse si llegó una acción entre dos lecturas). */
export function mergePages(pages: ReadonlyArray<{ items: AuditEntry[] }>): AuditEntry[] {
  const seen = new Set<string>();
  const out: AuditEntry[] = [];
  for (const page of pages) {
    for (const e of page.items) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out.push(e);
    }
  }
  return out;
}

// ── Qué dice cada entrada ───────────────────────────────────────────────────────────────

/** Cobrar una factura o abonar una deuda no lo dice en `kind`: lo dice de qué lado está. */
function paidKind(e: AuditEntry): TxKind | undefined {
  if (e.message === 'audit.invoice.collect') return 'income';
  if (e.message !== 'audit.debt.payment' && e.message !== 'audit.debt.link_payment') return undefined;
  return e.params?.['side'] === 'owed' ? 'income' : 'expense';
}

const MOVEMENTS: ReadonlySet<string> = new Set(['transaction', 'transfer', 'split', 'batch']);
const PAYMENTS: ReadonlySet<string> = new Set(['audit.schedule.post', 'audit.schedule.auto', 'audit.schedule.link', 'audit.debt.payment', 'audit.debt.link_payment', 'audit.invoice.collect']);
/** Dinero que de verdad se movió: va con su signo y su color. El monto de un fijo o de una deuda que se crea es un dato. */
export const movedMoney = (e: Pick<AuditEntry, 'entityType' | 'message'>): boolean => MOVEMENTS.has(e.entityType) || PAYMENTS.has(e.message);

/**
 * Monto que acompaña a la entrada: el del movimiento o el total de un lote de un solo sentido. Un lote sin sentido
 * (datos de ejemplo, importaciones mixtas) suma entradas y salidas: ese total no significa nada y no se muestra.
 */
export function entryAmount(e: AuditEntry): { minor: Minor; kind: TxKind | undefined } | null {
  const p = e.params ?? {};
  const kindParam = p['kind'] ?? paidKind(e);
  const kind = kindParam === 'income' || kindParam === 'expense' || kindParam === 'transfer' || kindParam === 'opening' ? kindParam : undefined;
  const single = typeof p['amountMinor'] === 'number' ? p['amountMinor'] : null;
  const total = typeof p['sumMinor'] === 'number' && kind !== undefined ? p['sumMinor'] : null;
  const minor = single ?? total;
  if (minor === null || !Number.isSafeInteger(minor)) return null;
  return { minor, kind };
}

/** Más de estos no caben en una dirección: entonces la entrada no lleva a la lista. */
const MAX_IDS = 60;

/** A qué pantalla lleva la entrada; `null` si no hay a dónde. */
export function entryTarget(e: AuditEntry, wsId: Id): string | null {
  const { entityId: id } = e;
  switch (e.entityType) {
    case 'transaction': {
      if (id !== null) return hrefFor({ type: 'movement', id }, wsId);
      // Un cambio a varios a la vez: la lista de esos mismos, también los que se anularon.
      const ids = [...new Set(e.changes.flatMap((c) => c.entityId ?? []))];
      return ids.length === 0 || ids.length > MAX_IDS ? null : movementsHref(wsId, { period: { preset: 'all' }, ids, status: 'all' });
    }
    // Un grupo no tiene pantalla propia: se abre por uno de sus movimientos.
    case 'split':
    case 'transfer': {
      const side = e.changes.find((c) => c.entityId !== null)?.entityId ?? null;
      return side === null ? null : hrefFor({ type: 'movement', id: side }, wsId);
    }
    case 'batch': {
      const batch = e.batchId ?? id;
      return batch === null ? null : hrefFor({ type: 'batch', id: batch }, wsId);
    }
    case 'journal_entry':
      return id === null ? null : hrefFor({ type: 'journal', id }, wsId);
    case 'account':
    case 'schedule':
    case 'goal':
    case 'debt':
    case 'san':
    case 'closing':
      return id === null ? null : entityPath(wsId, e.entityType, id);
    // El arqueo y la conciliación abren la suya; sin su id, la cuenta.
    case 'cash_count':
    case 'statement': {
      const own = id === null ? null : entityPath(wsId, e.entityType === 'statement' ? 'reconciliation' : 'count', id);
      return own ?? (e.accountId === null ? null : entityPath(wsId, 'account', e.accountId));
    }
    // Un borrador descartado ya no tiene ficha.
    case 'invoice':
      return id === null || e.message.endsWith('.discard') ? null : entityPath(wsId, 'invoice', id);
    // Una persona es una opción de su lista: la distingue lo que dice la entrada. Las demás viven en su campo.
    case 'option': {
      if (isContact(e)) return id === null ? null : entityPath(wsId, 'contact', id);
      const field = e.params?.['fieldId'];
      return typeof field === 'string' ? `/e/${wsId}/ajustes/campos/${field}` : null;
    }
    case 'field':
      return id === null || e.message === 'audit.field.delete' ? null : `/e/${wsId}/ajustes/campos/${id}`;
    default:
      return null;
  }
}

export const isContact = (e: Pick<AuditEntry, 'message'>): boolean => e.message.startsWith('audit.contact.');

// ── Deshacer ────────────────────────────────────────────────────────────────────────────

const AT_ONCE = /^audit\.(bulk\.(?!revert$)|schedule\.(post|skip)_many$|allocation\.apply$)/;
/** Se hizo a varias cosas de una vez y se deshace entero. */
export const wholeGesture = (e: AuditEntry): boolean => AT_ONCE.test(e.message);

/**
 * Con qué se deshace desde aquí: lo que se hizo a varias cosas de una vez, o el grupo entero de un asistente. Lo demás se
 * deshace en su ficha. Entran las entradas de una historia.
 */
export function undoOf(entries: readonly AuditEntry[]): 'action' | 'group' | null {
  const [head] = entries;
  if (head === undefined || head.reverted === 'all') return null;
  if (head.group !== undefined) return undoOutlook(entries).can ? 'group' : null;
  // Lo conciliado o cerrado de un cambio en bloque puede dejar de estarlo: ese sí se puede volver a intentar.
  if (!wholeGesture(head) || (head.reverted === 'part' && !head.message.startsWith('audit.bulk.'))) return null;
  return 'action';
}

/** Cuánto de un grupo se lee de una vez, que es lo más que da el historial. */
export const WHOLE_GROUP = 500;

/** Si no se deshizo porque algo cambió después: cómo se llama y dónde verlo. `whole`: las entradas del grupo. */
export function changedSince(error: unknown, whole: readonly AuditEntry[], ctx: Pick<ChangeContext, 't' | 'formatDate'>, ws: string): { name: string; to: string | null } | null {
  if (!isDomainError(error) || error.code !== 'changed_later') return null;
  const id = error.details?.['entityId'];
  const entry = whole.find((e) => e.entityId === id) ?? whole.find((e) => e.changes.some((l) => l.entityId === id));
  return entry === undefined ? null : { name: entryName(entry) ?? entryParts(entry, ctx).title, to: entryTarget(entry, ws) };
}

/** Lo que se dice al deshacer un grupo. Lo que no se borra se nombra: la cuenta que se creó sigue ahí, archivada. */
export function groupUndone(entries: readonly AuditEntry[], t: (key: string, params?: Record<string, string>) => string, filed: UndoOutlook['filed'] = []): { key: string; params?: Record<string, string> } {
  const { leaves } = undoOutlook(entries);
  const more = [...leaves.map((l) => t(`auditlog.undo.left.${l}`)), ...(filed.length === 0 ? [] : [t('auditlog.undo.left.filed', { what: filedText(filed) })])];
  return more.length === 0 ? { key: 'auditlog.undo.done' } : { key: 'auditlog.undo.left', params: { what: more.join(' ') } };
}

/** «606 de junio 2026, IT-1 de junio 2026». */
export const filedText = (filed: NonNullable<UndoOutlook['filed']>): string =>
  filed.map((f) => `${f.obligation.toUpperCase().replace(/^(IT|IR)/, '$1-')} de ${formatPeriod(`${f.period}-01`, 'month')}`).join(', ');

/** Lo que se dice al deshacer. Si algo se quedó como está, cuánto y por qué, con las palabras del cambio en bloque. */
export function undoReport(done: number, kept: ReadonlyArray<{ reason: string; count: number }>, t: (key: string, params?: Record<string, string | number>) => string): { key: string; params?: Record<string, string | number> } {
  const n = kept.reduce((sum, k) => sum + k.count, 0);
  if (n === 0) return { key: done > 0 ? 'auditlog.undo.done' : 'auditlog.undo.nothing' };
  const why = kept.map((k) => t(`ledger.bulk.skip.${k.reason}`)).join(', ');
  return done === 0 ? { key: 'auditlog.undo.kept', params: { n, why } } : { key: 'auditlog.undo.some', params: { n: done, rest: t('ledger.bulk.left', { n }), why } };
}

// Qué cambió, en palabras: es la misma traducción que usa el pie de cada ficha.
export { actionLabelKey, changeLines, describeChange, entryName, entryParts, newsLines, says, textParams, withWhom, type ChangeContext, type ChangeLine } from '../../app/data/changes';
