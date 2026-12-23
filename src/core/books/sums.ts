// Saldos por cuenta del catálogo a partir del libro sumado. Aquí se cruzan las reglas y el catálogo.
import type { SqlExecutor } from '../ports';
import type { Id, IsoDate, Minor } from '../types';
import type { BookAccount, Chart } from './chart';
import { FIRST_DAY, readCells, type Cells, type Scope, type Settlement } from './facts';
import { postDebt, postInvoiceTaxes, postJournal, postMovement, postSettlement, postTaxes, type Posting } from './rules';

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
  const cells = await readCells(tx, scope, { from, to: req.to, cuts: slots.cuts });
  const buckets: Sums[] = Array.from({ length: (req.cuts ?? []).length + 1 }, () => new Map());
  const post = (slot: { bucket: number; date: IsoDate }, postings: readonly Posting[]) => {
    for (const p of postings) addPosting(buckets[slot.bucket]!, accountOf(chart, p, slot.date, req.to), p.minor);
  };
  for (const c of cells.movements) post(slots.at[c.slot]!, postMovement(c));
  for (const c of cells.taxes) post(slots.at[c.slot]!, postTaxes(c, [c.tax]));
  for (const c of cells.debts) post(slots.at[c.slot]!, postDebt(c));
  for (const c of cells.invoiceTaxes) post(slots.at[c.slot]!, postInvoiceTaxes(c, [c]));
  for (const c of cells.journal) post(slots.at[c.slot]!, postJournal([c]));
  for (const f of settlements) if (f.date >= from && f.date <= req.to) post({ bucket: slots.bucketOf(f.date), date: f.date }, postSettlement(f));
  return { buckets, cells, slots };
}

/**
 * La cuenta de un apunte. El dinero se presenta siempre donde está hoy (en la fecha del documento): si no, cambiar el
 * enlace de una cuenta dejaría su saldo viejo en otra, y ningún asiento puede sacarlo de ahí.
 */
export const accountOf = (chart: Chart, posting: Posting, date: IsoDate, documentDate: IsoDate): BookAccount =>
  chart.resolve(posting.ref, posting.ref.to === 'money' ? documentDate : date);
