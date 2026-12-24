// De cada asunto del registro (cuadra.attention) a una línea que se lee y se abre. Es la única: Pendientes, la tarjeta de
// Inicio, los avisos del sistema y el cierre dicen el mismo asunto con las mismas palabras.
import { attentionAmount, attentionSide, monthKey, shiftMonth, waitingCount, type AttentionItem, type AttentionKind, type Id, type IsoDate, type Minor, type OccurrenceRef, type ScheduleKind, type TxFilter } from '../../core';
import { t } from '../../i18n';
import { formatMonthName, formatRelativeDay, formatShortDate, getLocale } from '../../i18n/format';
import { clientName } from '../proposals/who';
import { hasScreen } from '../registry/entities';
import { hrefFor, payCardPath, taxFixPath } from '../registry/links';
import type { DestinationId } from '../registry/types';
import { ageText } from './backupAge';
import { blockText } from './blockText';
import { dueText, scheduleText } from './dueText';
import { movementsHref } from './txFilterUrl';

/** Cuándo toca. `first`: el libro está dañado, y va delante de todo. */
export type AttentionGroup = 'first' | 'late' | 'today' | 'soon' | 'whenever';
const GROUPS: readonly AttentionGroup[] = ['first', 'late', 'today', 'soon', 'whenever'];

/** Lo siguiente que hay que hacer con un asunto, con su palabra exacta. */
export interface AttentionStep {
  /** `post`: se anota aquí mismo. `form`: abre su formulario con lo que se sabe ya puesto. `open`: lo mismo que tocar la fila. */
  does: 'post' | 'form' | 'open';
  word: string;
  href: string;
}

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
  /** Con quién es, si es con alguien. */
  who: { id: Id; name: string } | null;
  /** Su ficha, o la lista donde están todos. */
  href: string;
  step: AttentionStep;
  /** La cifra del asunto, si tiene una sola. `flow`: si es dinero que entra o que sale. */
  minor: Minor | null;
  flow: ScheduleKind | null;
  /** Si suma en lo que hay por cobrar (`in`) o por pagar (`out`). */
  side: 'in' | 'out' | null;
  /** El monto cambia cada vez y esto es una idea. */
  estimate: boolean;
  /** Los asuntos que junta. Lo que se pospone o se anota sale de aquí. */
  items: readonly AttentionItem[];
}

/** Hasta aquí, cada cosa con su nombre. Con más del mismo tipo se dicen en una línea. */
const APART = 4;
/** Su detalle es solo la fecha. */
const ONLY_DATE: ReadonlySet<AttentionKind> = new Set(['schedule_due', 'debt_due', 'card_due']);
/** Estos son con una persona o un negocio: se reconocen por su inicial, como en Personas. */
const WITH_SOMEONE: ReadonlySet<AttentionKind> = new Set(['debt_due', 'invoice_overdue']);
/** Tareas del libro que no apuran: desde la segunda, una sola línea que las abre todas. */
const CHORES: ReadonlySet<AttentionKind> = new Set(['batch_unbalanced', 'duplicate']);
/** Estos dicen cuántos son, nunca cuáles. */
const COUNTED: ReadonlySet<AttentionKind> = new Set(['signal', 'proposal_waiting']);

/** Adonde lleva cada destino en este espacio (`undefined`: aún no tiene pantallas aquí, y su asunto no se enseña). */
export type Landing = (destination: DestinationId) => string | undefined;

/** «n.º 3» no se parte entre dos renglones. */
const NO_BREAK = '\u00a0';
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

/** Una fecha sin resolver de un fijo, o varias del mismo. */
function fixedDetail(items: readonly AttentionItem[], today: IsoDate): string {
  const [it] = items as [AttentionItem];
  if (items.length > 1) return t('attention.schedule_due.dates', { n: items.length, date: formatShortDate(it.date!, today) });
  return scheduleText(it.facts['kind'], it.date!, today, t);
}

/** El título es el nombre de la cosa, el mismo que en su pantalla; qué hacer con ella lo dice su paso. */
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
    case 'card_due':
      return plain(dueText(it.date, today, t));
    case 'invoice_overdue':
      return plain(`${dueText(it.date, today, t)} · ${t('invoices.numbered', { kind: t('invoices.kind.invoice'), number: it.facts['number'] ?? '' }).replace(/ (?=\S+$)/, NO_BREAK)}`);
    case 'integrity_failed':
    case 'forecast_short':
      return plain(t(`${key}.detail`), t(key, { ...facts(it), date: formatShortDate(it.date!, today) }));
    case 'account_negative':
    case 'goal_over_balance':
    case 'batch_unbalanced':
      return plain(t(`${key}.detail`));
    case 'statement_open':
      return plain(t(`${key}.since`, { since: formatRelativeDay(String(it.facts['since']), today) }));
    case 'period_open':
      return plain(t(`${key}.detail`), t(key, { month: monthLabel(String(it.facts['month']), today) }));
    case 'duplicate':
      if (it.count > 1) return plain(t(`${key}.batch.detail`), t(`${key}.batch`, facts(it)));
      return plain(t(`${key}.detail`), t(key, it.facts['description'] === '' ? { description: t(`ui.kind.${it.facts['kind']}`) } : facts(it)));
    case 'backup_overdue':
      return plain(it.facts['daysSince'] === undefined ? t(`${key}.never`) : t(`${key}.last`, { age: ageText(Number(it.facts['daysSince'])).toLocaleLowerCase(getLocale()) }));
    case 'filing_due':
      return plain(it.facts['confirmed'] === 1 ? dueText(it.date, today, t) : t(`${key}.confirm`), t(key, { name: items.length === 1 ? t(`fiscal.obligation.${it.facts['obligation']}`) : names(items.map(obligationName)), period: monthLabel(String(it.facts['period']), today) }));
    case 'receipt_missing':
      return plain(null, t(it.facts['credit'] === undefined ? key : `${key}.credit`, facts(it)));
    case 'proposal_waiting':
      return plain(null, t(key, { ...facts(it), name: clientName(String(it.facts['name']), t) || t('assistant.someone') }));
    default:
      return plain();
  }
}

/** La palabra de cada asunto: la misma que dice el botón o el título de la pantalla que abre. */
const WORD: Record<AttentionKind, string> = {
  schedule_due: 'review', schedule_held: 'review', debt_due: 'collect', card_due: 'pay', invoice_overdue: 'collect', account_negative: 'review', integrity_failed: 'see',
  question_open: 'answer', proposal_waiting: 'review', filing_due: 'see', forecast_short: 'see', goal_over_balance: 'review', statement_open: 'resume', batch_unbalanced: 'review', duplicate: 'compare',
  period_open: 'close', backup_overdue: 'backup', account_unreconciled: 'see', cash_uncounted: 'see', receipt_missing: 'see', book_missing: 'see', movement_unclassified: 'see', signal: 'see',
};

/** Qué se hace con una línea sin salir de la lista, o qué formulario se abre con todo puesto. */
function stepOf(ws: Id, line: Pick<AttentionLine, 'items' | 'kind' | 'href' | 'flow' | 'estimate'>, minorDigits: number): AttentionStep {
  const [it] = line.items as [AttentionItem];
  const open: AttentionStep = { does: 'open', word: t(`attention.step.${WORD[line.kind]}`), href: line.href };
  const form = (word: string, href: string): AttentionStep => (hasScreen(href) ? { does: 'form', word: t(`attention.step.${word}`), href } : open);
  if (line.items.length > 1) return open;
  switch (it.kind) {
    // Una estimada también lleva su palabra, pero primero pregunta cuánto fue.
    case 'schedule_due':
      return { does: line.estimate ? 'form' : 'post', word: t(`upcoming.done.${line.flow ?? 'expense'}`), href: line.href };
    case 'debt_due':
      return form(it.facts['side'] === 'owe' ? 'pay' : 'collect', `/e/${ws}/personas/cobrar?deuda=${it.ref?.id ?? ''}`);
    case 'invoice_overdue':
      return form('collect', `/e/${ws}/personas/cobrar?factura=${it.ref?.id ?? ''}`);
    case 'card_due':
      return form('pay', payCardPath(ws, it.ref?.id ?? '', it.amountMinor ?? 0, minorDigits));
    default:
      return open;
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
    // Lo comprado a crédito no son movimientos.
    case 'receipt_missing':
      return it.facts['credit'] === undefined ? { receiptMissing: true, period } : null;
    default:
      return null;
  }
}

export function attentionHref(ws: Id, it: AttentionItem, landing: string): string {
  const filter = attentionFilter(it);
  if (filter !== null) return movementsHref(ws, filter);
  switch (it.kind) {
    case 'receipt_missing':
      return taxFixPath(ws, String(it.facts['credit']));
    case 'duplicate':
      return `/e/${ws}/lotes/${it.facts['batchId']}`;
    case 'backup_overdue':
      return '/respaldo';
    case 'question_open':
      return `/e/${ws}/preguntas`;
    // Las tarjetas de lo propuesto están en Pendientes.
    case 'proposal_waiting':
      return `/e/${ws}/pendientes`;
    // Impuestos enseña en cada mes lo que vence el siguiente, sea del mes o del año.
    case 'filing_due':
      return it.date === null ? `/e/${ws}/impuestos` : hrefFor({ type: 'tax_month', id: shiftMonth(monthKey(it.date), -1) }, ws);
    case 'book_missing':
      return `/e/${ws}/importar`;
    case 'period_open':
      return `/e/${ws}/cierres`;
    case 'integrity_failed':
      return `/e/${ws}/verificar`;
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
    case 'cash_uncounted':
      return `${hrefFor(ref, ws)}/contar`;
    case 'account_unreconciled':
      return `${hrefFor(ref, ws)}/conciliar`;
    case 'statement_open':
    case 'schedule_due':
    case 'schedule_held':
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
function crowdKey(it: AttentionItem): string | null {
  if (it.kind === 'schedule_due' || it.kind === 'filing_due' || isRepeatedBatch(it)) return null;
  // Lo que entra y lo que sale no se suman en una misma cifra.
  if (it.kind === 'debt_due') return `${it.kind}.${it.facts['side']}`;
  return it.kind === 'schedule_held' ? `${it.kind}.${it.facts['kind']}` : it.kind;
}

function groupBy<T>(list: readonly T[], keyOf: (it: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const it of list) out.set(keyOf(it), [...(out.get(keyOf(it)) ?? []), it]);
  return out;
}

/**
 * Lo pendiente, listo para leer: lo dañado, lo atrasado, lo de hoy, lo que viene y lo demás. Dentro de cada grupo,
 * el orden del registro (lo que viene, por fecha). La tarjeta de Inicio enseña las primeras y la página Pendientes, todas.
 */
export function attentionLines(ws: Id, items: readonly AttentionItem[], landing: Landing, today: IsoDate, minorDigits = 2): AttentionLine[] {
  const shown = items.filter((it) => landing(it.destination) !== undefined);
  const crowds = groupBy(shown.filter((it) => crowdKey(it) !== null), (it) => crowdKey(it)!);
  // Cuántas cosas distintas hay: cinco fechas de un mismo fijo son una.
  const things = (group: readonly AttentionItem[]): number => new Set(group.map(togetherKey)).size;
  const crowded = (it: AttentionItem): boolean => {
    const n = things(crowds.get(crowdKey(it) ?? '') ?? []);
    return n > APART || (n > 1 && (COUNTED.has(it.kind) || CHORES.has(it.kind)));
  };
  const lines = [...groupBy(shown, (it) => (crowded(it) ? `many:${crowdKey(it)}` : togetherKey(it))).entries()].map(([key, group]): AttentionLine => {
    const [first] = group as [AttentionItem];
    const side = attentionSide(first);
    const base = { id: key.startsWith('many:') ? key : first.key, kind: first.kind, group: groupOf(first, today), items: group, side };
    const to = landing(first.destination)!;
    if (key.startsWith('many:')) {
      const href = crowdHref(ws, first, group, to);
      const n = COUNTED.has(first.kind) ? group.reduce((sum, it) => sum + it.count, 0) : things(group);
      // Lo que se cobra o se paga se suma: es lo que cuenta la cifra de arriba.
      const money = side === null ? { minor: null, flow: null } : { minor: attentionAmount(group), flow: moneyOf(first).flow };
      return { ...base, ...money, title: t(`attention.${crowdKey(first)}.many`, { n }), detail: null, onlyToday: false, who: null, href, step: { does: 'open', word: t('attention.step.see'), href }, estimate: group.some((it) => it.facts['estimate'] === 1) };
    }
    const money = moneyOf(first);
    const href = attentionHref(ws, first, to);
    const contact = first.facts['contactId'] ?? first.ref?.id;
    const line = {
      ...base,
      ...textOf(group, today),
      onlyToday: group.length === 1 && first.date === today && ONLY_DATE.has(first.kind),
      who: WITH_SOMEONE.has(first.kind) && contact !== undefined ? { id: String(contact), name: String(first.facts['name']) } : null,
      href: hasScreen(href) ? href : to,
      ...money,
      minor: money.minor === null || group.length === 1 ? money.minor : attentionAmount(group),
      estimate: group.some((it) => it.facts['estimate'] === 1),
    };
    return { ...line, step: stepOf(ws, line, minorDigits) };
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
    case 'signal':
      return `/e/${ws}/senales`;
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
