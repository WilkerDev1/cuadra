// Saldos por cuenta del catálogo a partir del libro sumado. Aquí se cruzan las reglas y el catálogo.
import type { SqlExecutor } from '../ports';
import type { Id, IsoDate, Minor } from '../types';
import type { BookAccount, Chart } from './chart';
import { FIRST_DAY, readCells, type Cells, type Needs, type Scope, type Settlement } from './facts';
import { postContra, postDebt, postDebtTaxes, postJournal, postMoney, postSettlement, postTaxes, type Posting, type Ref } from './rules';

export interface AccountSum {
  debitMinor: Minor;
  creditMinor: Minor;
}
export type Sums = Map<Id, AccountSum>;

export const netOf = (s: AccountSum | undefined): Minor => (s === undefined ? 0 : s.debitMinor - s.creditMinor);

const LIMIT = Number.MAX_SAFE_INTEGER;
function safe(n: number): Minor {
  if (Math.abs(n) > LIMIT) throw new RangeError('suma fuera de los enteros seguros');
  return n;
}

export function addPosting(sums: Sums, account: Pick<BookAccount, 'id'>, minor: Minor): void {
  const sum = sums.get(account.id) ?? { debitMinor: 0, creditMinor: 0 };
  if (minor > 0) sum.debitMinor = safe(sum.debitMinor + minor);
  else sum.creditMinor = safe(sum.creditMinor - minor);
  sums.set(account.id, sum);
}

/** Junta varias sumas en una. */
export function mergeSums(list: readonly Sums[]): Sums {
  const out: Sums = new Map();
  for (const sums of list) {
    for (const [id, s] of sums) {
      const t = out.get(id) ?? { debitMinor: 0, creditMinor: 0 };
      out.set(id, { debitMinor: safe(t.debitMinor + s.debitMinor), creditMinor: safe(t.creditMinor + s.creditMinor) });
    }
  }
  return out;
}

export interface SumRequest {
  from?: IsoDate;
  to: IsoDate;
  /** Cada corte abre un tramo: [desde…corte) [corte…hasta]. Devuelve cuts.length + 1 sumas. */
  cuts?: readonly IsoDate[];
  /** Con qué fecha se sitúa el dinero. Por defecto, `to`. */
  documentDate?: IsoDate;
  /**
   * Las únicas cuentas que hacen falta por separado: se lee solo lo que puede caer en ellas y lo demás sale junto en
   * «sin clasificar», o no sale. Con todas las de balance, el total de ingresos y gastos sigue siendo exacto.
   */
  accounts?: ReadonlySet<Id>;
}

/** Qué puede acabar en esas cuentas, con cualquier enlace que haya tenido. */
export function needsFor(chart: Chart, target: ReadonlySet<Id>, documentDate: IsoDate): Needs {
  const dates = [FIRST_DAY, ...chart.boundaries];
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

/** Los tramos de fechas en los que nada cambia: ni de periodo ni de enlaces. */
export interface Slots {
  cuts: IsoDate[];
  /** Tramo del periodo y fecha con la que se buscan los enlaces, por número de tramo. */
  at: Array<{ bucket: number; date: IsoDate }>;
  bucketOf(date: IsoDate): number;
}

export function slotsFor(chart: Pick<Chart, 'boundaries'>, req: SumRequest): Slots {
  const from = req.from ?? FIRST_DAY;
  const periods = [...new Set(req.cuts ?? [])].filter((c) => c > from).sort();
  const cuts = [...new Set([...periods, ...chart.boundaries.filter((b) => b > from && b <= req.to)])].sort();
  const bucketOf = (date: IsoDate) => (req.cuts ?? []).filter((c) => c <= date).length;
  return { cuts, at: [from, ...cuts].map((date) => ({ bucket: bucketOf(date), date })), bucketOf };
}

/** El libro entero sumado por cuenta del catálogo, un mapa por tramo. */
export async function sumBook(tx: SqlExecutor, scope: Scope, chart: Chart, settlements: readonly Settlement[], req: SumRequest): Promise<{ buckets: Sums[]; cells: Cells; slots: Slots }> {
  const from = req.from ?? FIRST_DAY;
  const slots = slotsFor(chart, req);
  const documentDate = req.documentDate ?? req.to;
  const cells = await readCells(tx, scope, { from, to: req.to, cuts: slots.cuts }, req.accounts === undefined ? null : needsFor(chart, req.accounts, documentDate));
  const buckets: Sums[] = Array.from({ length: (req.cuts ?? []).length + 1 }, () => new Map());
  const post = (slot: { bucket: number; date: IsoDate }, postings: readonly Posting[]) => {
    for (const p of postings) addPosting(buckets[slot.bucket]!, accountOf(chart, p, slot.date, documentDate), p.minor);
  };
  for (const c of cells.money) post(slots.at[c.slot]!, postMoney(c));
  for (const c of cells.contra) post(slots.at[c.slot]!, postContra(c));
  for (const c of cells.taxes) post(slots.at[c.slot]!, postTaxes(c, [c.tax]));
  for (const c of cells.debts) post(slots.at[c.slot]!, postDebt(c));
  for (const c of cells.debtTaxes) post(slots.at[c.slot]!, postDebtTaxes(c, [c.tax]));
  for (const c of cells.journal) post(slots.at[c.slot]!, postJournal([c]));
  for (const v of scope.vatShifts) if (v.date >= from && v.date <= req.to) post({ bucket: slots.bucketOf(v.date), date: v.date }, v.postings);
  for (const f of settlements) if (f.date >= from && f.date <= req.to) post({ bucket: slots.bucketOf(f.date), date: f.date }, postSettlement(f));
  return { buckets, cells, slots };
}

/**
 * La cuenta de un apunte. El dinero se presenta siempre donde está hoy (en la fecha del documento): si no, cambiar el
 * enlace de una cuenta dejaría su saldo viejo en otra, y ningún asiento puede sacarlo de ahí.
 */
export const accountOf = (chart: Chart, posting: Posting, date: IsoDate, documentDate: IsoDate): BookAccount =>
  chart.resolve(posting.ref, posting.ref.to === 'money' ? documentDate : date);
