// Diario y mayor: los apuntes uno a uno, por páginas. Las reglas son las mismas que las de las sumas.
import type { SqlExecutor } from '../ports';
import type { Id, IsoDate, Minor } from '../types';
import type { BookAccount, Chart } from './chart';
import type { Books } from './context';
import {
  readDebtLines, readHeads, readJournal, readMovements,
  type DebtRow, type Head, type HeadNeeds, type HeadType, type JournalRow, type MovementRow, type Place, type Settlement,
} from './facts';
import { postDebt, postDebtTaxes, postJournal, postMovement, postSettlement, postTaxes, type Posting, type Ref } from './rules';
import { isControl, loanOf, refOf } from './statements';
import { accountOf } from './sums';
import type { AccountRef, BookEntry, EntryKind, EntryLine, LineSource } from './types';

/** Un hecho suelto con sus apuntes, ya en cuentas del catálogo. */
interface Fact {
  head: Head;
  memo: string;
  postings: Array<{ account: BookAccount; minor: Minor; ref: Ref; source: LineSource; note: string }>;
  movement: MovementRow | null;
  kind: EntryKind;
  settledAs?: 'paid' | 'forgiven';
}

/** Lee por ids lo que hay detrás de unas cabezas y le aplica las reglas. */
async function readFacts(tx: SqlExecutor, books: Books, heads: readonly Head[], whole: boolean, documentDate: IsoDate): Promise<Fact[]> {
  const { chart, scope } = books;
  const ids = (type: HeadType) => heads.filter((h) => h.type === type).map((h) => h.id);
  const movements = await readMovements(tx, scope, ids('movement'), whole);
  const debts = new Map((await readDebtLines(tx, ids('debt'))).map((d) => [d.id, d]));
  const journalIds = ids('journal');
  const journal = new Map((journalIds.length === 0 ? [] : await readJournal(tx, 'j.id IN (SELECT value FROM json_each(?))', [JSON.stringify(journalIds)])).map((j) => [j.id, j]));
  const settled = new Map(books.settlements.map((s) => [s.debtId, s]));

  const place = (date: IsoDate, list: ReadonlyArray<{ posting: Posting; source: LineSource; note?: string }>): Fact['postings'] =>
    list.map(({ posting, source, note }) => ({ account: accountOf(chart, posting, date, documentDate), minor: posting.minor, ref: posting.ref, source, note: note ?? '' }));

  const ofMovement = (m: MovementRow): Fact => {
    const source: LineSource = { type: 'movement', id: m.id, accountId: m.accountId, seq: m.seq };
    const debt: LineSource | null = m.debtId === null ? null : { type: 'debt', id: m.debtId, entryId: m.debtEntryId };
    const postings = [...postMovement(m), ...postTaxes(m, m.taxes)];
    return {
      head: { type: 'movement', id: m.id, date: m.date, at: m.at }, memo: m.description, movement: m,
      kind: m.kind === 'opening' ? 'opening' : m.kind === 'transfer' ? 'transfer' : 'movement',
      // La parte que toca la deuda lleva a la deuda; el resto, al movimiento.
      postings: place(m.date, postings.map((posting) => ({ posting, source: debt !== null && isControl(posting.ref) ? debt : source }))),
    };
  };
  const ofDebt = (h: Head, d: DebtRow): Fact => {
    const source: LineSource = d.invoice === null ? { type: 'debt', id: d.debtId, entryId: d.id } : { type: 'invoice', id: d.invoice.id, number: d.invoice.number, debtId: d.debtId };
    return {
      head: h, memo: d.note === '' ? d.name : `${d.name}: ${d.note}`, movement: null, kind: d.invoice === null ? 'debt' : 'invoice',
      postings: place(h.date, [...postDebt(d), ...postDebtTaxes(d, d.taxes)].map((posting) => ({ posting, source }))),
    };
  };
  const ofSettlement = (h: Head, s: Settlement): Fact => ({
    head: h, memo: s.name, movement: null, kind: 'settlement', settledAs: s.as,
    postings: place(h.date, postSettlement(s).map((posting) => ({ posting, source: { type: 'debt', id: s.debtId, entryId: null } }))),
  });
  const ofJournal = (h: Head, j: JournalRow): Fact => ({
    head: h, memo: j.memo, movement: null, kind: 'adjustment',
    postings: place(h.date, j.lines.flatMap((l) => postJournal([l]).map((posting) => ({ posting, source: { type: 'journal', id: j.id, number: j.number } as const, note: l.note })))),
  });

  return [
    ...movements.map(ofMovement),
    ...heads.flatMap((h) => {
      if (h.type === 'debt') return [ofDebt(h, debts.get(h.id)!)];
      if (h.type === 'settlement') return [ofSettlement(h, settled.get(h.id)!)];
      return h.type === 'journal' ? [ofJournal(h, journal.get(h.id)!)] : [];
    }),
  ];
}

const placeOf = (h: Head): Place => [h.date, h.at, h.id];

// ── Diario ───────────────────────────────────────────────────────────────────────────

export interface EntryPage {
  entries: BookEntry[];
  after: Place | null;
}

export async function readEntries(
  tx: SqlExecutor, books: Books,
  q: { from: IsoDate; to: IsoDate; after: Place | null; position: number; limit: number; types: ReadonlySet<HeadType> },
): Promise<EntryPage> {
  const heads = await readHeads(tx, books.scope, { ...q, limit: q.limit + 1, mode: 'entries', settlements: books.settlements });
  const page = heads.slice(0, q.limit);
  const facts = await readFacts(tx, books, page, true, q.to);

  // Junta lo que es un solo asiento: las dos patas de una transferencia y las partes de una compra dividida.
  const groupKey = (f: Fact): string => {
    const m = f.movement;
    if (m === null) return `${f.head.type}:${f.head.id}`;
    if (m.kind === 'transfer' && m.transferGroupId !== null) return `transfer:${m.transferGroupId}`;
    return m.splitGroupId === null ? `movement:${m.id}` : `split:${m.splitGroupId}:${m.accountId}:${m.date}:${m.direction}:${m.kind}`;
  };
  const groups = new Map<string, Fact[]>();
  for (const f of facts) groups.set(groupKey(f), [...(groups.get(groupKey(f)) ?? []), f]);
  const byHead = new Map([...groups.values()].flatMap((g) => g.map((f) => [f.head.id, g] as const)));

  const entries = page.map((h, i): BookEntry => {
    const group = byHead.get(h.id)!;
    const first = group.find((f) => f.head.id === h.id)!;
    return {
      key: groupKey(first),
      position: q.position + i + 1,
      date: h.date,
      kind: group.length > 1 && first.kind === 'movement' ? 'split' : first.kind,
      ...(first.settledAs === undefined ? {} : { settledAs: first.settledAs }),
      memo: first.memo,
      ...linesOf(group),
    };
  });
  return { entries, after: heads.length > q.limit ? placeOf(page.at(-1)!) : null };
}

function linesOf(group: readonly Fact[]): Pick<BookEntry, 'lines' | 'totalMinor'> {
  const lines: EntryLine[] = [];
  const seen = new Map<Id, EntryLine>();
  for (const f of group) {
    for (const p of f.postings) {
      // En una compra dividida el dinero salió una sola vez.
      const merged = f.kind === 'movement' && p.ref.to === 'money' ? seen.get(p.account.id) : undefined;
      const debitMinor = p.minor > 0 ? p.minor : 0;
      const creditMinor = p.minor < 0 ? -p.minor : 0;
      if (merged !== undefined) {
        merged.debitMinor += debitMinor;
        merged.creditMinor += creditMinor;
        continue;
      }
      const line = { ...refOf(p.account), debitMinor, creditMinor, source: p.source, note: p.note };
      if (p.ref.to === 'money') seen.set(p.account.id, line);
      lines.push(line);
    }
  }
  lines.sort((a, b) => Number(b.debitMinor > 0) - Number(a.debitMinor > 0)); // el debe primero; estable
  return { lines, totalMinor: lines.reduce((s, l) => s + l.debitMinor, 0) };
}

// ── Mayor ────────────────────────────────────────────────────────────────────────────

export interface RawLedgerLine {
  key: string;
  date: IsoDate;
  memo: string;
  account: BookAccount;
  /** + debe, − haber. */
  minor: Minor;
  against: AccountRef[];
  source: LineSource;
}

/** Qué puede acabar en esas cuentas, con cualquier enlace que haya tenido. */
function needsFor(chart: Chart, target: ReadonlySet<Id>, documentDate: IsoDate): HeadNeeds {
  const dates = ['0000-00-00', ...chart.boundaries];
  const hits = (ref: Ref) => dates.some((date) => target.has(chart.resolve(ref, date).id));
  const both = (to: 'option' | 'tax', id: Id) => (['in', 'out'] as const).some((direction) => hits({ to, id, direction }));
  const has = (...keys: Array<Parameters<Chart['system']>[0]>) => keys.some((k) => target.has(chart.system(k).id));
  return {
    accountIds: [...chart.money.keys()].filter((id) => target.has(chart.resolve({ to: 'money', id }, documentDate).id)),
    optionIds: [...chart.categories.keys()].filter((id) => both('option', id)),
    taxIds: [...chart.taxes.keys()].filter((id) => both('tax', id)),
    ledgerIds: [...target],
    openings: has('opening_equity'),
    unclassified: has('unclassified_in', 'unclassified_out'),
    debts: has('receivable', 'payable', 'interest_income', 'interest_expense', 'unclassified_in', 'unclassified_out'),
    counted: has('cash_over_short'),
    settlements: has('receivable', 'payable', 'interest_income', 'interest_expense', 'unclassified_in', 'unclassified_out', 'bad_debts', 'other_income'),
  };
}

export interface LedgerScan {
  accountIds: ReadonlySet<Id>;
  from: IsoDate;
  to: IsoDate;
  after: Place | null;
  limit: number;
  /** Solo lo que pasó por estas cuentas de dinero (flujo de efectivo): deja la contrapartida, no el dinero. */
  cash: ReadonlySet<Id> | null;
  /** En por cobrar y por pagar: solo préstamos, o solo fiado. */
  loans: boolean | null;
}

/** Líneas de esas cuentas en orden. Una página puede pasarse un poco: un hecho no se parte en dos. */
export async function readLedgerLines(tx: SqlExecutor, books: Books, q: LedgerScan): Promise<{ lines: RawLedgerLine[]; after: Place | null }> {
  const { chart, scope } = books;
  const needs = needsFor(chart, q.accountIds, q.to);
  const chunk = Math.max(q.limit + 1, 100);
  const lines: RawLedgerLine[] = [];
  let after = q.after;
  for (;;) {
    const heads = await readHeads(tx, scope, { from: q.from, to: q.to, after, limit: chunk, mode: 'lines', needs, movementsOnly: q.cash !== null, settlements: books.settlements });
    const facts = new Map((await readFacts(tx, books, heads, false, q.to)).map((f) => [f.head.id, f]));
    for (const h of heads) {
      if (lines.length >= q.limit) return { lines, after };
      after = placeOf(h);
      const f = facts.get(h.id);
      if (f !== undefined) lines.push(...hitsOf(f));
    }
    if (heads.length < chunk) return { lines, after: null };
  }

  function hitsOf(f: Fact): RawLedgerLine[] {
    const m = f.movement;
    if (q.cash !== null) {
      if (m === null || m.kind === 'opening') return [];
      // De una transferencia cuenta la pata de la tarjeta, si la otra es efectivo. De lo demás, lo que salió del efectivo.
      if (m.kind === 'transfer' ? q.cash.has(m.accountId) || m.otherAccountId === null || !q.cash.has(m.otherAccountId) : !q.cash.has(m.accountId)) return [];
    }
    return f.postings.flatMap((p, i) => {
      if (!q.accountIds.has(p.account.id)) return [];
      if (q.cash !== null && p.ref.to === 'money' && m!.kind !== 'transfer') return [];
      if (q.loans !== null && loanOf(p.account, p.ref, m?.loan ?? false) === !q.loans) return [];
      // El otro lado: en una transferencia, la otra cuenta; si no, los apuntes de signo contrario.
      const against =
        m?.kind === 'transfer'
          ? m.otherAccountId === null ? [] : [chart.resolve({ to: 'money', id: m.otherAccountId }, q.to)]
          : f.postings.filter((o) => Math.sign(o.minor) !== Math.sign(p.minor)).map((o) => o.account);
      return [{
        key: `${f.head.type}:${f.head.id}:${i}`, date: f.head.date, memo: p.note === '' ? f.memo : `${f.memo}: ${p.note}`, account: p.account, minor: p.minor,
        against: [...new Map(against.map((a) => [a.id, refOf(a)])).values()], source: p.source,
      }];
    });
  }
}
