// Qué filas salen en Personas, en qué orden y con qué cifra. Todo llega sumado del núcleo (`contacts.outlook` y
// `contacts.list`): aquí se elige y se ordena.
import { DUE_WHEN, dueWhen, type ContactHabits, type ContactSummary, type DebtSide, type DuePart, type DueWhen, type Id, type IsoDate, type Minor, type PeopleOutlook, type SideOutlook } from '../../../core';
import type { TFunction } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { normalizeForSearch, type SumPart, type SumTone } from '../../../ui';
import { dueText } from './people';

export interface PersonRow {
  /** De la fila: el de la persona o la deuda y, si sale dos veces, con su cuándo. */
  id: string;
  who: Id;
  contactId: Id | null;
  debtId: Id;
  name: string;
  /** Lo que se sabe de la persona. `null`: una deuda suelta, o alguien que ya no se usa. */
  contact: ContactSummary | null;
  side: DebtSide;
  /** Lo que urge de lo suyo. */
  part: DuePart;
  minor: Minor;
  /** Lo que falta del otro lado, si también lo hay. */
  otherMinor: Minor;
}
export interface PeopleView {
  sections: { id: DueWhen; rows: PersonRow[] }[];
  /** Sin nada pendiente, por la última vez. */
  clear: ContactSummary[];
}
export interface PeopleFilter {
  side: DebtSide | null;
  when: DueWhen | null;
}

const at = (p: DuePart): string => p.dueDate ?? p.installment?.date ?? '~';

/**
 * Sin filtro, cada quien una vez, donde más urge y con todo lo que falta de ese lado. Con filtro, una fila por parte: así lo
 * que se ve suma justo la cifra que se tocó.
 */
export function peopleView(items: readonly ContactSummary[], outlook: PeopleOutlook, { side, when }: PeopleFilter, query = ''): PeopleView {
  const known = new Map(items.map((c) => [c.id, c]));
  const wanted = normalizeForSearch(query);
  // Con texto manda lo que encontró el núcleo (nombre, RNC, teléfono); una deuda suelta solo tiene su nombre.
  const fits = (p: { contactId: Id | null; name: string }) => wanted === '' || (p.contactId !== null && known.has(p.contactId)) || normalizeForSearch(p.name).includes(wanted);
  const base = (p: DuePart) => ({ who: p.who, contactId: p.contactId, debtId: p.debtId, name: p.name, contact: (p.contactId === null ? undefined : known.get(p.contactId)) ?? null });
  const rows: PersonRow[] = [];
  if (side !== null) {
    const seen = new Set<Id>();
    for (const part of outlook[side].parts) {
      if ((when !== null && part.when !== when) || !fits(part)) continue;
      rows.push({ ...base(part), id: seen.has(part.who) ? `${part.who}:${part.when}` : part.who, side, part, minor: part.amountMinor, otherMinor: 0 });
      seen.add(part.who);
    }
  } else {
    const owes = new Map(outlook.owe.people.map((w) => [w.who, w]));
    const order = (p: DuePart) => `${DUE_WHEN.indexOf(p.when)}${at(p)}`;
    for (const mine of outlook.owed.people) {
      const theirs = owes.get(mine.who);
      owes.delete(mine.who);
      if (!fits(mine)) continue;
      const other = theirs !== undefined && order(theirs.parts[0]!) < order(mine.parts[0]!);
      const [first, second] = other ? [theirs, mine] : [mine, theirs];
      rows.push({ ...base(first.parts[0]!), id: mine.who, side: other ? 'owe' : 'owed', part: first.parts[0]!, minor: first.totalMinor, otherMinor: second?.totalMinor ?? 0 });
    }
    for (const w of owes.values()) if (fits(w)) rows.push({ ...base(w.parts[0]!), id: w.who, side: 'owe', part: w.parts[0]!, minor: w.totalMinor, otherMinor: 0 });
    rows.sort((a, b) => order(a.part).localeCompare(order(b.part)) || b.minor - a.minor || a.name.localeCompare(b.name, 'es'));
  }
  const pending = new Set([...outlook.owed.people, ...outlook.owe.people].map((w) => w.who));
  return {
    sections: DUE_WHEN.map((id) => ({ id, rows: rows.filter((r) => r.part.when === id) })).filter((s) => s.rows.length > 0),
    clear: side !== null || when !== null ? [] : items.filter((c) => !pending.has(c.id)),
  };
}

/** Cuándo toca: su fecha; a plazos, la cuota y su día; y de las cuotas de más adelante, tras cuál van. */
export function partText(p: DuePart, today: IsoDate, money: (minor: Minor) => string, t: TFunction): string | null {
  if (p.installment === null) return dueText(p.dueDate, today, t);
  return t(p.when === 'quotas' ? 'contacts.quota.after' : 'contacts.quota', { amount: money(p.installment.amountMinor), date: formatShortDate(p.installment.date, today) });
}

const TONE: Record<DueWhen, SumTone> = { overdue: 'late', soon: 'now', later: 'next', quotas: 'plan', undated: 'open' };
/** Un trozo más fino que esto no se distingue: una raya por cada quien es un código de barras. */
const SLICE = 30;

/** Un lado, repartido para su banda. `mark` pinta de quién es cada trozo. */
export function bandParts<M>(side: SideOutlook, t: TFunction, mark: (p: DuePart) => M): (Omit<SumPart, 'pieces'> & { pieces: { id: string; minor: Minor; mark?: M }[] })[] {
  return DUE_WHEN.filter((w) => side.when[w] > 0).map((w) => {
    const parts = side.parts.filter((p) => p.when === w).sort((a, b) => b.amountMinor - a.amountMinor);
    // Lo que no cabe va junto y sin cara: es solo el ancho del dibujo, no una cifra.
    const seen = parts.filter((p) => p.amountMinor * SLICE > side.totalMinor);
    const rest = parts.filter((p) => !seen.includes(p)).reduce((n, p) => n + p.amountMinor, 0);
    return {
      id: w,
      label: t(`contacts.when.${w}`),
      minor: side.when[w],
      tone: TONE[w],
      pieces: [...seen.map((p) => ({ id: p.who, minor: p.amountMinor, mark: mark(p) })), ...(rest > 0 ? [{ id: 'rest', minor: rest }] : [])],
    };
  });
}

export interface AgendaItem {
  part: DuePart;
  side: DebtSide;
  date: IsoDate;
  /** Lo que toca desde ese día en su tramo: la cuota, si es a plazos. */
  minor: Minor;
  when: DueWhen;
}
/** Lo que tiene día, de los dos lados y en su orden. */
export function agendaOf(outlook: PeopleOutlook): AgendaItem[] {
  return (['owed', 'owe'] as const)
    .flatMap((side) =>
      outlook[side].parts.flatMap((part): AgendaItem[] => {
        const { dueDate } = part;
        return dueDate === null ? [] : [{ part, side, date: dueDate, minor: part.amountMinor, when: dueWhen(dueDate, outlook.date) }];
      }),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || b.minor - a.minor);
}

/** Su costumbre, dicha en frases cortas. `warn`: está tardando más de lo suyo. */
export function habitLines(h: ContactHabits, t: TFunction): { id: string; text: string; warn?: true }[] {
  const { rhythm, delay } = h;
  return [
    ...(rhythm === null ? [] : [{ id: 'every', text: t(`contacts.habit.every.${rhythm.way}`, { n: rhythm.everyDays }) }]),
    ...(rhythm === null || !rhythm.late ? [] : [{ id: 'late', text: t(`contacts.habit.since.${rhythm.way}`, { n: rhythm.sinceDays }), warn: true as const }]),
    ...(delay === null ? [] : [{ id: 'delay', text: t(`contacts.habit.delay.${delay.way}.${delay.days > 0 ? 'late' : delay.days < 0 ? 'early' : 'on'}`, { n: Math.abs(delay.days) }) }]),
  ];
}
