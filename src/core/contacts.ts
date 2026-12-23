// Contactos, en puro (ARCHITECTURE.md 3.14): buscar, posibles repetidos y el estado de cuenta con saldo corrido. Los
// datos los trae services/contacts.ts.
import { diffDays } from './dates';
import { agingBucket, settleLedger, type AgingBucket, type LedgerCharge, type LedgerPayment } from './invoice-math';
import { Money } from './money';
import { editDistance, normalizeSearch, searchTerms } from './text';
import type { DebtSide, Id, IsoDate, Minor, TaxIdKind } from './types';

const digitsOf = (text: string): string => text.replace(/\D/g, '');

// ── Buscar ───────────────────────────────────────────────────────────────────────────

export interface Searchable {
  name: string;
  legalName: string;
  taxId: { value: string } | null;
  phone: string;
}

/** Cada palabra tiene que estar en el nombre, o el número entero en el documento o el teléfono, con guiones o sin ellos. */
export function matchesContact(c: Searchable, text: string): boolean {
  const terms = searchTerms(text);
  if (terms.length === 0) return true;
  const names = normalizeSearch(`${c.name} ${c.legalName} ${c.taxId?.value ?? ''}`);
  if (terms.every((term) => names.includes(term))) return true;
  const digits = digitsOf(text);
  // «809-555» busca un número; «Local 3», un nombre.
  if (digits.length < 3 || /\p{L}/u.test(text)) return false;
  return digitsOf(c.taxId?.value ?? '').includes(digits) || digitsOf(c.phone).includes(digits);
}

// ── Posibles repetidos ───────────────────────────────────────────────────────────────

export type DuplicateReason = 'tax_id' | 'phone' | 'email' | 'name';

interface Comparable extends Searchable {
  id: Id;
  taxId: { kind: TaxIdKind; value: string } | null;
  email: string;
}

/** «Pérez, Ana» y «Ana Perez» son la misma. */
const nameKey = (name: string): string => normalizeSearch(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').sort().join(' ');
const numbersIn = (text: string): string => (text.match(/\d+/g) ?? []).join(' ');
/** Qué letras tiene, en un entero: descarta casi todo sin comparar letra a letra. */
const lettersIn = (text: string): number => [...text].reduce((mask, c) => mask | (1 << (c.charCodeAt(0) % 31)), 0);
const bitCount = (n: number): number => {
  let count = 0;
  for (let rest = n; rest !== 0; rest &= rest - 1) count += 1;
  return count;
};

/**
 * Pares que pueden ser la misma persona, con el porqué más fuerte. Dos documentos distintos son dos personas aunque se
 * llamen igual. En los nombres se admite un error cada seis letras: con menos, Luis sería Luisa.
 */
export function possibleDuplicates(contacts: readonly Comparable[]): Array<{ a: Id; b: Id; reason: DuplicateReason }> {
  const items = contacts.map((c) => {
    const name = nameKey(c.name);
    const phone = digitsOf(c.phone).slice(-10);
    return { id: c.id, name, letters: lettersIn(name), numbers: numbersIn(name), taxId: c.taxId?.value ?? null, phone: phone.length >= 7 ? phone : null, email: c.email.trim().toLowerCase() };
  });
  const out: Array<{ a: Id; b: Id; reason: DuplicateReason }> = [];
  for (const [i, a] of items.entries()) {
    for (const b of items.slice(i + 1)) {
      if (a.taxId !== null && b.taxId !== null && a.taxId !== b.taxId) continue;
      const allowed = Math.min(2, Math.floor(Math.min(a.name.length, b.name.length) / 6));
      const near = (): boolean =>
        a.numbers === b.numbers &&
        Math.abs(a.name.length - b.name.length) <= allowed &&
        bitCount(a.letters ^ b.letters) <= 2 * allowed &&
        editDistance(a.name, b.name) <= allowed;
      const reason = a.taxId !== null && a.taxId === b.taxId ? 'tax_id' : a.phone !== null && a.phone === b.phone ? 'phone' : a.email !== '' && a.email === b.email ? 'email' : near() ? 'name' : null;
      if (reason !== null) out.push({ a: a.id, b: b.id, reason });
    }
  }
  const order: readonly DuplicateReason[] = ['tax_id', 'phone', 'email', 'name'];
  return out.sort((x, y) => order.indexOf(x.reason) - order.indexOf(y.reason));
}

// ── Estado de cuenta ─────────────────────────────────────────────────────────────────

/** Una libreta con esa persona, tal como la lee services/debt-store.ts. */
/** Lo de una persona de un lado: lo que falta y, aparte, lo pagado de más. Una libreta no compensa a otra. */
export interface SideBalance {
  pendingMinor: Minor;
  creditMinor: Minor;
}
/** Cómo queda ese lado si se fía algo a una de sus libretas (`bookMinor`, lo que lleva; 0 si se abrirá una). Solo gasta lo pagado de más en esa. */
export function afterCharge(now: SideBalance, bookMinor: Minor, minor: Minor): SideBalance {
  const next = Money.sum([bookMinor, minor]);
  return {
    pendingMinor: Money.sum([now.pendingMinor, -Math.max(bookMinor, 0), Math.max(next, 0)]),
    creditMinor: Money.sum([now.creditMinor, -Math.max(-bookMinor, 0), Math.max(-next, 0)]),
  };
}

export interface StatementLedger {
  debtId: Id;
  charges: ReadonlyArray<LedgerCharge & { dueDate: IsoDate | null; note: string; invoiceNumber: number | null }>;
  payments: ReadonlyArray<LedgerPayment & { transactionId: Id | null; note: string; creditNote: { id: Id; number: number | null } | null }>;
  /** Cerrada ese día. Lo que quedaba se perdonó o, si sobraba, se dio por saldado. */
  settled: { on: IsoDate; at: string; as: 'paid' | 'forgiven' } | null;
}

/** Qué es una línea: la etiqueta la pone la interfaz. */
export type ContactStatementWhat = 'invoice' | 'charge' | 'payment' | 'credit_note' | 'forgiven' | 'settled';
export interface ContactStatementLine {
  date: IsoDate;
  what: ContactStatementWhat;
  /** El de la factura o la nota de crédito. */
  number: number | null;
  note: string;
  /** Lo que sube la cuenta y lo que la baja: una de las dos es cero. */
  chargeMinor: Minor;
  paymentMinor: Minor;
  /** Lo que quedaba después. Menos de cero: a favor de quien paga. */
  balanceMinor: Minor;
  debtId: Id;
  invoiceId: Id | null;
  transactionId: Id | null;
}
export interface ContactStatementPending {
  what: 'invoice' | 'charge';
  number: number | null;
  note: string;
  date: IsoDate;
  dueDate: IsoDate | null;
  amountMinor: Minor;
  pendingMinor: Minor;
  daysLate: number;
}
export interface ContactStatementData {
  side: DebtSide;
  /** null: desde el principio, o desde la última vez que la cuenta estuvo en cero. */
  from: IsoDate | null;
  to: IsoDate;
  openingMinor: Minor;
  lines: ContactStatementLine[];
  chargesMinor: Minor;
  paymentsMinor: Minor;
  /** Saldo anterior + cargos − abonos. */
  closingMinor: Minor;
  /** Lo que falta a esa fecha, de lo que vence antes a lo que vence después. */
  pending: ContactStatementPending[];
  aging: Record<AgingBucket, Minor>;
}

type Event = Omit<ContactStatementLine, 'balanceMinor'> & { at: string; id: string };

/**
 * La cuenta con una persona a `to`. Sin `from`, empieza donde la cuenta estuvo en cero por última vez: es lo que hace
 * falta para entender lo que se debe hoy. Con `from: null`, desde el principio; con una fecha, lo anterior se resume en
 * el saldo inicial.
 */
export function buildStatement(ledgers: readonly StatementLedger[], opts: { side: DebtSide; to: IsoDate; from?: IsoDate | null | undefined }): ContactStatementData {
  const { side, to } = opts;
  const events: Event[] = [];
  const pending: ContactStatementPending[] = [];
  const aging = { current: 0, d30: 0, d60: 0, d90: 0, older: 0 };
  for (const l of ledgers) {
    const until = <T extends { date: IsoDate }>(rows: readonly T[]): T[] => rows.filter((r) => r.date <= to);
    const [charges, payments] = [until(l.charges), until(l.payments)];
    for (const c of charges) {
      events.push({ id: c.id, at: c.createdAt, date: c.date, what: c.invoiceId === null ? 'charge' : 'invoice', number: c.invoiceNumber, note: c.note, chargeMinor: c.amountMinor, paymentMinor: 0, debtId: l.debtId, invoiceId: c.invoiceId, transactionId: null });
    }
    for (const p of payments) {
      events.push({ id: p.id, at: p.createdAt, date: p.date, what: p.creditNote === null ? 'payment' : 'credit_note', number: p.creditNote?.number ?? null, note: p.note, chargeMinor: 0, paymentMinor: p.amountMinor, debtId: l.debtId, invoiceId: p.creditNote?.id ?? null, transactionId: p.transactionId });
    }
    if (l.settled !== null && l.settled.on <= to) {
      const left = Money.sum(charges.map((c) => c.amountMinor)) - Money.sum(payments.map((p) => p.amountMinor));
      if (left !== 0) {
        events.push({ id: '~', at: l.settled.at, date: l.settled.on, what: left > 0 ? 'forgiven' : 'settled', number: null, note: '', chargeMinor: Math.max(-left, 0), paymentMinor: Math.max(left, 0), debtId: l.debtId, invoiceId: null, transactionId: null });
      }
      continue;
    }
    const { pending: left } = settleLedger(charges, payments);
    for (const c of charges) {
      const pendingMinor = left.get(c.id) ?? 0;
      if (pendingMinor === 0) continue;
      const bucket = agingBucket(c.dueDate, to);
      aging[bucket] = Money.add(aging[bucket], pendingMinor);
      pending.push({ what: c.invoiceId === null ? 'charge' : 'invoice', number: c.invoiceNumber, note: c.note, date: c.date, dueDate: c.dueDate, amountMinor: c.amountMinor, pendingMinor, daysLate: c.dueDate !== null && c.dueDate < to ? diffDays(c.dueDate, to) : 0 });
    }
  }
  events.sort((a, b) => cmp(a.date, b.date) || cmp(a.at, b.at) || cmp(a.id, b.id));
  pending.sort((a, b) => cmp(a.dueDate ?? '9999', b.dueDate ?? '9999') || cmp(a.date, b.date) || (a.number ?? 0) - (b.number ?? 0));

  let balance = 0;
  const all = events.map(({ at: _at, id: _id, ...e }): ContactStatementLine => {
    balance = Money.sub(Money.add(balance, e.chargeMinor), e.paymentMinor);
    return { ...e, balanceMinor: balance };
  });
  const first = opts.from === undefined ? all.slice(0, -1).findLastIndex((l) => l.balanceMinor === 0) + 1 : opts.from === null ? 0 : all.filter((l) => l.date < opts.from!).length;
  const lines = all.slice(first);
  return {
    side,
    from: opts.from ?? null,
    to,
    openingMinor: all[first - 1]?.balanceMinor ?? 0,
    lines,
    chargesMinor: Money.sum(lines.map((l) => l.chargeMinor)),
    paymentsMinor: Money.sum(lines.map((l) => l.paymentMinor)),
    closingMinor: balance,
    pending,
    aging,
  };
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface StatementTextFormat {
  /** El traductor de la interfaz: claves `contacts.statement.*`. */
  t: (key: string, params?: Record<string, string | number>) => string;
  money: (minor: Minor) => string;
  date: (date: IsoDate) => string;
}

/** El estado de cuenta como texto, para mandarlo por mensaje. Lo que se debe va primero. */
export function statementText(s: ContactStatementData, who: { contact: string; issuer: string; footer?: string }, f: StatementTextFormat): string {
  const { t, money, date } = f;
  const what = (l: { what: ContactStatementWhat; number: number | null; note: string }): string => {
    const label = t(`contacts.statement.${l.what}`, { number: l.number ?? '' }).trim();
    return l.note === '' ? label : `${label}: ${l.note}`;
  };
  /** Un saldo de la cuenta. En negativo es que pagó de más: se dice así, que un «-» en un mensaje no se entiende. */
  const at = (key: 'opening' | 'balance', minor: number): string => t(`contacts.statement.${key}${minor < 0 ? '_credit' : ''}`, { amount: money(Math.abs(minor)) });
  const total = s.closingMinor < 0 ? 'credit' : s.closingMinor === 0 ? 'nothing' : s.side === 'owed' ? 'owed' : 'owe';
  const out = [
    [t('contacts.statement.title', { name: who.contact }), who.issuer].filter((x) => x !== '').join('\n'),
    t(`contacts.statement.total_${total}`, { amount: money(Math.abs(s.closingMinor)), date: date(s.to) }),
  ];
  if (s.pending.length > 0) {
    out.push(
      [
        t('contacts.statement.pending'),
        ...s.pending.map((p) => {
          const due = p.dueDate === null ? '' : ` (${t(p.daysLate > 0 ? 'contacts.statement.was_due' : 'contacts.statement.due', { date: date(p.dueDate) })})`;
          return `• ${what(p)}: ${money(p.pendingMinor)}${due}`;
        }),
      ].join('\n'),
    );
  }
  if (s.lines.length > 0) {
    out.push(
      [
        t('contacts.statement.lines'),
        ...(s.from === null ? [] : [at('opening', s.openingMinor)]),
        ...s.lines.map((l) => `${date(l.date)} · ${what(l)} · ${l.chargeMinor > 0 ? '+' : '−'}${money(l.chargeMinor + l.paymentMinor)} · ${at('balance', l.balanceMinor)}`),
      ].join('\n'),
    );
  }
  if (who.footer !== undefined && who.footer !== '') out.push(who.footer);
  return out.join('\n\n');
}

