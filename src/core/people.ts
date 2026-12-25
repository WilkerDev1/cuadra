// Personas, en puro (ARCHITECTURE.md 3.14): qué hay pendiente, cuándo y de quién, y la costumbre de una persona. Los datos
// los trae services/contacts.ts.
import { addDays, diffDays } from './dates';
import { Money } from './money';
import { normalizeSearch } from './text';
import type { DebtSide, Id, IsoDate, Minor } from './types';

// ── Cuándo y de quién ────────────────────────────────────────────────────────────────

/** Vencido, en los próximos días, más adelante, las cuotas que siguen a la próxima y lo que no tiene fecha ninguna. */
export const DUE_WHEN = ['overdue', 'soon', 'later', 'quotas', 'undated'] as const;
export type DueWhen = (typeof DUE_WHEN)[number];
/** «Esta semana»: hoy y los siete días que siguen. */
export const SOON_DAYS = 7;

export function dueWhen(dueDate: IsoDate | null, today: IsoDate): Exclude<DueWhen, 'quotas'> {
  if (dueDate === null) return 'undated';
  if (dueDate < today) return 'overdue';
  return dueDate <= addDays(today, SOON_DAYS) ? 'soon' : 'later';
}

/** Lo que falta de un cargo. `debtId` y `name` dicen de quién es cuando la deuda no tiene persona. */
export interface OpenCharge {
  side: DebtSide;
  contactId: Id | null;
  debtId: Id;
  name: string;
  dueDate: IsoDate | null;
  amountMinor: Minor;
}
/** La próxima cuota de una deuda que se paga con un fijo. */
export interface NextInstallment {
  debtId: Id;
  scheduleId: Id;
  date: IsoDate;
  amountMinor: Minor;
}
/** Lo de una persona en un mismo «cuándo». */
export interface DuePart {
  /** El de la persona o, si la deuda no es de nadie, el de la deuda. */
  who: Id;
  contactId: Id | null;
  debtId: Id;
  name: string;
  when: DueWhen;
  amountMinor: Minor;
  /** Lo que vence antes; de lo que va a plazos, el día de la próxima cuota. En `quotas`, ninguno. */
  dueDate: IsoDate | null;
  /** La cuota que toca ese día. En `quotas`, la que va antes que ellas. */
  installment: NextInstallment | null;
}
/** Todo lo de una persona de un lado, junto. */
export interface DueWho extends Pick<DuePart, 'who' | 'contactId' | 'debtId' | 'name'> {
  totalMinor: Minor;
  /** En el orden en que toca: la primera es la que urge. */
  parts: DuePart[];
}
export interface SideOutlook {
  totalMinor: Minor;
  when: Record<DueWhen, Minor>;
  /** En el orden en que toca: por cuándo, por fecha y de más a menos. Suman `totalMinor`. */
  parts: DuePart[];
  /** Lo mismo, una vez por quien, en el mismo orden. También suman `totalMinor`. */
  people: DueWho[];
  /** De quién es la mayor parte: solo si pasa de un tercio, que con menos no lo es de nadie. */
  most: DueWho | null;
}
export interface PeopleOutlook {
  date: IsoDate;
  owed: SideOutlook;
  owe: SideOutlook;
}

const blankSide = (): SideOutlook => ({ totalMinor: 0, when: { overdue: 0, soon: 0, later: 0, quotas: 0, undated: 0 }, parts: [], people: [], most: null });

/**
 * Lo que no tiene fecha pero va a plazos se parte en dos: la próxima cuota, en el tramo de su día, y el resto, en `quotas`.
 * Una fecha propia manda sobre el plan.
 */
export function outlookOf(charges: readonly OpenCharge[], installments: readonly NextInstallment[], today: IsoDate): PeopleOutlook {
  const out: PeopleOutlook = { date: today, owed: blankSide(), owe: blankSide() };
  const parts = new Map<string, DuePart>();
  const add = (c: OpenCharge, when: DueWhen, amountMinor: Minor, dueDate: IsoDate | null, installment: NextInstallment | null) => {
    if (amountMinor <= 0) return;
    const side = out[c.side];
    side.totalMinor = Money.add(side.totalMinor, amountMinor);
    side.when[when] = Money.add(side.when[when], amountMinor);
    const who = c.contactId ?? c.debtId;
    const key = `${c.side}:${when}:${who}`;
    let part = parts.get(key);
    if (part === undefined) {
      part = { who, contactId: c.contactId, debtId: c.debtId, name: c.name, when, amountMinor: 0, dueDate, installment };
      parts.set(key, part);
      side.parts.push(part);
    }
    part.amountMinor = Money.add(part.amountMinor, amountMinor);
    if (dueDate !== null && (part.dueDate === null || dueDate < part.dueDate)) Object.assign(part, { dueDate, installment });
    else if (dueDate === null && installment !== null && (part.installment === null || installment.date < part.installment.date)) part.installment = installment;
  };
  // Una deuda puede llevar varios fijos: cuenta la fecha que llega antes y, si caen el mismo día, lo de todos.
  const quotas = new Map<Id, NextInstallment>();
  for (const i of installments) {
    const q = quotas.get(i.debtId);
    if (q === undefined || i.date < q.date) quotas.set(i.debtId, i);
    else if (i.date === q.date) quotas.set(i.debtId, { ...q, amountMinor: Money.add(q.amountMinor, i.amountMinor) });
  }
  // De cada cuota, lo que aún no se ha cubierto con los cargos ya vistos: una deuda puede llevar varios.
  const left = new Map([...quotas].map(([id, q]) => [id, q.amountMinor]));
  for (const c of charges) {
    const quota = c.dueDate === null ? quotas.get(c.debtId) : undefined;
    if (quota === undefined) add(c, dueWhen(c.dueDate, today), c.amountMinor, c.dueDate, null);
    else {
      const next = Math.min(Math.max(c.amountMinor, 0), left.get(c.debtId)!);
      left.set(c.debtId, Money.sub(left.get(c.debtId)!, next));
      add(c, dueWhen(quota.date, today), next, quota.date, quota);
      add(c, 'quotas', Money.sub(c.amountMinor, next), null, quota);
    }
  }
  const order = (p: DuePart): string => `${DUE_WHEN.indexOf(p.when)}${p.dueDate ?? p.installment?.date ?? '~'}`;
  for (const side of [out.owed, out.owe]) {
    side.parts.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : b.amountMinor - a.amountMinor || a.name.localeCompare(b.name, 'es')));
    const people = new Map<Id, DueWho>();
    for (const p of side.parts) {
      const one = people.get(p.who);
      if (one === undefined) people.set(p.who, { who: p.who, contactId: p.contactId, debtId: p.debtId, name: p.name, totalMinor: p.amountMinor, parts: [p] });
      else {
        one.totalMinor = Money.add(one.totalMinor, p.amountMinor);
        one.parts.push(p);
      }
    }
    side.people = [...people.values()];
    const most = side.people.reduce<DueWho | null>((top, w) => (top === null || w.totalMinor > top.totalMinor ? w : top), null);
    side.most = most !== null && most.totalMinor * 3 > side.totalMinor ? most : null;
  }
  return out;
}

// ── Su costumbre ─────────────────────────────────────────────────────────────────────

/** Hasta dónde se mira atrás. Lo de antes ya no es su costumbre. */
export const HABIT_MONTHS = 12;
/** Con menos veces, no es una costumbre: es una casualidad. */
export const HABIT_MIN = 4;

/** Dinero que se movió con la persona, o algo que quedó a deber sin mover dinero. */
export interface HabitEvent {
  date: IsoDate;
  /** `in`: entró de ella o te lo compró; `out`: salió hacia ella o se lo compraste. */
  way: 'in' | 'out';
  /** `trade` es comprar o vender; `settle`, pagar o cobrar lo que se debía; `loan`, prestar. */
  what: 'trade' | 'settle' | 'loan';
  /** Si pasó por una cuenta. Lo fiado y lo facturado, no. */
  money: boolean;
  amountMinor: Minor;
  /** Lo que se escribió: el concepto o la nota. */
  text: string;
}
/** Un cargo con fecha que ya se pagó entero, y cuándo se terminó de pagar. */
export interface PaidCharge {
  side: DebtSide;
  dueDate: IsoDate;
  paidDate: IsoDate;
}

export interface Rhythm {
  way: 'in' | 'out';
  /** Lo que suele pasar entre una vez y la siguiente. */
  everyDays: number;
  /** Cuántos días distintos en el último año. */
  times: number;
  lastDate: IsoDate;
  /** Días desde la última vez. */
  sinceDays: number;
  /** Hace bastante más de lo que acostumbra. */
  late: boolean;
}
export interface UsualThing {
  text: string;
  times: number;
  /** Lo de en medio: ni la vez cara ni la barata. */
  typicalMinor: Minor;
}
export interface HabitMonth {
  /** 'YYYY-MM' */
  month: string;
  amountMinor: Minor;
}
export interface ContactHabits {
  /** Hacia dónde va lo que hacen juntos: te compra (`in`) o le compras (`out`). null: nada que contar todavía. */
  way: 'in' | 'out' | null;
  /** Cada cuánto paga, o cada cuánto le pagas. */
  rhythm: Rhythm | null;
  /** Con cuántos días de diferencia paga lo que tiene fecha: más de cero, tarde. */
  delay: { way: 'in' | 'out'; days: number; times: number } | null;
  /** Lo que más se repite, por veces. */
  usual: UsualThing[];
  /** Lo que te compró o le compraste este año, hasta hoy: de contado, fiado y facturado, una sola vez cada cosa. */
  yearMinor: Minor;
  /** Lo mismo, mes a mes, los doce últimos, del más viejo al de hoy. */
  months: HabitMonth[];
}

/** La de en medio; con dos en medio, la menor, que es una de verdad. */
export function middle(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
}

/** «Compra de pan — Panadería El Trigo» con esa panadería se dice «Compra de pan». */
export function withoutName(text: string, name: string): string {
  const cut = /\s+(?:[—–-]|·|a|de)\s+/giu;
  const wanted = normalizeSearch(name);
  for (const m of text.matchAll(cut)) {
    const rest = normalizeSearch(text.slice(m.index + m[0].length));
    // «… — Almacenes del Norte» también es «Almacenes del Norte, SRL».
    if (rest.startsWith(wanted) || (rest.length >= 4 && wanted.startsWith(rest))) return text.slice(0, m.index).trim();
  }
  return text.trim();
}

const monthsBack = (today: IsoDate): string[] => {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  return Array.from({ length: HABIT_MONTHS }, (_, i) => {
    const at = y * 12 + (m - 1) - (HABIT_MONTHS - 1 - i);
    return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`;
  });
};

export function habitsOf(events: readonly HabitEvent[], paid: readonly PaidCharge[], opts: { name: string; today: IsoDate }): ContactHabits {
  const { name, today } = opts;
  const past = events.filter((e) => e.date <= today);
  const months = monthsBack(today);
  const since = `${months[0]!}-01`;
  const trades = past.filter((e) => e.what === 'trade');
  const sum = (list: readonly HabitEvent[]): Minor => Money.sum(list.map((e) => e.amountMinor));
  const of = (way: 'in' | 'out') => trades.filter((e) => e.way === way && e.date >= since);
  const [sold, bought] = [sum(of('in')), sum(of('out'))];
  const way = sold === 0 && bought === 0 ? null : sold >= bought ? 'in' : 'out';

  const recent = past.filter((e) => e.date >= since);
  // Prestar no es pagar: solo cuenta lo que pasó por una cuenta y no fue un préstamo.
  const daysOf = (w: 'in' | 'out') => [...new Set(recent.filter((e) => e.money && e.what !== 'loan' && e.way === w).map((e) => e.date))].sort();
  const [ins, outs] = [daysOf('in'), daysOf('out')];
  const [payWay, days] = ins.length >= outs.length ? (['in', ins] as const) : (['out', outs] as const);
  let rhythm: Rhythm | null = null;
  if (days.length >= HABIT_MIN) {
    const everyDays = middle(days.slice(1).map((d, i) => diffDays(days[i]!, d)));
    const lastDate = days.at(-1)!;
    const sinceDays = diffDays(lastDate, today);
    rhythm = { way: payWay, everyDays, times: days.length, lastDate, sinceDays, late: sinceDays > Math.max(everyDays * 2, everyDays + 3) };
  }

  const own = way === null ? [] : trades.filter((e) => e.way === way);
  const things = new Map<string, { text: string; amounts: Minor[]; last: IsoDate }>();
  for (const e of own) {
    if (e.date < since) continue;
    const text = withoutName(e.text, name);
    if (text === '') continue;
    const key = normalizeSearch(text);
    const thing = things.get(key);
    if (thing === undefined) things.set(key, { text, amounts: [e.amountMinor], last: e.date });
    else {
      thing.amounts.push(e.amountMinor);
      // Se dice como se escribió la última vez.
      if (e.date >= thing.last) Object.assign(thing, { text, last: e.date });
    }
  }
  const usual = [...things.values()]
    .filter((x) => x.amounts.length > 1)
    .sort((a, b) => b.amounts.length - a.amounts.length || (a.last < b.last ? 1 : -1))
    .slice(0, 3)
    .map((x): UsualThing => ({ text: x.text, times: x.amounts.length, typicalMinor: middle(x.amounts) }));

  const byMonth = new Map(months.map((m) => [m, 0]));
  for (const e of own) {
    const m = e.date.slice(0, 7);
    if (byMonth.has(m)) byMonth.set(m, Money.add(byMonth.get(m)!, e.amountMinor));
  }
  const side: DebtSide = payWay === 'out' ? 'owe' : 'owed';
  const lags = paid.filter((p) => p.side === side && p.paidDate >= since).map((p) => diffDays(p.dueDate, p.paidDate));
  return {
    way,
    rhythm,
    delay: lags.length < 2 ? null : { way: payWay, days: middle(lags), times: lags.length },
    usual,
    yearMinor: sum(own.filter((e) => e.date.startsWith(today.slice(0, 4)))),
    months: months.map((month) => ({ month, amountMinor: byMonth.get(month)! })),
  };
}
