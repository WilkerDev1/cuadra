// De cada asunto del registro (cuadra.attention) a una línea que se lee y se abre. Lo usan Inicio, los avisos y el cierre:
// el mismo asunto se dice igual en todas partes.
import type { AttentionItem, AttentionKind, Id, Minor, TxFilter } from '../../core';
import { t } from '../../i18n';
import { formatDate, formatPeriod, getLocale } from '../../i18n/format';
import { hrefFor } from '../registry/links';
import type { DestinationId } from '../registry/types';
import { ageText } from './backupAge';
import { movementsHref } from './txFilterUrl';

export interface AttentionLine {
  id: string;
  kind: AttentionKind;
  text: string;
  /** Adonde se resuelve. */
  href: string;
  /** La cifra del asunto, si tiene una sola. `flow`: si es dinero que entra o que sale. */
  minor: Minor | null;
  flow: 'income' | 'expense' | null;
}

/** Con más del mismo tipo se dicen en una línea: la lista enseña qué pasa, no todo lo que pasa. */
const APART = 2;
/** Estos dicen cuántos son, nunca cuáles. */
const COUNTED: ReadonlySet<AttentionKind> = new Set(['signal']);

/** Adonde lleva cada destino en este espacio (`undefined`: aún no tiene pantallas aquí, y su asunto no se enseña). */
export type Landing = (destination: DestinationId) => string | undefined;

const facts = (it: AttentionItem) => ({ ...it.facts, n: it.count });
const everySide = (items: readonly AttentionItem[]): Id[] => items.flatMap((it) => [String(it.facts['earlierId']), String(it.facts['laterId'])]);

function textOf(it: AttentionItem): string {
  const key = `attention.${it.kind}`;
  switch (it.kind) {
    case 'schedule_due':
      return t(it.count > 1 ? `${key}.dates` : key, facts(it));
    case 'debt_due':
      return t(`${key}.${it.facts['side']}`, facts(it));
    case 'duplicate':
      if (it.count > 1) return t(`${key}.batch`, facts(it));
      return t(key, it.facts['description'] === '' ? { description: t(`ui.kind.${it.facts['kind']}`) } : facts(it));
    case 'backup_overdue':
      return it.facts['daysSince'] === undefined ? t(`${key}.never`) : t(key, { age: ageText(Number(it.facts['daysSince'])).toLocaleLowerCase(getLocale()) });
    case 'filing_due':
      return t(it.facts['confirmed'] === 1 ? key : `${key}.month`, { name: obligationName(it), date: it.facts['confirmed'] === 1 ? formatDate(it.date!) : formatPeriod(it.date!, 'month') });
    default:
      return t(key, facts(it));
  }
}

/** «606», «IT-1»: las siglas con que se conoce lo que se presenta. */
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
    case 'filing_due':
      return `/e/${ws}/impuestos`;
    case 'book_missing':
      return `/e/${ws}/importar`;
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
    case 'card_due':
    case 'debt_due':
    case 'invoice_overdue':
    case 'batch_unbalanced':
      return hrefFor(ref, ws);
    default:
      return landing;
  }
}

/** Con varias cosas del mismo tipo, la lista ya filtrada; si el destino no tiene una más precisa, su portada. */
function groupHref(ws: Id, group: readonly AttentionItem[], landing: string): string {
  const { kind, facts } = group[0]!;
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

function moneyOf(it: AttentionItem): Pick<AttentionLine, 'minor' | 'flow'> {
  const minor = it.amountMinor;
  if (minor === null || isRepeatedBatch(it)) return { minor: null, flow: null };
  switch (it.kind) {
    case 'schedule_due':
    case 'schedule_held':
    case 'duplicate': {
      const kind = it.facts['kind'];
      return { minor, flow: kind === 'income' || kind === 'expense' ? kind : null };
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

/** Una línea por asunto, en el orden del registro; los de un mismo tipo se juntan cuando son más de dos. */
export function attentionLines(ws: Id, items: readonly AttentionItem[], landingOf: Landing): AttentionLine[] {
  const groups = new Map<string, AttentionItem[]>();
  for (const it of items) {
    const key = isRepeatedBatch(it) ? it.key : `${it.kind}:${it.destination}`;
    const group = groups.get(key);
    if (group) group.push(it);
    else groups.set(key, [it]);
  }
  return [...groups].flatMap(([key, group]): AttentionLine[] => {
    const first = group[0]!;
    const landing = landingOf(first.destination);
    if (landing === undefined) return [];
    const { kind } = first;
    if (COUNTED.has(kind)) return [{ id: key, kind, text: t(`attention.${kind}`, { n: group.reduce((n, it) => n + it.count, 0) }), href: landing, minor: null, flow: null }];
    if (group.length <= APART) return group.map((it) => ({ id: it.key, kind, text: textOf(it), href: attentionHref(ws, it, landing), ...moneyOf(it) }));
    const name = kind === 'debt_due' ? `${kind}.${first.facts['side']}` : kind;
    return [{ id: key, kind, text: t(`attention.${name}.many`, { n: group.length }), href: groupHref(ws, group, landing), minor: null, flow: null }];
  });
}

/** Cuántas cosas esperan en cada destino. Solo las de ahora: un número que nunca baja a cero se deja de mirar. */
export function attentionBadges(items: readonly AttentionItem[]): Partial<Record<DestinationId, number>> {
  const out: Partial<Record<DestinationId, number>> = {};
  for (const it of items) if (it.urgency === 'now') out[it.destination] = (out[it.destination] ?? 0) + it.count;
  return out;
}
