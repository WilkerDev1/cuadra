// De la base a los hechos que entienden las reglas (rules.ts). Todo el SQL de los libros está aquí; solo lee.
//
// Dos formas de leer lo mismo, con los mismos fragmentos:
//   - sumado (`readCells`, `readFlowCells`): GROUP BY por cuenta, tipo, categoría y clase de deuda. Es lo que usan la
//     balanza y los estados: nunca trae movimientos a JS.
//   - suelto (`readHeads` y `readFacts`): por páginas, para el diario y el mayor.
import type { SqlExecutor, SqlValue } from '../ports';
import { DEBT_LINE_AMOUNT, DEBT_LINE_COUNTS } from '../services/debts';
import { minorOf } from '../services/queries';
import { localDay } from '../services/schedule-store';
import { vatAlreadyCountedSql } from '../sql/rows';
import type { DebtSide, Direction, Id, IsoDate, Minor, Timestamp, TxKind } from '../types';
import type { LedgerLink, LinkSource } from './chart';
import type { VatShift } from './vat-shifts';
import type { ContraFact, DebtEntryKind, DebtFact, MovementFact, SettlementFact, TaxFact, TaxKind } from './rules';

export interface Scope {
  workspaceId: Id;
  /** Campos con papel de categoría: el activo primero. Casi siempre uno. */
  categoryFieldIds: readonly Id[];
  /** Lo que el espacio no usa no se consulta. */
  hasTaxes: boolean;
  hasDebts: boolean;
  hasCounts: boolean;
  /** Lo que el comprobante corrige del ITBIS. */
  vatShifts: readonly VatShift[];
}

export const FIRST_DAY: IsoDate = '0000-00-00';

/** `from_date` de lo que vale desde siempre, como lo guarda la base (005). */
export const ALWAYS: IsoDate = '1000-01-01';

/** Los enlaces del espacio, del más viejo al más nuevo. ÚNICA lectura de ledger_links. */
export async function readLinks(tx: SqlExecutor, workspaceId: Id): Promise<LedgerLink[]> {
  const rows = await tx.all<{ source: string; source_id: string; ledger_account_id: string; from_date: string }>(
    'SELECT source, source_id, ledger_account_id, from_date FROM ledger_links WHERE workspace_id = ? ORDER BY source, source_id, from_date',
    [workspaceId],
  );
  return rows.map((r) => ({ source: r.source as LinkSource, sourceId: r.source_id, ledgerAccountId: r.ledger_account_id, fromDate: r.from_date <= ALWAYS ? null : r.from_date }));
}

// ── Fragmentos ───────────────────────────────────────────────────────────────────────
// Alias fijos: t = transactions, v0… = valor de cada campo de categoría, e = debt_entries, d = debts, i = invoices.

const FLOW = "t.kind IN ('income', 'expense')";
const categoryJoins = (s: Scope): string =>
  s.categoryFieldIds.map((_, n) => `LEFT JOIN transaction_field_values v${n} ON v${n}.transaction_id = t.id AND v${n}.field_id = :cat${n}`).join('\n');
const joins = (s: Scope): string =>
  `${categoryJoins(s)}${s.hasDebts ? '\nLEFT JOIN debt_entries e ON e.transaction_id = t.id AND e.voided_at IS NULL LEFT JOIN debts d ON d.id = e.debt_id' : ''}`;
const categorySql = (s: Scope): string => {
  const columns = s.categoryFieldIds.map((_, n) => `v${n}.value_option_id`);
  return columns.length === 0 ? 'NULL' : columns.length === 1 ? columns[0]! : `COALESCE(${columns.join(', ')})`;
};
const linkedSql = (s: Scope): string => (s.hasDebts ? `(e.id IS NOT NULL AND ${FLOW} AND ${DEBT_LINE_COUNTS})` : '0');
const countedSql = (s: Scope): string =>
  s.hasCounts ? 't.id IN (SELECT adjustment_transaction_id FROM cash_counts WHERE workspace_id = :ws AND adjustment_transaction_id IS NOT NULL AND counted_minor <> expected_minor)' : '0';
const principalSql = (s: Scope): string => (s.hasDebts ? `CASE WHEN ${linkedSql(s)} THEN ${DEBT_LINE_AMOUNT} ELSE 0 END` : '0');
/** Un cobro o un pago que trae el ITBIS de un cargo que ya lo contó: solo sirvió para calcular lo retenido. */
const countedVatSql = (s: Scope): string => (s.hasDebts ? vatAlreadyCountedSql('t') : '0');
/** En una lectura por impuesto (k = taxes): todos menos ese ITBIS. */
const pendingVatSql = (s: Scope): string => `NOT (k.kind = 'vat' AND ${countedVatSql(s)})`;
const taxSql = (s: Scope, kind: TaxKind): string =>
  s.hasTaxes
    ? `${kind === 'vat' && s.hasDebts ? `(1 - ${countedVatSql(s)}) * ` : ''}COALESCE((SELECT SUM(x.amount_minor) FROM transaction_taxes x JOIN taxes k ON k.id = x.tax_id WHERE x.transaction_id = t.id AND k.kind = '${kind}'), 0)`
    : '0';
/** Un préstamo: algún cargo de esa deuda movió dinero. Lo demás es fiado. */
const LOAN = "EXISTS (SELECT 1 FROM debt_entries c WHERE c.debt_id = d.id AND c.kind = 'charge' AND c.voided_at IS NULL AND c.transaction_id IS NOT NULL)";
const OTHER_ACCOUNT = "CASE WHEN t.kind = 'transfer' THEN (SELECT o.account_id FROM transactions o WHERE o.transfer_group_id = t.transfer_group_id AND o.id <> t.id) END";
const INVOICE = "LEFT JOIN invoices i ON i.debt_entry_id = e.id AND i.status = 'issued'";
// Los impuestos de un cargo: si salió de una factura, los de sus líneas (siempre se suman al total, como el ITBIS); si
// no, los anotados en el cargo. Nunca los dos.
const entryTaxSql = (s: Scope, kind: TaxKind): string => {
  if (!s.hasTaxes) return '0';
  const own = `COALESCE((SELECT SUM(x.amount_minor) FROM debt_entry_taxes x JOIN taxes k ON k.id = x.tax_id WHERE x.debt_entry_id = e.id AND k.kind = '${kind}'), 0)`;
  const invoiced = kind === 'vat' ? 'COALESCE((SELECT SUM(l.tax_minor) FROM invoice_lines l WHERE l.invoice_id = i.id), 0)' : '0';
  return `CASE WHEN i.id IS NULL THEN ${own} ELSE ${invoiced} END`;
};

const scopeParams = (s: Scope): Record<string, SqlValue> => ({
  ws: s.workspaceId,
  ...Object.fromEntries(s.categoryFieldIds.map((id, n) => [`cat${n}`, id])),
});
/** SQLite rechaza parámetros que la sentencia no usa. */
const usedBy = (sql: string, params: Record<string, SqlValue>): Record<string, SqlValue> =>
  Object.fromEntries(Object.entries(params).filter(([k]) => new RegExp(`:${k}\\b`).test(sql)));

// ── Deudas cerradas con saldo ────────────────────────────────────────────────────────

export interface Settlement extends SettlementFact {
  debtId: Id;
  name: string;
  date: IsoDate;
  at: Timestamp;
}

/** Son pocas y su fecha sale de la hora local, así que se calculan aquí y no en el SQL de las sumas. */
export async function readSettlements(tx: SqlExecutor, s: Scope): Promise<Settlement[]> {
  if (!s.hasDebts) return [];
  const rows = await tx.all<{ id: string; side: string; name: string; settled_as: string; settled_at: string; balance: number; last: string | null }>(
    `SELECT d.id, d.side, d.name, d.settled_as, d.settled_at,
       SUM(CASE WHEN ${DEBT_LINE_COUNTS} THEN CASE e.kind WHEN 'charge' THEN ${DEBT_LINE_AMOUNT} ELSE -${DEBT_LINE_AMOUNT} END ELSE 0 END) AS balance,
       MAX(CASE WHEN ${DEBT_LINE_COUNTS} THEN COALESCE(t.date, e.date) END) AS last
     FROM debts d CROSS JOIN debt_entries e ON e.debt_id = d.id LEFT JOIN transactions t ON t.id = e.transaction_id
     WHERE d.workspace_id = ? AND d.settled_at IS NOT NULL
     GROUP BY d.id HAVING balance <> 0 ORDER BY d.settled_at, d.id`,
    [s.workspaceId],
  );
  return rows.map((r) => {
    const day = localDay(r.settled_at);
    return {
      debtId: r.id,
      name: r.name,
      side: r.side as DebtSide,
      as: r.settled_as as SettlementFact['as'],
      balanceMinor: minorOf(r.balance),
      // Nunca antes de su última línea: un abono fechado después de cerrarla la movería sola.
      date: r.last !== null && r.last > day ? r.last : day,
      at: r.settled_at,
    };
  });
}

/** Qué hechos pueden tocar las cuentas pedidas. De más no importa (luego se mira apunte a apunte); de menos, sí. */
export interface Needs {
  accountIds: readonly Id[];
  optionIds: readonly Id[];
  taxIds: readonly Id[];
  ledgerIds: readonly Id[];
  openings: boolean;
  unclassified: boolean;
  /** Por cobrar, por pagar o intereses. */
  debts: boolean;
  counted: boolean;
  settlements: boolean;
}

// ── Sumado ───────────────────────────────────────────────────────────────────────────

interface Cell {
  /** Tramo de fechas: cuántos cortes quedan en esa fecha o antes. */
  slot: number;
  count: number;
}
export interface MoneyCell extends Cell {
  accountId: Id;
  kind: TxKind;
  direction: Direction;
  amountMinor: Minor;
}
export interface ContraCell extends Cell, ContraFact {}
export interface TaxCell extends Cell {
  kind: TxKind;
  direction: Direction;
  tax: TaxFact;
}
export interface DebtCell extends Cell, DebtFact {}
export interface DebtTaxCell extends Cell {
  side: DebtSide;
  kind: DebtEntryKind;
  tax: TaxFact;
}
export interface JournalCell extends Cell {
  ledgerAccountId: Id;
  debitMinor: Minor;
  creditMinor: Minor;
}
export interface Cells {
  /** Lo que se movió en cada cuenta de dinero. */
  money: MoneyCell[];
  /** A qué fue: categoría, deuda, arqueo o saldo inicial. */
  contra: ContraCell[];
  taxes: TaxCell[];
  debts: DebtCell[];
  debtTaxes: DebtTaxCell[];
  journal: JournalCell[];
}

export interface CellRange {
  from: IsoDate;
  to: IsoDate;
  /** Fechas en las que empieza un tramo nuevo, en orden y sin repetir. */
  cuts: readonly IsoDate[];
}

const slotSql = (column: string, cuts: readonly IsoDate[]): string => (cuts.length === 0 ? '0' : cuts.map((_, n) => `(${column} >= :cut${n})`).join(' + '));

const flowOf = (r: Record<string, SqlValue>) => ({ slot: Number(r['slot']), count: Number(r['n']), kind: r['kind'] as TxKind, direction: r['direction'] as Direction });
const taxOf = (r: Record<string, SqlValue>): TaxFact => ({ taxId: r['tax_id'] as Id, kind: r['tax_kind'] as TaxKind, amountMinor: minorOf(r['a']) });
const debtOf = (r: Record<string, SqlValue>): ContraFact['debt'] => (r['side'] === null ? null : { side: r['side'] as DebtSide, kind: r['entry_kind'] as DebtEntryKind });
/** Los montos se suman por el signo de lo que queda para la categoría: así debe y haber son los de los apuntes uno a uno. */
const signsSql = (s: Scope): string => (s.hasTaxes ? "SIGN(m.a + m.w - m.v - m.p) || ':' || SIGN(m.a + m.w - m.p)" : 'SIGN(m.a - m.p)');
const amountsSql = (s: Scope): string => `t.amount_minor AS a, ${principalSql(s)} AS p, ${taxSql(s, 'vat')} AS v, ${taxSql(s, 'withholding')} AS w`;

function runner(tx: SqlExecutor, s: Scope, range: CellRange, extra: Record<string, SqlValue> = {}) {
  const params: Record<string, SqlValue> = {
    ...scopeParams(s), from: range.from, to: range.to, ...Object.fromEntries(range.cuts.map((c, n) => [`cut${n}`, c])), ...extra,
  };
  return (sql: string) => tx.all<Record<string, SqlValue>>(sql, usedBy(sql, params));
}

/**
 * El libro sumado de `from` a `to`. Buscar fila a fila la categoría y los impuestos de cada movimiento es lo que cuesta,
 * así que se lee en pasadas que empiezan cada una por su índice: el dinero (sin abrir los movimientos), las categorías,
 * los impuestos y, aparte, lo que tiene reglas propias (deudas y arqueos). Lo que no tiene categoría sale por diferencia.
 *
 * Con `needs` se lee solo lo que puede caer en unas cuentas: las demás categorías cuentan como sin clasificar.
 */
export async function readCells(tx: SqlExecutor, s: Scope, range: CellRange, needs: Needs | null = null): Promise<Cells> {
  const every = needs === null || needs.unclassified;
  const only = every ? null : new Set(needs.optionIds);
  const wants = {
    money: every || needs.accountIds.length > 0 || needs.openings,
    taxes: s.hasTaxes && (every || needs.taxIds.length > 0 || needs.optionIds.length > 0),
    // Los casos con reglas propias también hay que quitarlos de su categoría.
    special: every || needs.debts || needs.counted || needs.optionIds.length > 0,
    debts: s.hasDebts && (every || needs.debts || needs.taxIds.length > 0 || needs.optionIds.length > 0),
  };
  const all = runner(tx, s, range, { only: only === null ? null : JSON.stringify([...only]) });
  const n = (v: SqlValue | undefined) => Number(v ?? 0);
  const slot = `${slotSql('t.date', range.cuts)} AS slot`;
  const BOOK = "t.workspace_id = :ws AND t.status = 'active' AND t.date BETWEEN :from AND :to";
  // De un periodo se empieza por sus fechas; del libro entero, por la categoría o el impuesto.
  const whole = range.from === FIRST_DAY;
  const listed = (column: string) => (only === null ? `${column} IS NOT NULL` : `${column} IN (SELECT value FROM json_each(:only))`);

  const money = !wants.money ? [] : await all(
    `SELECT ${slot}, t.account_id, t.kind, t.direction, COUNT(*) AS n, SUM(t.amount_minor) AS a
     FROM accounts a CROSS JOIN transactions t ON t.workspace_id = a.workspace_id AND t.account_id = a.id
     WHERE a.workspace_id = :ws AND t.status = 'active' AND t.date BETWEEN :from AND :to GROUP BY 1, 2, 3, 4`,
  );
  const categories: Array<Record<string, SqlValue>> = [];
  if (s.categoryFieldIds.length > 0 && only?.size !== 0) {
    if (whole || only !== null) {
      for (const f of s.categoryFieldIds.keys()) {
        // Con más de un campo de categoría manda el primero que tenga valor, igual que en `categorySql`.
        const earlier = s.categoryFieldIds.slice(0, f).map((_, i) => ` AND NOT EXISTS (SELECT 1 FROM transaction_field_values w WHERE w.transaction_id = v.transaction_id AND w.field_id = :cat${i} AND w.value_option_id IS NOT NULL)`);
        categories.push(...(await all(
          `SELECT ${slot}, t.kind, t.direction, v.value_option_id AS category, COUNT(*) AS n, SUM(t.amount_minor) AS a
           FROM transaction_field_values v CROSS JOIN transactions t ON t.id = v.transaction_id
           WHERE v.field_id = :cat${f} AND ${listed('v.value_option_id')}${earlier.join('')} AND ${BOOK} AND ${FLOW} GROUP BY 1, 2, 3, 4`,
        )));
      }
    } else {
      categories.push(...(await all(
        `SELECT ${slot}, t.kind, t.direction, ${categorySql(s)} AS category, COUNT(*) AS n, SUM(t.amount_minor) AS a
         FROM transactions t ${categoryJoins(s)} WHERE ${BOOK} AND ${FLOW} AND ${categorySql(s)} IS NOT NULL GROUP BY 1, 2, 3, 4`,
      )));
    }
  }
  const taxes = !wants.taxes
    ? []
    : await all(
        `SELECT ${slot}, t.kind, t.direction, ${only === null ? categorySql(s) : `CASE WHEN ${listed(categorySql(s))} THEN ${categorySql(s)} END`} AS category,
           x.tax_id, k.kind AS tax_kind, COUNT(*) AS n, SUM(x.amount_minor) AS a
         FROM ${whole
           ? 'taxes k CROSS JOIN transaction_taxes x ON x.tax_id = k.id CROSS JOIN transactions t ON t.id = x.transaction_id'
           : 'transactions t CROSS JOIN transaction_taxes x ON x.transaction_id = t.id CROSS JOIN taxes k ON k.id = x.tax_id'} ${categoryJoins(s)}
         WHERE k.workspace_id = :ws AND ${BOOK} AND ${FLOW} AND ${pendingVatSql(s)} GROUP BY 1, 2, 3, 4, 5, 6`,
      );
  const arms: string[] = [];
  if (s.hasDebts) {
    arms.push(`SELECT ${slot}, t.kind, t.direction, ${categorySql(s)} AS category, d.side, e.kind AS entry_kind, 0 AS counted, ${amountsSql(s)}
      FROM debts d CROSS JOIN debt_entries e ON e.debt_id = d.id CROSS JOIN transactions t ON t.id = e.transaction_id ${categoryJoins(s)}
      WHERE d.workspace_id = :ws AND ${linkedSql(s)} AND ${BOOK}`);
  }
  if (s.hasCounts) {
    arms.push(`SELECT ${slot}, t.kind, t.direction, ${categorySql(s)} AS category, NULL AS side, NULL AS entry_kind, 1 AS counted, ${amountsSql(s)}
      FROM (SELECT DISTINCT adjustment_transaction_id AS id FROM cash_counts WHERE workspace_id = :ws AND adjustment_transaction_id IS NOT NULL AND counted_minor <> expected_minor) c
        CROSS JOIN transactions t ON t.id = c.id ${joins(s)}
      WHERE ${BOOK} AND ${FLOW} AND NOT ${linkedSql(s)}`);
  }
  const special = arms.length === 0 || !wants.special
    ? []
    : await all(
        `SELECT m.slot, m.kind, m.direction, m.category, m.side, m.entry_kind, m.counted, ${signsSql(s)} AS signs, COUNT(*) AS n, SUM(m.a) AS a, SUM(m.p) AS p, SUM(m.v) AS v, SUM(m.w) AS w
         FROM (${arms.join('\nUNION ALL\n')}) m GROUP BY 1, 2, 3, 4, 5, 6, 7, 8`,
      );
  const PLAIN = 'd.workspace_id = :ws AND e.transaction_id IS NULL AND e.voided_at IS NULL AND e.date BETWEEN :from AND :to';
  const debts = !wants.debts
    ? []
    : await all(
        `SELECT m.slot, m.side, m.kind, m.category, SIGN(m.a + m.w - m.v) AS sign, COUNT(*) AS n, SUM(m.a) AS a, SUM(m.v) AS v, SUM(m.w) AS w FROM (
           SELECT ${slotSql('e.date', range.cuts)} AS slot, d.side, e.kind, COALESCE(i.category_option_id, e.category_option_id) AS category,
             e.amount_minor AS a, ${entryTaxSql(s, 'vat')} AS v, ${entryTaxSql(s, 'withholding')} AS w
           FROM debts d CROSS JOIN debt_entries e ON e.debt_id = d.id ${INVOICE} WHERE ${PLAIN}
         ) m GROUP BY 1, 2, 3, 4, 5`,
      );
  const debtTaxes = !wants.debts || !wants.taxes
    ? []
    : await all(
        `SELECT m.slot, m.side, m.kind, m.tax_id, m.tax_kind, COUNT(*) AS n, SUM(m.a) AS a FROM (
           SELECT ${slotSql('e.date', range.cuts)} AS slot, d.side, e.kind, l.tax_id, 'vat' AS tax_kind, l.tax_minor AS a
           FROM debts d CROSS JOIN debt_entries e ON e.debt_id = d.id
             JOIN invoices i ON i.debt_entry_id = e.id AND i.status = 'issued' JOIN invoice_lines l ON l.invoice_id = i.id
           WHERE ${PLAIN} AND l.tax_minor > 0
           UNION ALL
           SELECT ${slotSql('e.date', range.cuts)}, d.side, e.kind, x.tax_id, k.kind, x.amount_minor
           FROM debts d CROSS JOIN debt_entries e ON e.debt_id = d.id ${INVOICE}
             JOIN debt_entry_taxes x ON x.debt_entry_id = e.id JOIN taxes k ON k.id = x.tax_id
           WHERE ${PLAIN} AND i.id IS NULL
         ) m GROUP BY 1, 2, 3, 4, 5`,
      );
  const journal = await all(
    `SELECT ${slotSql('j.date', range.cuts)} AS slot, l.ledger_account_id, COUNT(*) AS n, SUM(l.debit_minor) AS debit, SUM(l.credit_minor) AS credit
     FROM journal_entries j CROSS JOIN journal_lines l ON l.entry_id = j.id
     WHERE j.workspace_id = :ws AND j.voided_at IS NULL AND j.date BETWEEN :from AND :to GROUP BY 1, 2`,
  );

  const moneyCells = money.map((r): MoneyCell => ({ ...flowOf(r), accountId: r['account_id'] as Id, amountMinor: minorOf(r['a']) }));
  const specials = special.map((r): ContraCell => ({
    ...flowOf(r), categoryId: r['category'] as Id | null, counted: n(r['counted']) === 1, debt: debtOf(r),
    amountMinor: minorOf(r['a']), principalMinor: minorOf(r['p']), vatMinor: minorOf(r['v']), withheldMinor: minorOf(r['w']),
  }));
  // Lo corriente: todo lo que se movió, repartido por categoría y quitando lo que ya va con sus propias reglas. Se
  // puede restar porque las reglas son lineales. (Un ITBIS mayor que su total, que la app no deja anotar, no cambiaría
  // ningún saldo: solo en qué columna se ve.)
  const plain = new Map<string, ContraCell>();
  const add = (c: Pick<ContraCell, 'slot' | 'kind' | 'direction'>, categoryId: Id | null, sign: 1 | -1, sums: { count?: number; amountMinor?: Minor; vatMinor?: Minor; withheldMinor?: Minor }) => {
    const id = categoryId !== null && (only === null || only.has(categoryId)) ? categoryId : null;
    const key = `${c.slot}|${c.kind}|${c.direction}|${id ?? ''}`;
    const cell = plain.get(key) ?? { slot: c.slot, kind: c.kind, direction: c.direction, count: 0, categoryId: id, counted: false, debt: null, amountMinor: 0, principalMinor: 0, vatMinor: 0, withheldMinor: 0 };
    cell.count += sign * (sums.count ?? 0);
    cell.amountMinor += sign * (sums.amountMinor ?? 0);
    cell.vatMinor += sign * (sums.vatMinor ?? 0);
    cell.withheldMinor += sign * (sums.withheldMinor ?? 0);
    plain.set(key, cell);
  };
  for (const c of moneyCells) add(c, null, 1, c);
  for (const r of categories) {
    const sums = { count: n(r['n']), amountMinor: minorOf(r['a']) };
    add(flowOf(r), r['category'] as Id, 1, sums);
    add(flowOf(r), null, -1, sums);
  }
  for (const r of taxes) add(flowOf(r), r['category'] as Id | null, 1, r['tax_kind'] === 'vat' ? { vatMinor: minorOf(r['a']) } : { withheldMinor: minorOf(r['a']) });
  for (const c of specials) add(c, c.categoryId, -1, c);

  return {
    money: moneyCells,
    // Sin la pasada del dinero no se sabe cuánto quedó sin categoría, y es que nadie lo pidió.
    contra: [...[...plain.values()].filter((c) => c.count !== 0 && (wants.money || c.categoryId !== null)), ...specials],
    taxes: taxes.map((r) => ({ ...flowOf(r), tax: taxOf(r) })),
    debts: debts.map((r) => ({
      slot: n(r['slot']), count: n(r['n']), side: r['side'] as DebtSide, kind: r['kind'] as DebtEntryKind, categoryId: r['category'] as Id | null,
      amountMinor: minorOf(r['a']), vatMinor: minorOf(r['v']), withheldMinor: minorOf(r['w']),
    })),
    debtTaxes: debtTaxes.map((r) => ({
      slot: n(r['slot']), count: n(r['n']), side: r['side'] as DebtSide, kind: r['kind'] as DebtEntryKind,
      tax: { taxId: r['tax_id'] as Id, kind: r['tax_kind'] as TaxKind, amountMinor: minorOf(r['a']) },
    })),
    journal: journal.map((r) => ({
      slot: n(r['slot']), count: n(r['n']), ledgerAccountId: r['ledger_account_id'] as Id, debitMinor: minorOf(r['debit']), creditMinor: minorOf(r['credit']),
    })),
  };
}

// ── Lo que pasó por el dinero (flujo de efectivo) ────────────────────────────────────

export interface FlowCell extends Cell, MovementFact {
  /** La deuda ligada es un préstamo. */
  loan: boolean;
  /** La otra cuenta de una transferencia. */
  otherAccountId: Id | null;
}
export interface FlowTaxCell extends TaxCell {
  accountId: Id;
}
export interface FlowCells {
  movements: FlowCell[];
  taxes: FlowTaxCell[];
  shifts: Array<{ slot: number; accountId: Id; postings: VatShift['postings'] }>;
}

/** Aquí sí hace falta cruzar la cuenta con la contrapartida. Es siempre un periodo, así que se empieza por sus fechas. */
export async function readFlowCells(tx: SqlExecutor, s: Scope, range: CellRange): Promise<FlowCells> {
  const all = runner(tx, s, range);
  const slot = `${slotSql('t.date', range.cuts)} AS slot`;
  const linked = linkedSql(s);
  const movements = await all(
    `SELECT m.slot, m.account_id, m.kind, m.direction, m.category, m.side, m.entry_kind, m.loan, m.counted, m.other, ${signsSql(s)} AS signs,
       COUNT(*) AS n, SUM(m.a) AS a, SUM(m.p) AS p, SUM(m.v) AS v, SUM(m.w) AS w
     FROM (
       SELECT ${slot}, t.account_id, t.kind, t.direction, ${categorySql(s)} AS category,
         ${s.hasDebts ? `CASE WHEN ${linked} THEN d.side END AS side, CASE WHEN ${linked} THEN e.kind END AS entry_kind, CASE WHEN ${linked} THEN ${LOAN} ELSE 0 END AS loan` : 'NULL AS side, NULL AS entry_kind, 0 AS loan'},
         ${countedSql(s)} AS counted, ${OTHER_ACCOUNT} AS other, ${amountsSql(s)}
       FROM transactions t ${joins(s)}
       WHERE t.workspace_id = :ws AND t.status = 'active' AND t.date BETWEEN :from AND :to
     ) m GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11`,
  );
  const taxes = !s.hasTaxes
    ? []
    : await all(
        `SELECT ${slot}, t.account_id, t.kind, t.direction, x.tax_id, k.kind AS tax_kind, COUNT(*) AS n, SUM(x.amount_minor) AS a
         FROM transactions t CROSS JOIN transaction_taxes x ON x.transaction_id = t.id CROSS JOIN taxes k ON k.id = x.tax_id
         WHERE t.workspace_id = :ws AND t.status = 'active' AND ${FLOW} AND t.date BETWEEN :from AND :to
           AND ${pendingVatSql(s)} GROUP BY 1, 2, 3, 4, 5, 6`,
      );
  return {
    movements: movements.map((r) => ({
      ...flowOf(r), accountId: r['account_id'] as Id, categoryId: r['category'] as Id | null, counted: Number(r['counted']) === 1, debt: debtOf(r),
      loan: Number(r['loan']) === 1, otherAccountId: r['other'] as Id | null,
      amountMinor: minorOf(r['a']), principalMinor: minorOf(r['p']), vatMinor: minorOf(r['v']), withheldMinor: minorOf(r['w']),
    })),
    taxes: taxes.map((r) => ({ ...flowOf(r), accountId: r['account_id'] as Id, tax: taxOf(r) })),
    shifts: s.vatShifts.flatMap((v) => (v.accountId === null || v.date < range.from || v.date > range.to ? [] : [{ slot: range.cuts.filter((c) => c <= v.date).length, accountId: v.accountId, postings: v.postings }])),
  };
}

/** Movimientos con impuesto y sin categoría, por sentido. Los de una deuda o un arqueo ya saben a dónde van. */
export async function readTaxedLoose(tx: SqlExecutor, s: Scope, to: IsoDate): Promise<Array<{ direction: Direction; count: number; amountMinor: Minor }>> {
  if (!s.hasTaxes) return [];
  const rows = await runner(tx, s, { from: FIRST_DAY, to, cuts: [] })(
    `SELECT t.direction, COUNT(*) AS n, SUM(t.amount_minor) AS a
     FROM (SELECT DISTINCT x.transaction_id AS id FROM taxes k CROSS JOIN transaction_taxes x ON x.tax_id = k.id WHERE k.workspace_id = :ws AND x.amount_minor > 0) c
       CROSS JOIN transactions t ON t.id = c.id ${joins(s)}
     WHERE t.workspace_id = :ws AND t.status = 'active' AND ${FLOW} AND t.date BETWEEN :from AND :to
       AND ${categorySql(s)} IS NULL AND NOT ${linkedSql(s)} AND NOT ${countedSql(s)} GROUP BY 1`,
  );
  return rows.map((r) => ({ direction: r['direction'] as Direction, count: Number(r['n']), amountMinor: minorOf(r['a']) }));
}

// ── Suelto: cabezas (qué toca en la página) y hechos (con todo lo suyo) ──────────────

export type HeadType = 'movement' | 'debt' | 'settlement' | 'journal';
/** Lugar en el orden del libro: fecha, momento en que se anotó e id. */
export interface Head {
  type: HeadType;
  id: Id;
  date: IsoDate;
  at: Timestamp;
}
export type Place = readonly [date: IsoDate, at: Timestamp, id: Id];

export async function readHeads(
  tx: SqlExecutor,
  s: Scope,
  q: { from: IsoDate; to: IsoDate; after: Place | null; limit: number; settlements: readonly Settlement[] } & (
    | { mode: 'entries'; types: ReadonlySet<HeadType> }
    | { mode: 'lines'; needs: Needs; movementsOnly: boolean }
  ),
): Promise<Head[]> {
  const params: Record<string, SqlValue> = { ...scopeParams(s), from: q.from, to: q.to, lim: q.limit };
  if (q.after !== null) Object.assign(params, { k0: q.after[0], k1: q.after[1], k2: q.after[2] });
  const page = (date: string, at: string, id: string) =>
    `${date} BETWEEN :from AND :to${q.after === null ? '' : ` AND (${date}, ${at}, ${id}) > (:k0, :k1, :k2)`} ORDER BY ${date}, ${at}, ${id} LIMIT :lim`;
  const inJson = (name: string, ids: readonly Id[]): string => {
    params[name] = JSON.stringify(ids);
    return `IN (SELECT value FROM json_each(:${name}))`;
  };
  const arms: string[] = [];
  const wants = (type: HeadType): boolean => (q.mode === 'entries' ? q.types.has(type) : type === 'movement' || !q.movementsOnly);

  if (wants('movement')) {
    let which: string;
    let from = 'transactions t';
    if (q.mode === 'entries') {
      // Un asiento por transferencia (manda la salida) y uno por compra dividida (manda su primera parte).
      which = `NOT (t.kind = 'transfer' AND t.direction = 'in')
        AND NOT EXISTS (SELECT 1 FROM transaction_groups g JOIN transaction_groups h ON h.group_id = g.group_id JOIN transactions o ON o.id = h.transaction_id
          WHERE g.transaction_id = t.id AND o.id < t.id AND o.status = 'active' AND o.account_id = t.account_id AND o.date = t.date AND o.direction = t.direction AND o.kind = t.kind)`;
    } else {
      const { needs } = q;
      const any: string[] = [];
      if (needs.accountIds.length === 1) {
        params['account'] = needs.accountIds[0]!;
        any.push('t.account_id = :account');
      } else if (needs.accountIds.length > 1) any.push(`t.account_id ${inJson('accounts', needs.accountIds)}`);
      if (needs.openings) any.push("t.kind = 'opening'");
      const flow: string[] = [];
      if (needs.optionIds.length > 0) flow.push(`${categorySql(s)} ${inJson('options', needs.optionIds)}`);
      if (needs.unclassified) flow.push(`${categorySql(s)} IS NULL`);
      if (needs.debts && s.hasDebts) flow.push('e.id IS NOT NULL');
      if (needs.counted && s.hasCounts) flow.push(countedSql(s));
      if (needs.taxIds.length > 0 && s.hasTaxes) flow.push(`EXISTS (SELECT 1 FROM transaction_taxes x WHERE x.transaction_id = t.id AND x.tax_id ${inJson('taxes', needs.taxIds)})`);
      if (flow.length > 0) {
        any.push(`(${FLOW} AND (${flow.join(' OR ')}))`);
        from += `\n${joins(s)}`;
      }
      which = any.length === 0 ? '' : `(${any.join(' OR ')})`;
    }
    if (which !== '') {
      arms.push(`SELECT * FROM (SELECT 'movement' AS type, t.id AS id, t.date AS date, t.recorded_at AS at FROM ${from}
        WHERE t.workspace_id = :ws AND t.status = 'active' AND ${which} AND ${page('t.date', 't.recorded_at', 't.id')})`);
    }
  }
  const debtNeeds = q.mode === 'entries' || q.needs.debts || q.needs.unclassified || q.needs.optionIds.length > 0 || q.needs.taxIds.length > 0;
  if (wants('debt') && s.hasDebts && debtNeeds) {
    arms.push(`SELECT * FROM (SELECT 'debt' AS type, e.id AS id, e.date AS date, e.created_at AS at FROM debts d CROSS JOIN debt_entries e ON e.debt_id = d.id
      WHERE d.workspace_id = :ws AND e.transaction_id IS NULL AND e.voided_at IS NULL AND ${page('e.date', 'e.created_at', 'e.id')})`);
  }
  if (wants('settlement') && q.settlements.length > 0 && (q.mode === 'entries' || q.needs.settlements)) {
    params['settled'] = JSON.stringify(q.settlements.map((x) => [x.debtId, x.date, x.at]));
    const col = (n: number) => `(value ->> ${n})`;
    arms.push(`SELECT * FROM (SELECT 'settlement' AS type, ${col(0)} AS id, ${col(1)} AS date, ${col(2)} AS at FROM json_each(:settled)
      WHERE ${page(col(1), col(2), col(0))})`);
  }
  if (wants('journal') && (q.mode === 'entries' || q.needs.ledgerIds.length > 0)) {
    const which = q.mode === 'entries' ? '' : `AND EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = j.id AND l.ledger_account_id ${inJson('ledgers', q.needs.ledgerIds)})`;
    arms.push(`SELECT * FROM (SELECT 'journal' AS type, j.id AS id, j.date AS date, j.created_at AS at FROM journal_entries j
      WHERE j.workspace_id = :ws AND j.voided_at IS NULL ${which} AND ${page('j.date', 'j.created_at', 'j.id')})`);
  }
  if (arms.length === 0) return [];
  const sql = `SELECT type, id, date, at FROM (${arms.join('\nUNION ALL\n')}) ORDER BY date, at, id LIMIT :lim`;
  const rows = await tx.all<{ type: string; id: string; date: string; at: string }>(sql, usedBy(sql, params));
  return rows.map((r) => ({ type: r.type as HeadType, id: r.id, date: r.date, at: r.at }));
}

export interface MovementRow extends MovementFact {
  id: Id;
  date: IsoDate;
  at: Timestamp;
  seq: number;
  description: string;
  transferGroupId: Id | null;
  splitGroupId: Id | null;
  debtId: Id | null;
  debtEntryId: Id | null;
  loan: boolean;
  otherAccountId: Id | null;
  taxes: TaxFact[];
}

/** Movimientos activos por id. Con `whole`, también la otra pata de una transferencia y las demás partes de una división. */
export async function readMovements(tx: SqlExecutor, s: Scope, ids: readonly Id[], whole: boolean): Promise<MovementRow[]> {
  if (ids.length === 0) return [];
  const wanted = whole
    ? `SELECT value AS id FROM json_each(:ids)
       UNION SELECT b.id FROM json_each(:ids) w JOIN transactions a ON a.id = w.value JOIN transactions b ON b.transfer_group_id = a.transfer_group_id
       UNION SELECT h.transaction_id FROM json_each(:ids) w JOIN transaction_groups g ON g.transaction_id = w.value JOIN transaction_groups h ON h.group_id = g.group_id`
    : 'SELECT value AS id FROM json_each(:ids)';
  const sql = `SELECT t.id, t.date, t.recorded_at AS at, t.seq, t.description, t.account_id, t.kind, t.direction, t.amount_minor, t.transfer_group_id,
      (SELECT g.group_id FROM transaction_groups g WHERE g.transaction_id = t.id) AS split_group_id, ${categorySql(s)} AS category, ${countedSql(s)} AS counted,
      ${s.hasDebts ? `CASE WHEN ${linkedSql(s)} THEN json_array(d.id, e.id, d.side, e.kind, ${LOAN}) END` : 'NULL'} AS debt, ${principalSql(s)} AS principal, ${OTHER_ACCOUNT} AS other,
      ${s.hasTaxes ? '(SELECT json_group_array(json_array(x.tax_id, k.kind, x.amount_minor)) FROM transaction_taxes x JOIN taxes k ON k.id = x.tax_id WHERE x.transaction_id = t.id)' : "'[]'"} AS taxes,
      ${s.hasTaxes ? countedVatSql(s) : '0'} AS vat_counted
    FROM (${wanted}) want CROSS JOIN transactions t ON t.id = want.id ${joins(s)}
    WHERE t.workspace_id = :ws AND t.status = 'active' ORDER BY t.date, t.recorded_at, t.id`;
  const rows = await tx.all<Record<string, SqlValue>>(sql, usedBy(sql, { ...scopeParams(s), ids: JSON.stringify(ids) }));
  return rows.map((r) => {
    const debt = r['debt'] === null ? null : (JSON.parse(r['debt'] as string) as [Id, Id, DebtSide, DebtEntryKind, 0 | 1]);
    const taxes = (JSON.parse(r['taxes'] as string) as Array<[Id, TaxKind, Minor]>)
      .filter(([, kind]) => kind !== 'vat' || Number(r['vat_counted']) === 0)
      .map(([taxId, kind, amountMinor]) => ({ taxId, kind, amountMinor }));
    const sum = (kind: TaxKind) => taxes.reduce((acc, x) => acc + (x.kind === kind ? x.amountMinor : 0), 0);
    return {
      id: r['id'] as Id, date: r['date'] as IsoDate, at: r['at'] as Timestamp, seq: Number(r['seq']), description: r['description'] as string,
      accountId: r['account_id'] as Id, kind: r['kind'] as TxKind, direction: r['direction'] as Direction, amountMinor: minorOf(r['amount_minor']),
      transferGroupId: r['transfer_group_id'] as Id | null, splitGroupId: r['split_group_id'] as Id | null, categoryId: r['category'] as Id | null,
      counted: Number(r['counted']) === 1, debt: debt === null ? null : { side: debt[2], kind: debt[3] }, debtId: debt?.[0] ?? null, debtEntryId: debt?.[1] ?? null,
      loan: debt?.[4] === 1, otherAccountId: r['other'] as Id | null, principalMinor: minorOf(r['principal']), vatMinor: sum('vat'), withheldMinor: sum('withholding'), taxes,
    };
  });
}

export interface DebtRow extends DebtFact {
  id: Id;
  debtId: Id;
  name: string;
  note: string;
  invoice: { id: Id; number: number } | null;
  taxes: TaxFact[];
}

/** Líneas de deuda sin movimiento, por id. */
export async function readDebtLines(tx: SqlExecutor, ids: readonly Id[]): Promise<DebtRow[]> {
  if (ids.length === 0) return [];
  const rows = await tx.all<Record<string, SqlValue>>(
    `SELECT e.id, e.debt_id, d.name, e.note, d.side, e.kind, e.amount_minor, COALESCE(i.category_option_id, e.category_option_id) AS category, i.id AS invoice_id, i.number,
       CASE WHEN i.id IS NULL
         THEN (SELECT json_group_array(json_array(x.tax_id, k.kind, x.amount_minor)) FROM debt_entry_taxes x JOIN taxes k ON k.id = x.tax_id WHERE x.debt_entry_id = e.id)
         ELSE (SELECT json_group_array(json_array(l.tax_id, 'vat', l.tax_minor)) FROM invoice_lines l WHERE l.invoice_id = i.id AND l.tax_minor > 0) END AS taxes
     FROM json_each(?) want CROSS JOIN debt_entries e ON e.id = want.value JOIN debts d ON d.id = e.debt_id ${INVOICE}`,
    [JSON.stringify(ids)],
  );
  return rows.map((r) => {
    const byTax = new Map<Id, TaxFact>();
    for (const [taxId, kind, minor] of JSON.parse(r['taxes'] as string) as Array<[Id, TaxKind, Minor]>) {
      byTax.set(taxId, { taxId, kind, amountMinor: (byTax.get(taxId)?.amountMinor ?? 0) + minor });
    }
    const taxes = [...byTax.values()];
    const sum = (kind: TaxKind) => taxes.reduce((acc, x) => acc + (x.kind === kind ? x.amountMinor : 0), 0);
    return {
      id: r['id'] as Id, debtId: r['debt_id'] as Id, name: r['name'] as string, note: r['note'] as string, side: r['side'] as DebtSide, kind: r['kind'] as DebtEntryKind,
      categoryId: r['category'] as Id | null, amountMinor: minorOf(r['amount_minor']), taxes, vatMinor: sum('vat'), withheldMinor: sum('withholding'),
      invoice: r['invoice_id'] === null ? null : { id: r['invoice_id'] as Id, number: Number(r['number']) },
    };
  });
}

export interface JournalRow {
  id: Id;
  number: number;
  date: IsoDate;
  memo: string;
  totalMinor: Minor;
  voidedAt: Timestamp | null;
  voidReason: string | null;
  createdAt: Timestamp;
  lines: Array<{ ledgerAccountId: Id; debitMinor: Minor; creditMinor: Minor; note: string }>;
}

export async function readJournal(tx: SqlExecutor, where: string, params: readonly SqlValue[]): Promise<JournalRow[]> {
  const rows = await tx.all<Record<string, SqlValue>>(
    `SELECT j.id, j.number, j.date, j.memo, j.total_minor, j.voided_at, j.void_reason, j.created_at,
       (SELECT json_group_array(json_array(l.ledger_account_id, l.debit_minor, l.credit_minor, l.note) ORDER BY l.ord) FROM journal_lines l WHERE l.entry_id = j.id) AS lines
     FROM journal_entries j WHERE ${where}`,
    params,
  );
  return rows.map((r) => ({
    id: r['id'] as Id, number: Number(r['number']), date: r['date'] as IsoDate, memo: r['memo'] as string, totalMinor: minorOf(r['total_minor']),
    voidedAt: r['voided_at'] as Timestamp | null, voidReason: r['void_reason'] as string | null, createdAt: r['created_at'] as Timestamp,
    lines: (JSON.parse(r['lines'] as string) as Array<[Id, Minor, Minor, string]>).map(([ledgerAccountId, debitMinor, creditMinor, note]) => ({ ledgerAccountId, debitMinor, creditMinor, note })),
  }));
}
