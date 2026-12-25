// Correcciones del ITBIS que no se ven en el movimiento, sino en su comprobante: lo que se lleva al costo y las notas de
// crédito. Son pocas, así que se calculan aquí una vez, como las deudas cerradas con saldo, y las suman igual la balanza, el
// diario y el flujo.
//
// Un movimiento manda su ITBIS a adelantado si sale dinero y a por pagar si entra (rules.ts). Eso falla en tres casos:
//   - el ITBIS que no da crédito es costo: sale de adelantado y va a la categoría;
//   - una nota de crédito va al revés que el dinero: lo que devuelve un proveedor baja lo adelantado, no es ITBIS cobrado;
//   - una nota mía de más de 30 días no baja el ITBIS por pagar: la pone la venta.
import { isLateNote, shareCost } from '../fiscal/do/vat-credit';
import type { SqlExecutor } from '../ports';
import { taxesJsonSql, vatAlreadyCountedSql } from '../sql/rows';
import type { Direction, Id, IsoDate, Minor } from '../types';
import { categoryRef, type Posting } from './rules';

export interface VatShift {
  /** El hecho al que acompaña: un movimiento o una línea de deuda. */
  source: 'movement' | 'debt';
  id: Id;
  date: IsoDate;
  /** La cuenta de dinero, si lo movió. */
  accountId: Id | null;
  postings: Posting[];
}

interface Part {
  source: VatShift['source'];
  id: Id;
  date: IsoDate;
  accountId: Id | null;
  direction: Direction;
  category: Id | null;
  taxes: Array<{ taxId: Id; amountMinor: Minor }>;
}
type Row = {
  voucher: Id; number: string | null; cost: number; doc_date: IsoDate; original: IsoDate | null;
  source: string; id: Id; date: IsoDate; account_id: Id | null; direction: Direction; category: Id | null; taxes: string;
};

const minus = (n: Minor): Minor => (n === 0 ? 0 : -n);

function shiftsOf(parts: readonly Part[], v: { note: boolean; late: boolean; costMinor: Minor }): VatShift[] {
  const costs = shareCost(v.costMinor, parts.flatMap((p) => p.taxes.map((x) => x.amountMinor)));
  let n = 0;
  return parts.map((p) => {
    const postings: Posting[] = [];
    // + debe. Lo que ya puso el movimiento: de salida, al debe; de entrada, al haber.
    const s = p.direction === 'out' ? 1 : -1;
    const real: Direction = v.note ? (p.direction === 'in' ? 'out' : 'in') : p.direction;
    for (const x of p.taxes) {
      const cost = costs[n++]!;
      if (v.note) {
        postings.push({ ref: { to: 'tax', id: x.taxId, direction: p.direction }, minor: minus(s * x.amountMinor) });
        postings.push({ ref: { to: 'tax', id: x.taxId, direction: real }, minor: s * x.amountMinor });
      }
      const moved = real === 'out' ? cost : v.late ? x.amountMinor : 0;
      postings.push({ ref: { to: 'tax', id: x.taxId, direction: real }, minor: minus(s * moved) });
      postings.push({ ref: categoryRef(p.category, p.direction), minor: s * moved });
    }
    return { source: p.source, id: p.id, date: p.date, accountId: p.accountId, postings: postings.filter((x) => x.minor !== 0) };
  }).filter((x) => x.postings.length > 0);
}

export async function readVatShifts(tx: SqlExecutor, s: { workspaceId: Id; categoryFieldIds: readonly Id[]; hasTaxes: boolean }): Promise<VatShift[]> {
  if (!s.hasTaxes) return [];
  const option = s.categoryFieldIds.map((_, n) => `(SELECT c.value_option_id FROM transaction_field_values c WHERE c.transaction_id = t.id AND c.field_id = :cat${n})`);
  const category = option.length === 0 ? 'NULL' : option.length === 1 ? option[0]! : `COALESCE(${option.join(', ')})`;
  // CROSS JOIN: se empieza por estos pocos comprobantes, nunca por los enlaces ni los movimientos del libro.
  const rows = await tx.all<Row>(
    `WITH paper AS MATERIALIZED (
       SELECT * FROM vouchers INDEXED BY vouchers_to_cost WHERE workspace_id = :ws AND vat_to_cost_minor > 0 AND voided_at IS NULL AND side = 'received'
       UNION SELECT * FROM vouchers INDEXED BY vouchers_notes WHERE workspace_id = :ws AND substr(number, 2, 2) IN ('04', '34') AND voided_at IS NULL)
     SELECT paper.id AS voucher, paper.number, paper.vat_to_cost_minor AS cost, paper.doc_date,
       (SELECT o.doc_date FROM vouchers o WHERE o.workspace_id = :ws AND o.number = paper.modifies AND o.side = paper.side AND o.voided_at IS NULL ORDER BY o.doc_date LIMIT 1) AS original,
       'movement' AS source, t.id, t.date, t.account_id, t.direction, ${category} AS category, ${taxesJsonSql('t.id')} AS taxes
     FROM paper CROSS JOIN voucher_links l ON l.voucher_id = paper.id CROSS JOIN transactions t ON t.id = l.transaction_id
     WHERE t.status = 'active' AND t.kind IN ('income', 'expense') AND NOT ${vatAlreadyCountedSql('t')}
     UNION ALL
     SELECT paper.id, paper.number, paper.vat_to_cost_minor, paper.doc_date, NULL, 'debt', e.id, e.date, NULL, CASE d.side WHEN 'owe' THEN 'out' ELSE 'in' END, e.category_option_id,
       (SELECT json_group_array(json_array(y.tax_id, y.base_minor, y.amount_minor)) FROM debt_entry_taxes y WHERE y.debt_entry_id = e.id)
     FROM paper CROSS JOIN voucher_links l ON l.voucher_id = paper.id CROSS JOIN debt_entries e ON e.id = l.debt_entry_id CROSS JOIN debts d ON d.id = e.debt_id
     WHERE e.voided_at IS NULL AND e.kind = 'charge' AND e.transaction_id IS NULL
     ORDER BY 1, 8, 7`,
    { ws: s.workspaceId, ...Object.fromEntries(s.categoryFieldIds.map((id, n) => [`cat${n}`, id])) },
  );
  const vat = new Set((await tx.all<{ id: Id }>("SELECT id FROM taxes WHERE workspace_id = ? AND kind = 'vat'", [s.workspaceId])).map((r) => r.id));
  const groups = new Map<Id, Row[]>();
  for (const r of rows) groups.set(r.voucher, [...(groups.get(r.voucher) ?? []), r]);
  const out: VatShift[] = [];
  for (const list of groups.values()) {
    const first = list[0]!;
    const note = /^(?:B04|E34)/.test(first.number ?? '');
    const parts = list.map((r): Part => ({
      source: r.source as Part['source'], id: r.id, date: r.date, accountId: r.account_id, direction: r.direction, category: r.category,
      taxes: (JSON.parse(r.taxes) as Array<[Id, Minor, Minor]>).filter(([id]) => vat.has(id)).map(([taxId, , amountMinor]) => ({ taxId, amountMinor })).sort((a, b) => (a.taxId < b.taxId ? -1 : 1)),
    }));
    out.push(...shiftsOf(parts, { note, late: note && isLateNote(first.original, first.doc_date), costMinor: Number(first.cost) }));
  }
  // Las notas que salen de una factura ya restan solas (son un abono): solo falta devolver las que llegan tarde.
  const late = await tx.all<{ entry: Id; date: IsoDate; original: IsoDate; category: Id | null; tax_id: Id; amount: number }>(
    `SELECT n.debt_entry_id AS entry, n.issue_date AS date, o.issue_date AS original, n.category_option_id AS category, l.tax_id, SUM(l.tax_minor) AS amount
     FROM invoices n JOIN invoices o ON o.id = n.related_invoice_id JOIN invoice_lines l ON l.invoice_id = n.id
     WHERE n.workspace_id = ? AND n.kind = 'credit_note' AND n.status = 'issued' AND l.tax_minor > 0 AND n.debt_entry_id IS NOT NULL AND n.issue_date > date(o.issue_date, '+30 day')
     GROUP BY n.id, l.tax_id ORDER BY n.id, l.tax_id`,
    [s.workspaceId],
  );
  for (const r of late) {
    const amount = Number(r.amount);
    out.push({ source: 'debt', id: r.entry, date: r.date, accountId: null, postings: [{ ref: { to: 'tax', id: r.tax_id, direction: 'in' }, minor: -amount }, { ref: categoryRef(r.category, 'in'), minor: amount }] });
  }
  return out;
}
