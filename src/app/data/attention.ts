// De cada asunto del registro (cuadra.attention) a una línea que se lee y se abre. Es la única: Pendientes, la tarjeta de
// Inicio, los avisos del sistema y el cierre dicen el mismo asunto con las mismas palabras.
import { attentionAmount, monthKey, shiftMonth, waitingCount, type AttentionItem, type AttentionKind, type Id, type IsoDate, type Minor, type OccurrenceRef, type ScheduleKind, type TxFilter } from '../../core';
import { t } from '../../i18n';
import { formatMonthName, formatRelativeDay, formatShortDate, getLocale } from '../../i18n/format';
import { entityPath, hasScreen } from '../registry/entities';
import { hrefFor } from '../registry/links';
import type { DestinationId } from '../registry/types';
import { ageText } from './backupAge';
import { blockText } from './blockText';
import { movementsHref } from './txFilterUrl';

/** Cuándo toca. `first`: el libro está dañado, y va delante de todo. */
export type AttentionGroup = 'first' | 'late' | 'today' | 'soon' | 'whenever';
const GROUPS: readonly AttentionGroup[] = ['first', 'late', 'today', 'soon', 'whenever'];

export interface AttentionLine {
  id: string;
  kind: AttentionKind;
  group: AttentionGroup;
  /** Qué es: el nombre de la cosa siempre que lo tenga. */
  title: string;
  /** Desde cuándo o por qué. `null`: el título ya lo dice todo. */
  detail: string | null;
  /** El detalle solo dice que es hoy: dentro del grupo «Hoy» sobra. */
  onlyToday: boolean;
  /** Adonde se resuelve. */
  href: string;
  /** La cifra del asunto, si tiene una sola. `flow`: si es dinero que entra o que sale. */
  minor: Minor | null;
  flow: ScheduleKind | null;
  /** El monto cambia cada vez y esto es una idea. */
  estimate: boolean;
  /** Los asuntos que junta. Lo que se pospone o se anota sale de aquí. */
  items: readonly AttentionItem[];
}

/** Hasta aquí, cada cosa con su nombre. Con más del mismo tipo se dicen en una línea. */
const APART = 4;
/** Su detalle es solo la fecha. */
const ONLY_DATE: ReadonlySet<AttentionKind> = new Set(['schedule_due', 'debt_due', 'card_due']);
/** Estos dicen cuántos son, nunca cuáles. */
const COUNTED: ReadonlySet<AttentionKind> = new Set(['signal']);

/** Adonde lleva cada destino en este espacio (`undefined`: aún no tiene pantallas aquí, y su asunto no se enseña). */
export type Landing = (destination: DestinationId) => string | undefined;

const facts = (it: AttentionItem) => ({ ...it.facts, n: it.count });
const everySide = (items: readonly AttentionItem[]): Id[] => items.flatMap((it) => [String(it.facts['earlierId']), String(it.facts['laterId'])]);

const names = (list: readonly string[]): string => new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(list);

/** «noviembre», «noviembre de 2025» si no es de este año, «2025» si es un año entero. */
export function monthLabel(period: string, today: IsoDate): string {
  const [year = '', month] = period.split('-');
  if (month === undefined) return year;
  const name = formatMonthName(Number(month));
  return year === today.slice(0, 4) ? name : t('attention.monthOf', { month: name, year });
}

/** «Vence hoy», «Venció el 17 dic», «Vence el 27 dic». */
function dueText(date: IsoDate, today: IsoDate): string {
  return date === today ? t('attention.due.today') : t(date < today ? 'attention.due.past' : 'attention.due.on', { date: formatShortDate(date, today) });
}

/** Una fecha sin resolver de un fijo, o varias del mismo. */
function fixedDetail(items: readonly AttentionItem[], today: IsoDate): string {
  const [it] = items as [AttentionItem];
  const date = formatShortDate(it.date!, today);
  if (items.length > 1) return t('attention.schedule_due.dates', { n: items.length, date });
  if (it.date === today) return t(it.facts['kind'] === 'expense' ? 'attention.due.today' : 'attention.due.arrives');
  return t('attention.schedule_due.since', { date });
}

function textOf(items: readonly AttentionItem[], today: IsoDate): Pick<AttentionLine, 'title' | 'detail'> {
  const [it] = items as [AttentionItem];
  const key = `attention.${it.kind}`;
  const plain = (detail: string | null = null, title = t(key, facts(it))) => ({ title, detail });
  switch (it.kind) {
    case 'schedule_due':
      return plain(fixedDetail(items, today));
    case 'schedule_held':
      // Con varias fechas manda el motivo de la más vieja, que es la que se abre.
      return plain(t(items.length > 1 ? `${key}.dates` : `${key}.why`, { n: items.length, why: blockText(t, String(it.facts['reason'])) }));
    case 'debt_due':
      return plain(dueText(it.date!, today), t(`${key}.${it.facts['side']}`, facts(it)));
    case 'card_due':
      return plain(dueText(it.date!, today));
    case 'invoice_overdue':
      return plain(`${dueText(it.date!, today)} · ${it.facts['name']}`);
    case 'integrity_failed':
    case 'forecast_short':
      return plain(t(`${key}.detail`), t(key, { ...facts(it), date: formatShortDate(it.date!, today) }));
    case 'batch_unbalanced':
      return plain(t(`${key}.detail`));
    case 'statement_open':
      return plain(t(`${key}.since`, { since: formatRelativeDay(String(it.facts['since']), today) }));
    case 'period_open':
      return plain(null, t(key, { month: monthLabel(String(it.facts['month']), today) }));
    case 'duplicate':
      if (it.count > 1) return plain(t(`${key}.batch.detail`), t(`${key}.batch`, facts(it)));
      return plain(t(`${key}.detail`), t(key, it.facts['description'] === '' ? { description: t(`ui.kind.${it.facts['kind']}`) } : facts(it)));
    case 'backup_overdue':
      return plain(it.facts['daysSince'] === undefined ? t(`${key}.never`) : t(`${key}.last`, { age: ageText(Number(it.facts['daysSince'])).toLocaleLowerCase(getLocale()) }));
    case 'filing_due':
      return plain(it.facts['confirmed'] === 1 ? dueText(it.date!, today) : t(`${key}.confirm`), t(key, { name: items.length === 1 ? t(`fiscal.obligation.${it.facts['obligation']}`) : names(items.map(obligationName)), period: monthLabel(String(it.facts['period']), today) }));
    default:
      return plain();
  }
}

/** «606», «IT-1»: las siglas, para nombrar varias juntas. */
export const obligationName = (it: AttentionItem): string => t(`attention.filing.${it.facts['obligation']}`);

/** La misma tabla o el mismo archivo cargado dos veces: lo que sobra es el lote, y en su ficha se anula entero. */
const isRepeatedBatch = (it: AttentionItem): boolean => it.kind === 'duplicate' && it.facts['batchId'] !== undefined;

/** Los movimientos que cuenta la línea: la lista que abre suma lo mismo. `null`: no son movimientos. */
export function attentionFilter(it: AttentionItem): TxFilter | null {
  const { from, to } = it.facts;
  const period = { ...(from === undefined ? {} : { from: String(from) }), to: String(to) };
  switch (it.kind) {
    case 'duplicate':
      return isRepeatedBatch(it) ? null : { ids: everySide([it]), period: { preset: 'all' } };
    case 'movement_unclassified':
      return { incomplete: true, period };
    case 'receipt_missing':
      return { receiptMissing: true, period };
    default:
      return null;
  }
}

export function attentionHref(ws: Id, it: AttentionItem, landing: string): string {
  const filter = attentionFilter(it);
  if (filter !== null) return movementsHref(ws, filter);
  switch (it.kind) {
    case 'duplicate':
      return `/e/${ws}/lotes/${it.facts['batchId']}`;
    case 'backup_overdue':
      return '/respaldo';
    case 'question_open':
      return `/e/${ws}/preguntas`;
    // Impuestos enseña en cada mes lo que vence el siguiente, sea del mes o del año.
    case 'filing_due':
      return it.date === null ? `/e/${ws}/impuestos` : hrefFor({ type: 'tax_month', id: shiftMonth(monthKey(it.date), -1) }, ws);
    case 'book_missing':
      return `/e/${ws}/importar`;
    case 'period_open':
      return `/e/${ws}/cierres`;
    case 'forecast_short':
      return `/e/${ws}/por-venir/proyeccion`;
    case 'goal_over_balance':
      return `/e/${ws}/por-venir/apartados`;
  }
  const { ref } = it;
  if (ref === null) return landing;
  // Por lo que es antes que por a qué apunta: la caja se cuenta, aunque hable de una cuenta como los otros dos.
  switch (it.kind) {
    case 'account_negative':
      return movementsHref(ws, { accountIds: [ref.id] });
    // Sin pantalla de conciliación, la cuenta enseña la que quedó a medias.
    case 'statement_open':
      return entityPath(ws, 'reconciliation', ref.id) ?? hrefFor({ type: 'account', id: String(it.facts['accountId']) }, ws);
    case 'cash_uncounted':
      return `${hrefFor(ref, ws)}/contar`;
    case 'schedule_due':
    case 'schedule_held':
    case 'account_unreconciled':
    case 'card_due':
    case 'debt_due':
    case 'invoice_overdue':
    case 'batch_unbalanced':
      return hrefFor(ref, ws);
    default:
      return landing;
  }
}

function moneyOf(it: AttentionItem): Pick<AttentionLine, 'minor' | 'flow'> {
  const minor = it.amountMinor;
  if (minor === null || isRepeatedBatch(it)) return { minor: null, flow: null };
  switch (it.kind) {
    case 'schedule_due':
    case 'schedule_held':
    case 'duplicate': {
      const kind = it.facts['kind'];
      return { minor, flow: kind === undefined ? null : (kind as ScheduleKind) };
    }
    case 'debt_due':
      return { minor, flow: it.facts['side'] === 'owe' ? 'expense' : 'income' };
    case 'invoice_overdue':
      return { minor, flow: 'income' };
    case 'batch_unbalanced':
      return { minor: Math.abs(minor), flow: minor < 0 ? 'expense' : 'income' };
    default:
      return { minor, flow: null };
  }
}

/** Cuándo toca: solo lo de ahora puede estar atrasado, y sin fecha es de hoy. */
function groupOf(it: AttentionItem, today: IsoDate): AttentionGroup {
  if (it.kind === 'integrity_failed') return 'first';
  if (it.urgency === 'now') return it.date !== null && it.date < today ? 'late' : 'today';
  return it.date !== null && it.date > today ? 'soon' : 'whenever';
}

const isFixed = (it: AttentionItem): boolean => it.kind === 'schedule_due' || it.kind === 'schedule_held';

/** Lo que nunca se separa: las fechas de un mismo fijo y lo que se presenta el mismo día por el mismo periodo. */
function togetherKey(it: AttentionItem): string {
  if (isFixed(it)) return `${it.kind}:${it.ref?.id}`;
  if (it.kind === 'filing_due') return `${it.kind}:${it.date}:${it.facts['confirmed']}:${it.facts['period']}`;
  return it.key;
}

/** Los del mismo tipo que se juntan cuando son muchos. Un fijo no: su monto tiene que verse antes de anotarlo. */
const crowdKey = (it: AttentionItem): string | null =>
  it.kind === 'schedule_due' || it.kind === 'filing_due' || isRepeatedBatch(it) ? null : it.kind === 'debt_due' ? `${it.kind}.${it.facts['side']}` : it.kind;

function groupBy<T>(list: readonly T[], keyOf: (it: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const it of list) out.set(keyOf(it), [...(out.get(keyOf(it)) ?? []), it]);
  return out;
}

/**
 * Lo pendiente, listo para leer: lo dañado, lo atrasado, lo de hoy, lo que viene y lo demás. Dentro de cada grupo,
 * el orden del registro (lo que viene, por fecha). La tarjeta de Inicio enseña las primeras y la hoja, todas.
 */
export function attentionLines(ws: Id, items: readonly AttentionItem[], landing: Landing, today: IsoDate): AttentionLine[] {
  const shown = items.filter((it) => landing(it.destination) !== undefined);
  const crowds = groupBy(shown.filter((it) => crowdKey(it) !== null), (it) => crowdKey(it)!);
  // Cuántas cosas distintas hay: cinco fechas de un mismo fijo son una.
  const things = (group: readonly AttentionItem[]): number => new Set(group.map(togetherKey)).size;
  const crowded = (it: AttentionItem): boolean => {
    const n = things(crowds.get(crowdKey(it) ?? '') ?? []);
    return n > APART || (n > 1 && COUNTED.has(it.kind));
  };
  const lines = [...groupBy(shown, (it) => (crowded(it) ? `many:${crowdKey(it)}` : togetherKey(it))).entries()].map(([key, group]): AttentionLine => {
    const [first] = group as [AttentionItem];
    const base = { id: key.startsWith('many:') ? key : first.key, kind: first.kind, group: groupOf(first, today), items: group, estimate: false };
    const to = landing(first.destination)!;
    if (key.startsWith('many:')) return { ...base, title: t(`attention.${crowdKey(first)}.many`, { n: COUNTED.has(first.kind) ? group.reduce((n, it) => n + it.count, 0) : things(group) }), detail: null, onlyToday: false, href: crowdHref(ws, first, group, to), minor: null, flow: null };
    const money = moneyOf(first);
    const href = attentionHref(ws, first, to);
    return {
      ...base,
      ...textOf(group, today),
      onlyToday: group.length === 1 && first.date === today && ONLY_DATE.has(first.kind),
      href: hasScreen(href) ? href : to,
      ...money,
      minor: money.minor === null || group.length === 1 ? money.minor : attentionAmount(group),
      estimate: group.some((it) => it.facts['estimate'] === 1),
    };
  });
  const when = (l: AttentionLine): string => (l.group === 'soon' ? (l.items[0]?.date ?? '') : '');
  return lines.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || when(a).localeCompare(when(b)));
}

/** Con muchas cosas del mismo tipo, la lista ya filtrada; si el destino no tiene una más precisa, su portada. */
function crowdHref(ws: Id, { kind, facts }: AttentionItem, group: readonly AttentionItem[], landing: string): string {
  switch (kind) {
    case 'duplicate':
      return movementsHref(ws, { ids: everySide(group), period: { preset: 'all' } });
    case 'batch_unbalanced':
      return `/e/${ws}/lotes?ver=descuadrados`;
    case 'invoice_overdue':
      return `/e/${ws}/facturas?ver=pendientes`;
    case 'debt_due':
      return `/e/${ws}/deudas?lado=${facts['side']}`;
    case 'goal_over_balance':
      return `/e/${ws}/por-venir/apartados`;
    default:
      return landing;
  }
}

/** Las fechas que se anotan tal cual con «Pagado». Una estimada o una que no se puede, no: se abre su ficha. */
export const postable = (line: Pick<AttentionLine, 'items'>): OccurrenceRef[] =>
  line.items.flatMap((it) => (it.kind === 'schedule_due' && it.ref?.type === 'schedule' && it.facts['estimate'] !== 1 ? [{ scheduleId: it.ref.id, dueDate: it.ref.dueDate ?? it.date! }] : []));

/** Lo que dice el número de la tarjeta, del destino y del icono de la app: solo lo de ahora. */
export const waitingLines = (items: readonly AttentionItem[], landing: Landing): number => waitingCount(items.filter((it) => landing(it.destination) !== undefined));

/** Cuántas cosas esperan en cada destino. Solo las de ahora: un número que nunca baja a cero se deja de mirar. */
export function attentionBadges(items: readonly AttentionItem[]): Partial<Record<DestinationId, number>> {
  const out: Partial<Record<DestinationId, number>> = {};
  for (const it of items) if (it.urgency === 'now') out[it.destination] = (out[it.destination] ?? 0) + it.count;
  return out;
}
