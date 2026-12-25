// Comprobantes con problemas: lo que hay que arreglar antes de sacar el 606, el 607 y el 608 de un mes. Los archivos
// vuelven a comprobar cada columna; aquí se busca lo que solo se ve mirando los comprobantes juntos.
import { checkTaxId, type TaxIdValue } from '../tax-id';
import { parseVoucher, type Voucher, type VoucherProblem } from '../voucher';
import { rateOn } from './rates';
import { applyRate } from './rounding';
import type { BasisPoints, IsoDate, Minor } from './types';

export interface VoucherEntry {
  /** El del comprobante o, si aún no hay, el del movimiento o la deuda. */
  id: string;
  side: 'received' | 'issued';
  /** Tal como está guardado. null o vacío: no hay. */
  number: string | null;
  /** La persona dijo «No tiene»: queda fuera del 606 y no se vuelve a pedir. */
  declined: boolean;
  voided: boolean;
  /** Con quién fue. */
  party: TaxIdValue | null;
  date: IsoDate;
  /** Mes en que se reporta ('AAAA-MM'). */
  reportMonth: string;
  /** 1 a 11: tipo de gasto del 606, de la categoría. null: no se sabe; sin ITBIS, esa salida no va al 606. */
  expenseType: number | null;
  /** Una línea por impuesto: sobre cuánto y cuánto. */
  vat: ReadonlyArray<{ baseMinor: Minor; amountMinor: Minor }>;
  /** De ese ITBIS, lo que se llevó al costo. */
  vatToCostMinor: Minor;
  /** Con impuestos. */
  totalMinor: Minor;
  /** Comprobante que corrige, si es una nota. */
  modifies: string | null;
  /** Cuándo se creó o se tocó por última vez, en ISO 8601. */
  changedAt: string;
}

export interface FiledMonth {
  form: '606' | '607' | '608';
  period: string;
  /** ISO 8601, en la misma zona que `changedAt`. Con hora si se sabe: con solo el día, lo tocado ese día cuenta como posterior. */
  filedAt: string;
}

/** Rango autorizado por la DGII: fuera de él no hay huecos. */
export interface SequenceRange {
  /** 'B01', 'E31'… */
  prefix: string;
  from: number;
  to: number;
}

export type VoucherIssueCode =
  | 'missing'
  | 'repeated'
  | 'malformed'
  | 'no_tax_id'
  | 'no_credit'
  | 'vat_unusual'
  | 'own_gap'
  | 'notes_exceed' // las notas de crédito suman más que lo que corrigen
  | 'month_filed';

export interface VoucherIssue {
  code: VoucherIssueCode;
  id: string;
  /** Los demás comprobantes que forman el problema. */
  others: string[];
  /** Para escribir la frase. Importes en centavos. */
  data: Record<string, string | number | null>;
}

export interface VoucherIssuesInput {
  /** 'AAAA-MM': de este mes salen los problemas. */
  month: string;
  /** Todos los que se conozcan, no solo los del mes: una repetición o un hueco puede venir de otro. */
  entries: readonly VoucherEntry[];
  filed?: readonly FiledMonth[];
  ranges?: readonly SequenceRange[];
}

/** Un peso de margen por el redondeo de cada línea. */
const TOLERANCE: Minor = 100;
const ORDER: readonly VoucherIssueCode[] = ['missing', 'malformed', 'repeated', 'no_tax_id', 'no_credit', 'vat_unusual', 'notes_exceed', 'own_gap', 'month_filed'];

interface Read {
  entry: VoucherEntry;
  voucher: Voucher;
  /** El número lo puso el libro: ventas y, además, compras a informales, gastos menores y pagos al exterior. */
  own: boolean;
}

export function voucherIssues({ month, entries, filed = [], ranges = [] }: VoucherIssuesInput): VoucherIssue[] {
  const found: VoucherIssue[] = [];
  const add = (code: VoucherIssueCode, id: string, data: VoucherIssue['data'] = {}, others: string[] = []) => found.push({ code, id, others, data });
  const inMonth = (e: VoucherEntry) => e.reportMonth === month;

  const read: Read[] = [];
  for (const entry of entries) {
    const text = entry.number?.trim() ?? '';
    if (text === '') {
      if (inMonth(entry) && entry.side === 'received' && !entry.voided && !entry.declined && (entry.expenseType !== null || entry.vat.some((l) => l.amountMinor > 0))) add('missing', entry.id, { total: entry.totalMinor });
      continue;
    }
    const parsed = parseVoucher(text);
    if (parsed.ok) read.push({ entry, voucher: parsed.value, own: (entry.side === 'issued') === (parsed.value.type.issuer === 'seller') });
    else if (inMonth(entry) && !entry.voided) add('malformed', entry.id, { number: text, reason: parsed.error.reason satisfies VoucherProblem, suggestion: parsed.error.suggestion });
  }

  for (const r of read) if (inMonth(r.entry) && !r.entry.voided) checkOne(r, add);
  for (const group of groupBy(read, issuedNumber).values()) {
    if (group.length < 2) continue;
    for (const { entry, voucher } of group) {
      if (inMonth(entry)) add('repeated', entry.id, { number: voucher.value }, group.filter((g) => g.entry.id !== entry.id).map((g) => g.entry.id));
    }
  }
  findGaps(read, ranges, month, add);
  findExcessNotes(read, month, add);
  for (const { entry, voucher } of read) {
    if (!inMonth(entry)) continue;
    for (const form of formsOf(entry, voucher)) {
      const sent = filed.find((f) => f.form === form && f.period === month);
      if (sent !== undefined && entry.changedAt > sent.filedAt) add('month_filed', entry.id, { form, period: month, filedAt: sent.filedAt });
    }
  }

  const position = new Map(entries.map((e, i) => [e.id, i]));
  return found.sort((a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code) || (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
}

type Add = (code: VoucherIssueCode, id: string, data?: VoucherIssue['data'], others?: string[]) => void;

function checkOne({ entry, voucher, own }: Read, add: Add): void {
  const { type } = voucher;
  if (entry.side === 'received') {
    // El consumo no va al 606. Gastos menores y pagos al exterior llevan ahí el RNC propio.
    const needsParty = type.expense !== 'no' && (!own || type.code === '11' || type.code === '41');
    if (needsParty && !isRegistryNumber(entry.party)) add('no_tax_id', entry.id, { number: voucher.value, kind: entry.party?.kind ?? null });
    const credit = entry.vat.reduce((sum, line) => sum + line.amountMinor, 0) - entry.vatToCostMinor;
    if (type.credit === 'no' && credit > 0) add('no_credit', entry.id, { number: voucher.value, type: type.code, amount: credit });
  }
  for (const line of entry.vat) {
    const near = nearestVat(line.baseMinor, line.amountMinor, entry.date);
    if (near === null || Math.abs(line.amountMinor - near.amountMinor) <= TOLERANCE) continue;
    add('vat_unusual', entry.id, { base: line.baseMinor, amount: line.amountMinor, expected: near.amountMinor, rateBp: near.rateBp });
  }
}

const isRegistryNumber = (id: TaxIdValue | null): boolean => id !== null && (id.kind === 'rnc' || id.kind === 'cedula') && [null, 'digit'].includes(checkTaxId(id));

/** La tasa vigente ese día que más se acerca. null si ese día no hay ninguna conocida. */
function nearestVat(baseMinor: Minor, amountMinor: Minor, date: IsoDate): { rateBp: BasisPoints; amountMinor: Minor } | null {
  let best: { rateBp: BasisPoints; amountMinor: Minor } | null = null;
  for (const key of ['itbis_general', 'itbis_reduced', 'itbis_zero'] as const) {
    const rate = rateOn(key, date);
    if (rate === null) continue;
    const expected = applyRate(baseMinor, rate.value);
    if (best === null || Math.abs(expected - amountMinor) < Math.abs(best.amountMinor - amountMinor)) best = { rateBp: rate.value, amountMinor: expected };
  }
  return best;
}

/** Quién puso el número y cuál es. null si no se sabe quién: el mismo número lo pueden tener dos suplidores. */
function issuedNumber({ entry, voucher, own }: Read): string | null {
  if (entry.voided) return null;
  if (own) return `|${voucher.value}`;
  return entry.party === null || entry.party.value === '' ? null : `${entry.party.value}|${voucher.value}`;
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (k === null) continue;
    const list = out.get(k);
    if (list === undefined) out.set(k, [row]);
    else list.push(row);
  }
  return out;
}

/** Números que faltan entre dos propios de la misma secuencia. Se dicen por tramos, en el mes del que viene después. */
function findGaps(read: readonly Read[], ranges: readonly SequenceRange[], month: string, add: Add): void {
  const sequences = groupBy(read, ({ voucher, own }) => (own ? `${voucher.type.series}${voucher.type.code}` : null));
  for (const [prefix, list] of sequences) {
    const authorized = ranges.filter((r) => r.prefix === prefix);
    const sorted = list.toSorted((a, b) => a.voucher.sequence - b.voucher.sequence);
    for (let i = 1; i < sorted.length; i += 1) {
      const before = sorted[i - 1]!;
      const after = sorted[i]!;
      const from = before.voucher.sequence + 1;
      const to = after.voucher.sequence - 1;
      if (from > to || after.entry.reportMonth !== month) continue;
      const pieces = authorized.length === 0 ? [{ from, to }] : authorized.map((r) => ({ from: Math.max(from, r.from), to: Math.min(to, r.to) })).filter((p) => p.from <= p.to);
      for (const p of pieces) {
        const name = (n: number) => `${prefix}${String(n).padStart(before.voucher.value.length - 3, '0')}`;
        // Los e-NCF sin usar se anulan en el sistema electrónico, no en el 608.
        add('own_gap', after.entry.id, { from: name(p.from), to: name(p.to), count: p.to - p.from + 1, form: after.voucher.type.series === 'B' ? '608' : null }, [before.entry.id]);
      }
    }
  }
}

/** Formato e-CF 1.0: las notas de crédito sobre un comprobante no pueden sumar más que él. En papel vale como aviso. */
function findExcessNotes(read: readonly Read[], month: string, add: Add): void {
  const active = read.filter((r) => !r.entry.voided);
  const originals = new Map<string, Read>();
  for (const r of active) {
    const key = issuedNumber(r);
    if (key !== null) originals.set(key, r);
  }
  const isCredit = (r: Read) => r.voucher.type.code === '04' || r.voucher.type.code === '34';
  const notes = groupBy(active.filter(isCredit), (r) => {
    const target = parseVoucher(r.entry.modifies ?? '');
    const key = issuedNumber(r);
    return target.ok && key !== null ? `${key.split('|')[0]}|${target.value.value}` : null;
  });
  for (const [key, list] of notes) {
    const original = originals.get(key);
    if (original === undefined) continue;
    let sum = 0;
    const seen: string[] = [];
    for (const { entry } of list.toSorted((a, b) => a.entry.date.localeCompare(b.entry.date))) {
      sum += entry.totalMinor;
      if (sum > original.entry.totalMinor && entry.reportMonth === month) {
        add('notes_exceed', entry.id, { number: original.voucher.value, total: original.entry.totalMinor, notes: sum }, [original.entry.id, ...seen]);
      }
      seen.push(entry.id);
    }
  }
}

/** En qué archivos sale. */
function formsOf(entry: VoucherEntry, { type }: Voucher): Array<FiledMonth['form']> {
  const voided608 = entry.voided && type.series === 'B';
  if (entry.side === 'issued') return voided608 ? ['607', '608'] : ['607'];
  if (type.expense === 'no') return [];
  return voided608 && type.issuer === 'buyer' ? ['606', '608'] : ['606'];
}
