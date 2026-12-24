// El historial en palabras: cada línea que guarda el núcleo (`path`, antes, después) como «Monto  RD$1,500.00 →
// RD$1,850.00». Una sola traducción para la pantalla Historial y para el pie de cada ficha. Una ruta que no tenga aquí
// sus palabras no se enseña nunca cruda: `changes.test.ts` lee el núcleo y falla si falta alguna.
import { COUNTRY_CODES, countryNumeric, isIsoDate, toIsoDate } from '../../core';
import type { AuditAction, AuditEntry, Field, Id, IsoDate, Minor, ScheduleRule } from '../../core';
import { formatDate, formatMonthName, formatWeekdayName, getLocale } from '../../i18n/format';
import { clientName } from '../proposals/who';
import { ruleWords } from './ruleWords';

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
const dayText = (v: unknown, ctx: Pick<ChangeContext, 'formatDate'>): string | null => {
  if (typeof v !== 'string' || v === '') return null;
  if (isIsoDate(v)) return ctx.formatDate(v);
  const at = new Date(v);
  return Number.isNaN(at.getTime()) ? null : ctx.formatDate(toIsoDate(at));
};
const day: Say = dayText;
const yesNo: Say = (v, ctx) => (empty(v) ? null : ctx.t(v === true || v === 1 ? 'auditlog.value.yes' : 'auditlog.value.no'));
/** El día de una tarjeta: el 31 es «el último», tenga el mes los días que tenga. */
function cardDay(v: unknown, ctx: ChangeContext): string | null {
  return v === 31 ? ctx.t('accounts.card.lastDay') : plain(v, ctx);
}
/** Uno de una lista cerrada: su clave es `prefijo.valor`. */
const word = (prefix: string, values: readonly string[]): Say => (v, ctx) => (typeof v === 'string' && values.includes(v) ? ctx.t(`${prefix}.${v}`) : null);
/** Cada cuánto, dicho igual que en Por venir. */
const rule: Say = (v, ctx) => (isObj(v) ? ruleWords(v as unknown as ScheduleRule, ctx.t) : null);
const named = (type: 'account' | 'tax'): Say => (v, ctx) => (typeof v === 'string' ? (ctx.nameOf?.(type, v) ?? null) : null);
/** Una opción de lista por su id (la persona de una factura, la categoría de un cargo). */
const option: Say = (v, ctx) => (typeof v === 'string' ? (ctx.fields.flatMap((f) => f.options).find((o) => o.id === v)?.label ?? null) : null);
const taxNames: Say = (v, ctx) => {
  const names = Array.isArray(v) ? v.flatMap((id) => named('tax')(id, ctx) ?? []) : [];
  return names.length === 0 ? null : names.join(', ');
};

/** Un código de los de la DGII, con sus palabras: la clave es `prefijo.número`. */
const coded = (prefix: string): Say => (v, ctx) => (typeof v === 'number' ? ctx.t(`${prefix}.${v}`) : null);
const purchaseType = coded('taxes.type.purchase');
const incomeType = coded('taxes.type.income');
/** `2026-07` → «julio de 2026». */
const month: Say = (v) => (typeof v === 'string' && /^\d{4}-\d{2}$/.test(v) ? `${formatMonthName(Number(v.slice(5)))} de ${v.slice(0, 4)}` : null);
const country: Say = (v, ctx) => {
  const code = COUNTRY_CODES.find((c) => countryNumeric(c) === v);
  return code === undefined ? plain(v, ctx) : (new Intl.DisplayNames([getLocale()], { type: 'region' }).of(code) ?? code);
};
/** Lo calculado que falta confirmar. */
const estimated: Say = (v, ctx) =>
  Array.isArray(v) && v.length > 0 ? v.map((x) => ctx.t(`auditlog.value.estimated.${String(x)}`)).join(', ') : ctx.t('auditlog.value.estimated.none');

/** Lo que un comprobante guarda junto en `details`, dato por dato. Lo que no está aquí no se dice o ya tiene su línea. */
const EXTRAS: Record<string, { label: string; say: Say } | undefined> = {
  issuerTaxId: { label: 'auditlog.path.issuer_tax_id', say: plain },
  paymentMethod: { label: 'auditlog.path.payment_method', say: coded('auditlog.value.payment') },
  isrType: { label: 'auditlog.path.isr_type', say: coded('auditlog.value.isr') },
  withholdingBox: { label: 'auditlog.path.withholding_box', say: (v, ctx) => (typeof v === 'number' ? ctx.t('taxes.box', { box: v }) : null) },
  vatUse: { label: 'auditlog.path.vat_use', say: word('auditlog.value.vatUse', ['exports', 'goods', 'services']) },
  costReason: { label: 'auditlog.path.cost_reason', say: word('auditlog.value.costReason', ['exempt', 'building', 'other']) },
  estimated: { label: 'auditlog.path.estimated', say: estimated },
  'foreign.country': { label: 'auditlog.path.foreign_country', say: country },
  'foreign.serviceDetail': { label: 'auditlog.path.foreign_service', say: coded('taxes.service') },
  'foreign.related': { label: 'auditlog.path.foreign_related', say: yesNo },
  'foreign.person': { label: 'auditlog.path.foreign_person', say: word('taxes.person', ['company', 'natural']) },
  'foreign.concept': { label: 'auditlog.path.foreign_concept', say: word('taxes.foreign.concept', ['other', 'royalties', 'digital']) },
};

/** Una línea de `details` por cada dato que guarda. */
function spread(c: Change): Change[] {
  if (c.path !== 'details') return [c];
  const read = (v: unknown): Record<string, unknown> => {
    const o = typeof v === 'string' && v !== '' ? (JSON.parse(v) as unknown) : v;
    if (!isObj(o)) return {};
    const { foreign, ...rest } = o;
    return isObj(foreign) ? { ...rest, ...Object.fromEntries(Object.entries(foreign).map(([k, x]) => [`foreign.${k}`, x])) } : rest;
  };
  const [old, now] = [read(c.old), read(c.new)];
  return Object.keys({ ...old, ...now })
    .filter((k) => JSON.stringify(old[k]) !== JSON.stringify(now[k]))
    .map((k) => ({ ...c, path: `extra:${k}`, old: old[k], new: now[k] }));
}

/** Rutas con nombre propio. La clave de su rótulo es `auditlog.path.<ruta>`, salvo las de `LABELS`. */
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
  proportional_minor: money,
  amount_is_estimate: yesNo,
  date: day,
  target_date: day,
  due_date: day,
  issue_date: day,
  doc_date: day,
  valid_to: day,
  trial_ends_on: day,
  archived_at: day,
  deactivated_at: day,
  report_month: month,
  closing_day: cardDay,
  due_day: cardDay,
  rule,
  kind: word('ui.kind', ['income', 'expense', 'transfer', 'opening']),
  direction: word('auditlog.value', ['in', 'out']),
  applies_to: word('auditlog.value', ['in', 'out', 'both']),
  status: word('auditlog.value', ['active', 'voided', 'open', 'done', 'draft', 'issued', 'discarded', 'pending', 'posted', 'skipped']),
  mode: word('upcoming.mode', ['auto', 'confirm']),
  type: word('accounts.type', ['cash', 'bank', 'card', 'savings', 'wallet', 'other']),
  name: plain,
  label: plain,
  code: plain,
  description: plain,
  notes: plain,
  void_reason: plain,
  void_code: (v, ctx) => (typeof v === 'number' ? ctx.t(`invoices.void.code.${v}`) : null),
  answer: plain,
  modifies: plain,
  fiscal_number: plain,
  purchase_type: purchaseType,
  income_type: incomeType,
  account_id: named('account'),
  to_account_id: named('account'),
  contact_option_id: option,
  category_option_id: option,
  holder_option_id: option,
  showInList: yesNo,
  /** La pregunta que se cierra o se vuelve a abrir. */
  text: plain,
};

/** Lo que se llama igual que en la pantalla donde se cambia. */
const LABELS: Record<string, string> = {
  label: 'auditlog.path.name',
  contact_option_id: 'contacts.who',
  mode: 'upcoming.fact.mode',
  amount_is_estimate: 'upcoming.form.estimate',
  closing_day: 'accounts.card.closingDay',
  due_day: 'accounts.card.dueDay',
  holder_option_id: 'sans.form.holder',
  showInList: 'settings.field.showInList',
};
/** Con qué clave se rotula una ruta con nombre. */
export const labelKey = (path: string): string => LABELS[path] ?? `auditlog.path.${path}`;

/**
 * Lo que no le dice nada a nadie (una marca interna, un identificador) o ya está en la frase de la entrada: «Se pausó
 * Luz». Con dos puntos, todas las de ese apellido.
 */
export const SILENT: ReadonlySet<string> = new Set([
  '*', 'closed_at', 'deleted_at', 'voided_at', 'voided', 'paused_at', 'ended_at', 'cancelled_on', 'settled_as', 'active', 'merged_into_id', 'debt_id', 'moved_to', 'moved_from', 'color', 'icon', 'sort', 'sort_order',
  'recipe', 'line', 'lines', 'cursor', 'subscription', 'profile', 'catalog', 'journal', 'schedule', 'pinned', 'unit', 'seriesUnit', 'measure', 'ids', 'tax', 'details', 'entry:', 'voucher:', 'occurrence:', 'sequence:',
]);

/** La ficha de una persona, con los mismos nombres que en su pantalla. Lo que no está (qué tipo de documento es) no se enseña. */
const SHEET: Record<string, { label: string; say: Say } | undefined> = {
  legal_name: { label: 'contacts.legalName', say: plain },
  tax_id: { label: 'contacts.taxId', say: plain },
  phone: { label: 'contacts.phone', say: plain },
  email: { label: 'contacts.email', say: plain },
  address: { label: 'contacts.address', say: plain },
  notes: { label: 'contacts.notes', say: plain },
  credit_days: { label: 'contacts.creditDays', say: (v, ctx) => (typeof v === 'number' ? ctx.t('contacts.days', { n: v }) : null) },
  credit_limit_minor: { label: 'contacts.limit', say: money },
};

type Spoken = { label: string; say: Say } | null;

/** Rutas con apellido: `field:<id>`, `occurrence:<fecha>`. */
export const PREFIXES: Record<string, (rest: string, c: Change, ctx: ChangeContext) => Spoken> = {
  field: (id, _c, ctx) => {
    const field = ctx.fields.find((f) => f.id === id);
    return { label: field?.label ?? ctx.t('auditlog.path.field'), say: (v, x) => fieldValueText(v, field, x) };
  },
  budget: (_rest, _c, ctx) => ({ label: ctx.t('auditlog.path.budget'), say: money }),
  tax: (id, _c, ctx) => ({ label: named('tax')(id, ctx) ?? ctx.t('auditlog.path.tax'), say: (v, x) => (isObj(v) ? money(v['amountMinor'], x) : null) }),
  taxes: (direction, _c, ctx) => ({ label: ctx.t(direction === 'in' ? 'auditlog.path.taxes_in' : 'auditlog.path.taxes_out'), say: taxNames }),
  contact: (column, _c, ctx) => {
    const known = SHEET[column];
    return known === undefined ? null : { label: ctx.t(known.label), say: known.say };
  },
  fiscal: (column, _c, ctx) =>
    column === 'purchase_type' || column === 'income_type' ? { label: ctx.t(`auditlog.path.${column}`), say: column === 'purchase_type' ? purchaseType : incomeType } : null,
  extra: (key, _c, ctx) => {
    const known = EXTRAS[key];
    return known === undefined ? null : { label: ctx.t(known.label), say: known.say };
  },
  /** A qué cuenta contable va, o desde qué día. El nombre de la cuenta contable ya lo dice la frase. */
  link: (rest, _c, ctx) => (rest.endsWith(':from') ? { label: ctx.t('auditlog.path.link_from'), say: day } : null),
  attachment: (_id, _c, ctx) => ({ label: ctx.t('auditlog.path.attachment'), say: (v, x) => (!isObj(v) ? null : v['removed'] === true ? x.t('auditlog.value.removed') : plain(v['name'], x)) }),
  member: (n, _c, ctx) => ({ label: ctx.t('auditlog.path.member', { n }), say: plain }),
  paid: (rest, _c, ctx) => {
    const [round = '', n = ''] = rest.split(':');
    // Lo que se guarda es el día en que pagó; con un sí o un no, se dice eso.
    return { label: ctx.t('auditlog.path.paid', { round, n }), say: (v, x) => { if (typeof v === 'boolean') return yesNo(v, x); const on = dayText(v, x); return on === null ? null : x.t('auditlog.value.paidOn', { date: on }); } };
  },
  module: (key, _c, ctx) => ({ label: ctx.t(`common.module.${key}`), say: (v, x) => (empty(v) ? null : x.t(v === true ? 'auditlog.value.on' : 'auditlog.value.off')) }),
  /** Cómo cuenta el tiempo este espacio: el día del mes, el de la semana y el mes del año fiscal, por su nombre. */
  setting: (key, _c, ctx) => ({
    label: ctx.t(`auditlog.setting.${key}`),
    say: (v, x) =>
      typeof v !== 'number' ? plain(v, x)
      : key === 'period.weekStart' ? formatWeekdayName(v)
      : key === 'books.fiscalYearStart' ? formatMonthName(v)
      : key === 'signals.minMinor' ? x.formatMoney(v)
      : String(v),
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
  const at = c.path.indexOf(':');
  if (SILENT.has(at < 0 ? c.path : c.path.slice(0, at + 1))) return null;
  const say = at < 0 ? PATHS[c.path] : undefined;
  const spoken: Spoken = at < 0 ? (say === undefined ? null : { label: ctx.t(labelKey(c.path)), say }) : (PREFIXES[c.path.slice(0, at)]?.(c.path.slice(at + 1), c, ctx) ?? null);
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
  for (const c of e.changes.flatMap(spread)) {
    if ((e.action === 'void' || e.action === 'discard') && c.path !== 'void_reason') continue;
    const line = describeChange(c, ctx);
    if (line === null) continue;
    // Con los montos ocultos, el de antes y el de ahora se leen igual: que cambió se dice de todos modos.
    const masked = line.old !== null && c.old !== c.new && /minor$|^budget:/i.test(c.path);
    if (line.old === line.new && !masked) continue;
    lines.set(JSON.stringify([line.label, line.old, line.new]), line);
  }
  // Las notas, al final: son lo más largo y lo que menos se compara.
  return [...lines.values()].sort((a, b) => Number(a.path === 'notes') - Number(b.path === 'notes'));
}

/** Clave del rótulo de la acción: «Anotado» es solo de movimientos; crear una vista, un campo o una cuenta es «Creación». */
export function actionLabelKey(e: Pick<AuditEntry, 'action' | 'entityType'>): string {
  const recorded = e.entityType === 'transaction' || e.entityType === 'transfer' || e.entityType === 'split' || e.entityType === 'batch' || e.entityType === null;
  // «Reabrir» es de un mes o de una deuda: no es lo mismo.
  if (e.action === 'reopen' && e.entityType === 'debt') return 'action.reopen_debt';
  // Poner o cobrar un san no es registrar un fijo: puede no haber ninguno.
  if (e.action === 'post' && e.entityType === 'san') return 'action.post_san';
  return e.action === 'create' && !recorded ? 'action.created' : `action.${e.action}`;
}

/** Solo parámetros que el texto puede interpolar (el resto, objetos o booleanos, no). Una fecha va escrita como se lee. */
export function textParams(params: AuditEntry['params'], ctx: Pick<ChangeContext, 'formatDate'> = { formatDate }): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (typeof v === 'number') out[k] = v;
    else if (typeof v === 'string') out[k] = DATED.test(v) ? (dayText(v, ctx) ?? v) : v;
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

/**
 * «Con Claude», si lo hizo un asistente; si entró por la terminal o por el teléfono, también se dice. Lo que la persona
 * anota en la app no lleva firma: es su libro.
 */
export function withWhom(e: Pick<AuditEntry, 'author'>, t: ChangeContext['t']): string | null {
  if (e.author === undefined) return null;
  const { via, client } = e.author;
  const name = clientName(client, t);
  if (via === 'cli' || via === 'android') return name === '' ? t(`auditlog.with.${via}`) : t(`auditlog.with.${via}.named`, { name });
  return name === '' ? t('auditlog.with.unnamed') : t('auditlog.with', { name });
}

/** De la primera a la última. Dos del mismo instante salen como se escribieron: el alta delante. */
export function oldestFirst(entries: readonly AuditEntry[]): AuditEntry[] {
  const born = (e: AuditEntry) => (e.changes.some((c) => c.path === '*') || e.action === 'create' || e.action === 'batch_create' ? 0 : 1);
  return [...entries].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : born(a) - born(b)));
}

/** Cómo se llama lo que se tocó, si la entrada lo guarda. */
export const entryName = (e: Pick<AuditEntry, 'params'>): string | null =>
  [...QUOTED, 'number'].map((key) => e.params?.[key]).find((v): v is string => typeof v === 'string' && v.trim() !== '') ?? null;

/** Con qué parámetro termina la frase: lo que se anotó, tras dos puntos; una cosa con nombre, entre comillas. */
const AFTER_COLON = ['description', 'memo', 'text'] as const;
const QUOTED = ['name', 'description', 'label'] as const;
/** «Se cambiaron los datos de «María»», partida, no puede quedarse en «Se cambiaron los datos de». */
const LOOSE_END = / (de|del|a|al|en|con|para)$/;

/**
 * La misma frase, en dos: de qué cosa va («Alquiler del local») y qué se le hizo («Se creó el fijo»). Si el nombre no
 * cierra la frase, va entera como título y no hay segunda parte.
 */
export function entryParts(e: Pick<AuditEntry, 'action' | 'entityType' | 'message' | 'params'>, ctx: Pick<ChangeContext, 't' | 'formatDate'>): { title: string; did: string | null } {
  const params = textParams(e.params, ctx);
  const said = ctx.t(e.message, params);
  // Un mensaje sin texto no enseña su clave: se cae al nombre de la acción.
  if (said === e.message || said.startsWith('⟦')) return { title: ctx.t(`auditlog.${actionLabelKey(e)}`), did: null };
  const cut = (tail: string, name: string) => ({ title: name, did: said.slice(0, -tail.length).trimEnd().replace(LOOSE_END, '') });
  for (const key of AFTER_COLON) {
    const name = String(params[key] ?? '').trim();
    if (name !== '' && said.endsWith(`: ${name}`)) return cut(`: ${name}`, name);
  }
  if (said.startsWith('Se ')) {
    for (const key of QUOTED) {
      const name = String(params[key] ?? '').trim();
      if (name !== '' && said.endsWith(`«${name}»`)) return cut(`«${name}»`, name);
    }
  }
  // Un movimiento sin concepto: «Se anotó el n.º 12», sin los dos puntos colgando.
  return { title: said.replace(/:\s*$/, ''), did: null };
}

/** Si la frase ya dice ese valor, tal cual y no como trozo de otro («20» no está en «2026»). */
export const says = (sentence: string, value: string): boolean =>
  ` ${sentence} `.split(value).some((before, i, all) => i < all.length - 1 && !/[\p{L}\p{N}]$/u.test(before) && !/^[\p{L}\p{N}]/u.test(all[i + 1]!));

/** Con qué parámetros dice la frase un antes y un después: un cambio de nombre o una fusión. */
const RENAMES = [['oldName', 'name'], ['oldLabel', 'label'], ['sourceLabel', 'targetLabel']] as const;
const NAMING: ReadonlySet<string> = new Set(['name', 'label', 'description']);

/**
 * Las líneas que añaden algo a la frase de la entrada. Lo puesto de nuevo que ella ya dice, y el antes y después que
 * cuenta entero, no se repiten debajo. Se compara con lo que se hizo, no con el nombre de la cosa: poner la categoría
 * «Farmacia» a un gasto que se llama «Farmacia» sí es un cambio.
 */
export function newsLines(e: AuditEntry, ctx: ChangeContext): ChangeLine[] {
  const { title, did } = entryParts(e, ctx);
  const p = e.params ?? {};
  return changeLines(e, ctx).filter((l) => {
    if (l.new === null) return true;
    if (l.old !== null) return !RENAMES.some(([from, to]) => p[from] === l.old && p[to] === l.new);
    return !(says(did ?? title, l.new) || (NAMING.has(l.path) && l.new === title));
  });
}

/** Más larga que esto, una línea de cambio ya no cabe en un renglón. */
export const LONG_CHANGE = 28;

/** En una lista, de dos textos largos que empiezan igual se enseña desde donde cambian: si no, el corte se come el cambio. */
export function fromChange(old: string, now: string): [string, string] {
  let same = 0;
  while (same < old.length && old[same] === now[same]) same += 1;
  const cut = same > LONG_CHANGE ? old.lastIndexOf(' ', same - 12) : -1;
  return cut > 0 ? [`…${old.slice(cut + 1)}`, `…${now.slice(cut + 1)}`] : [old, now];
}
