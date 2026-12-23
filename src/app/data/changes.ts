// El historial en palabras: cada línea que guarda el núcleo (`path`, antes, después) como «Monto  RD$1,500.00 →
// RD$1,850.00». Una sola traducción para la pantalla Historial y para el pie de cada ficha. Una ruta que no tenga aquí
// sus palabras no se enseña nunca cruda: `changes.test.ts` lee el núcleo y falla si falta alguna.
import { isIsoDate, toIsoDate } from '../../core';
import type { AuditAction, AuditEntry, Field, Id, IsoDate, Minor } from '../../core';
import { formatMonthName, formatWeekdayName } from '../../i18n/format';

export interface ChangeLine {
  /** Qué cambió: «Monto», «Categoría». */
  label: string;
  old: string | null;
  new: string | null;
  path: string;
}

export interface ChangeContext {
  t: (key: string, params?: Record<string, string | number>) => string;
  formatMoney: (minor: Minor) => string;
  formatDate: (iso: IsoDate) => string;
  fields: readonly Field[];
  /** Nombre de lo que el historial guarda por su id. Sin él, ese dato no se enseña. */
  nameOf?: (type: 'account' | 'tax', id: Id) => string | null;
}

type Change = AuditEntry['changes'][number];
type Say = (v: unknown, ctx: ChangeContext) => string | null;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const empty = (v: unknown): v is null | undefined | '' => v === null || v === undefined || v === '';

/** Texto o número tal cual. Un objeto no tiene palabras: nada. */
const plain: Say = (v) => (empty(v) || typeof v === 'object' ? null : String(v));
const money: Say = (v, ctx) => (typeof v === 'number' && Number.isSafeInteger(v) ? ctx.formatMoney(v) : null);
/** Un día, o el día de una marca de tiempo. */
const day: Say = (v, ctx) => {
  if (typeof v !== 'string' || v === '') return null;
  if (isIsoDate(v)) return ctx.formatDate(v);
  const at = new Date(v);
  return Number.isNaN(at.getTime()) ? null : ctx.formatDate(toIsoDate(at));
};
const yesNo: Say = (v, ctx) => (empty(v) ? null : ctx.t(v === true || v === 1 ? 'auditlog.value.yes' : 'auditlog.value.no'));
/** Uno de una lista cerrada: su clave es `prefijo.valor`. */
const word = (prefix: string, values: readonly string[]): Say => (v, ctx) => (typeof v === 'string' && values.includes(v) ? ctx.t(`${prefix}.${v}`) : null);
const named = (type: 'account' | 'tax'): Say => (v, ctx) => (typeof v === 'string' ? (ctx.nameOf?.(type, v) ?? null) : null);
/** Una opción de lista por su id (la persona de una factura, la categoría de un cargo). */
const option: Say = (v, ctx) => (typeof v === 'string' ? (ctx.fields.flatMap((f) => f.options).find((o) => o.id === v)?.label ?? null) : null);
const taxNames: Say = (v, ctx) => {
  const names = Array.isArray(v) ? v.flatMap((id) => named('tax')(id, ctx) ?? []) : [];
  return names.length === 0 ? null : names.join(', ');
};

/** Rutas con nombre propio. La clave de su rótulo es `auditlog.path.<ruta>`. */
export const PATHS: Record<string, Say> = {
  amount_minor: money,
  target_minor: money,
  total_minor: money,
  goods_minor: money,
  services_minor: money,
  selective_minor: money,
  other_taxes_minor: money,
  tip_minor: money,
  vat_to_cost_minor: money,
  amount_is_estimate: yesNo,
  date: day,
  target_date: day,
  due_date: day,
  issue_date: day,
  doc_date: day,
  valid_to: day,
  trial_ends_on: day,
  cancelled_on: day,
  ended_at: day,
  paused_at: day,
  archived_at: day,
  deactivated_at: day,
  report_month: plain,
  closing_day: plain,
  due_day: plain,
  kind: word('ui.kind', ['income', 'expense', 'transfer', 'opening']),
  direction: word('auditlog.value', ['in', 'out']),
  applies_to: word('auditlog.value', ['in', 'out', 'both']),
  status: word('auditlog.value', ['active', 'voided', 'open', 'done', 'draft', 'issued', 'discarded', 'pending', 'posted', 'skipped']),
  settled_as: word('auditlog.value', ['paid', 'forgiven']),
  mode: word('auditlog.value', ['auto', 'confirm']),
  type: word('accounts.type', ['cash', 'bank', 'card', 'savings', 'wallet', 'other']),
  active: yesNo,
  name: plain,
  label: plain,
  code: plain,
  description: plain,
  notes: plain,
  void_reason: plain,
  answer: plain,
  modifies: plain,
  fiscal_number: plain,
  purchase_type: plain,
  income_type: plain,
  account_id: named('account'),
  to_account_id: named('account'),
  contact_option_id: option,
  category_option_id: option,
};

/** Lo que no le dice nada a nadie (una marca interna) o ya está en la frase de la entrada. */
export const SILENT: ReadonlySet<string> = new Set([
  '*', 'closed_at', 'deleted_at', 'voided_at', 'voided', 'merged_into_id', 'debt_id', 'color', 'icon', 'sort', 'sort_order', 'recipe', 'rule', 'line', 'lines', 'cursor',
  'subscription', 'profile', 'catalog', 'journal', 'schedule', 'pinned', 'unit', 'seriesUnit', 'measure', 'ids', 'tax',
]);

const CONTACT_WORDS: Record<string, Say> = {
  kind: word('auditlog.value.contact', ['customer', 'supplier', 'both', 'other']),
  legal_name: plain,
  tax_id_kind: () => null,
  tax_id: plain,
  phone: plain,
  email: plain,
  address: plain,
  notes: plain,
  credit_days: plain,
  credit_limit_minor: money,
};

type Spoken = { label: string; say: Say } | null;

/** Rutas con apellido: `field:<id>`, `occurrence:<fecha>`. */
export const PREFIXES: Record<string, (rest: string, c: Change, ctx: ChangeContext) => Spoken> = {
  field: (id, _c, ctx) => {
    const field = ctx.fields.find((f) => f.id === id);
    return { label: field?.label ?? ctx.t('auditlog.path.field'), say: (v, x) => fieldValueText(v, field, x) };
  },
  budget: (_rest, _c, ctx) => ({ label: ctx.t('auditlog.path.budget'), say: money }),
  /** La fecha de un fijo: su valor es el estado o, si se anotó, el movimiento que la cumplió. */
  occurrence: (date, _c, ctx) => ({
    label: ctx.t('auditlog.path.occurrence', { date: day(date, ctx) ?? date }),
    say: (v, x) => (empty(v) ? x.t('auditlog.value.pending') : x.t(`auditlog.value.${v === 'skipped' || v === 'pending' ? v : 'posted'}`)),
  }),
  tax: (id, _c, ctx) => ({ label: named('tax')(id, ctx) ?? ctx.t('auditlog.path.tax'), say: (v, x) => (isObj(v) ? money(v['amountMinor'], x) : null) }),
  taxes: (direction, _c, ctx) => ({ label: ctx.t(direction === 'in' ? 'auditlog.path.taxes_in' : 'auditlog.path.taxes_out'), say: taxNames }),
  contact: (column, _c, ctx) => {
    const say = CONTACT_WORDS[column];
    return say === undefined ? null : { label: ctx.t(`auditlog.path.contact.${column}`), say };
  },
  fiscal: (column, _c, ctx) => (column === 'purchase_type' || column === 'income_type' ? { label: ctx.t(`auditlog.path.${column}`), say: plain } : null),
  /** A qué cuenta contable va, o desde qué día. El nombre de la cuenta contable ya lo dice la frase. */
  link: (rest, _c, ctx) => (rest.endsWith(':from') ? { label: ctx.t('auditlog.path.link_from'), say: day } : null),
  /** Una línea de una deuda: su monto al nacer, su estado al anularse. */
  entry: (_id, c, ctx) => ({
    label: ctx.t(isObj(c.new) && c.new['kind'] === 'charge' ? 'auditlog.path.charge' : isObj(c.new) ? 'auditlog.path.payment' : 'auditlog.path.entry'),
    say: (v, x) => (isObj(v) ? money(v['amountMinor'], x) : word('auditlog.value', ['active', 'voided'])(v, x)),
  }),
  attachment: (_id, _c, ctx) => ({ label: ctx.t('auditlog.path.attachment'), say: (v, x) => (!isObj(v) ? null : v['removed'] === true ? x.t('auditlog.value.removed') : plain(v['name'], x)) }),
  voucher: (_id, _c, ctx) => ({ label: ctx.t('auditlog.path.voucher'), say: (v, x) => (v === 'none' ? null : plain(v, x)) }),
  member: (n, _c, ctx) => ({ label: ctx.t('auditlog.path.member', { n }), say: plain }),
  paid: (rest, _c, ctx) => {
    const [round = '', n = ''] = rest.split(':');
    return { label: ctx.t('auditlog.path.paid', { round, n }), say: yesNo };
  },
  module: (key, _c, ctx) => ({ label: ctx.t(`common.module.${key}`), say: (v, x) => (empty(v) ? null : x.t(v === true ? 'auditlog.value.on' : 'auditlog.value.off')) }),
  /** Cómo cuenta el tiempo este espacio: el día del mes, el de la semana y el mes del año fiscal, por su nombre. */
  setting: (key, _c, ctx) => ({
    label: ctx.t(`auditlog.setting.${key}`),
    say: (v, x) => (typeof v !== 'number' ? plain(v, x) : key === 'period.weekStart' ? formatWeekdayName(v) : key === 'books.fiscalYearStart' ? formatMonthName(v) : String(v)),
  }),
};

export function fieldValueText(v: unknown, field: Field | undefined, ctx: ChangeContext): string | null {
  if (empty(v)) return null;
  // Las fusiones guardan solo el id de la opción.
  if (!isObj(v)) return field?.type === 'list' ? (field.options.find((o) => o.id === v)?.label ?? null) : plain(v, ctx);
  switch (v['type']) {
    case 'list':
      return field?.options.find((o) => o.id === v['optionId'])?.label ?? null;
    case 'bool':
      return yesNo(v['value'], ctx);
    case 'date':
      return day(v['value'], ctx);
    default:
      return plain(v['value'], ctx);
  }
}

/**
 * Un cambio como línea legible, o `null` si no se enseña: lo que la frase de la entrada ya dice, los identificadores, y
 * cualquier ruta que todavía no tenga palabras.
 */
export function describeChange(c: Change, ctx: ChangeContext): ChangeLine | null {
  if (SILENT.has(c.path)) return null;
  const at = c.path.indexOf(':');
  const say = at < 0 ? PATHS[c.path] : undefined;
  const spoken: Spoken = at < 0 ? (say === undefined ? null : { label: ctx.t(`auditlog.path.${c.path}`), say }) : (PREFIXES[c.path.slice(0, at)]?.(c.path.slice(at + 1), c, ctx) ?? null);
  if (spoken === null) return null;
  return { label: spoken.label, old: spoken.say(c.old, ctx), new: spoken.say(c.new, ctx), path: c.path };
}

/** Acciones cuyo detalle por fila no se enseña (están resumidas en el mensaje y pueden ser cientos). */
const SUMMARY_ONLY: readonly AuditAction[] = ['batch_create', 'batch_void', 'batch_restore', 'import', 'demo_seed', 'template_apply', 'backup_restore', 'workspace_import'];

/**
 * Líneas de detalle de una entrada: en ediciones, cada valor que cambió; en anulaciones, solo el motivo (el estado ya lo
 * dice el mensaje). Las acciones de lote no listan filas. Lo que se repite igual (los dos lados de una transferencia, cien
 * movimientos con el mismo cambio) sale una vez.
 */
export function changeLines(e: AuditEntry, ctx: ChangeContext): ChangeLine[] {
  if (SUMMARY_ONLY.includes(e.action) || e.action === 'create' || e.action === 'restore') return [];
  const lines = new Map<string, ChangeLine>();
  for (const c of e.changes) {
    if (e.action === 'void' && c.path !== 'void_reason') continue;
    const line = describeChange(c, ctx);
    if (line === null || line.old === line.new) continue;
    lines.set(JSON.stringify([line.label, line.old, line.new]), line);
  }
  return [...lines.values()];
}

/** Clave del rótulo de la acción: «Anotado» es solo de movimientos; crear una vista, un campo o una cuenta es «Creación». */
export function actionLabelKey(e: Pick<AuditEntry, 'action' | 'entityType'>): string {
  const recorded = e.entityType === 'transaction' || e.entityType === 'transfer' || e.entityType === 'split' || e.entityType === 'batch' || e.entityType === null;
  return e.action === 'create' && !recorded ? 'action.created' : `action.${e.action}`;
}

/** Solo parámetros que el texto puede interpolar (el resto, objetos o booleanos, no). Con `ctx`, las fechas en palabras. */
export function textParams(params: AuditEntry['params'], ctx?: ChangeContext): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (typeof v === 'number') out[k] = v;
    else if (typeof v === 'string') out[k] = ctx !== undefined && DATED.test(v) ? (day(v, ctx) ?? v) : v;
  }
  return out;
}
const DATED = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/;

/** Lo que en la ficha de la propia cosa sobra repetir: en la de un movimiento, «Anulado» y no «Se anuló el n.º 12: Luz». */
const OWN = /^audit\.(tx|transfer|opening)\.(create|edit|void|restore)$/;

/** Una entrada dicha dentro de la ficha a la que pertenece: corta si va de ella, la frase entera si va de algo más. */
export function entryText(e: AuditEntry, ctx: ChangeContext): string {
  const label = ctx.t(`auditlog.${actionLabelKey(e)}`);
  if (OWN.test(e.message)) return label;
  const message = ctx.t(e.message, textParams(e.params, ctx));
  return message === e.message || message.startsWith('⟦') ? label : message;
}

/** De la primera a la última. Dos del mismo instante salen como se escribieron: el alta delante. */
export function oldestFirst(entries: readonly AuditEntry[]): AuditEntry[] {
  const born = (e: AuditEntry) => (e.changes.some((c) => c.path === '*') || e.action === 'create' || e.action === 'batch_create' ? 0 : 1);
  return [...entries].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : born(a) - born(b)));
}
