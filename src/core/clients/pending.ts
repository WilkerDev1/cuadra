// Lo que le falta a un libro para cerrar un mes: qué es cada cosa y cuántas hay. La única lectura de «sin categoría», «sin
// comprobante», «sin conciliar», «sin contar» y «sin contestar»: el registro (services/attention.ts) la usa con un espacio
// y la cartera (services/clients.ts), con todos. Lo que son movimientos se cuenta con el mismo filtro que abre su lista.
import { FIRST_DAY } from '../books/facts';
import { monthKey, monthRange } from '../dates';
import { shiftMonth } from '../fiscal/do/holidays';
import { alwaysFilesIr17, obligationsFor, type Obligation } from '../fiscal/do/obligations';
import type { FiscalProfile } from '../fiscal/do/types';
import type { Clock, SqlExecutor, SqlValue } from '../ports';
import { isDeliverable, loadMonthBook, reopens, toFiling } from '../services/fiscal-month';
import { readHistories, versionOf } from '../services/fiscal-profile';
import { loadFiscalRows, type FiscalRows } from '../services/fiscal-rows';
import { minorOf } from '../services/queries';
import { compileFilter, creditReceiptMissingSql } from '../sql/filter';
import { selectColumns, type FilingRecord } from '../sql/rows';
import { VAT_WITHHOLDING_PREFIX } from '../tax-math';
import type { Id, IsoDate, Minor, TxFilter } from '../types';

export interface PendingPeriod {
  workspaceId: Id;
  /** null: desde el principio del libro. */
  from: IsoDate | null;
  to: IsoDate;
}
export interface PendingAccount {
  accountId: Id;
  name: string;
  /** Hasta cuándo está conciliada, o cuándo se contó por última vez. */
  last: IsoDate | null;
}
export interface PendingRows {
  count: number;
  inMinor: Minor;
  outMinor: Minor;
}
export interface Pending {
  unclassified: PendingRows;
  /** Gastos anotados sin comprobante: la lista de Movimientos que abre `pendingFilter` suma lo mismo. */
  receipts: PendingRows;
  /** Compras a crédito sin comprobante, que no son movimientos. `first`: el mes por donde empezar a ponerlos. */
  credit: { count: number; totalMinor: Minor; first: string | null };
  /** `open`: la conciliación que se quedó a medias, si hay una. */
  unreconciled: Array<PendingAccount & { open: { id: Id; through: IsoDate; since: IsoDate } | null }>;
  uncounted: PendingAccount[];
  /** Preguntas sin contestar. */
  questions: number;
  /** ¿Hay en este periodo cuentas que conciliar o cajas que contar, estén hechas o no? */
  hasBanks: boolean;
  hasCash: boolean;
}

/** Es el libro de alguien que declara: tiene perfil fiscal, es la copia de un cliente o nació de la plantilla del despacho. */
export const isClientSql = (w: string): string => `(${w}.template_id = 'despacho'
  OR EXISTS (SELECT 1 FROM fiscal_profiles p WHERE p.workspace_id = ${w}.id)
  OR EXISTS (SELECT 1 FROM settings s WHERE s.scope_id = ${w}.id AND s.key = 'review.copy'))`;

/** El filtro de Movimientos que enseña justo lo que cuenta cada cifra. */
export const pendingFilter = (flag: 'incomplete' | 'receiptMissing', { from, to }: Pick<PendingPeriod, 'from' | 'to'>): TxFilter => ({
  [flag]: true,
  period: { ...(from === null ? {} : { from }), to },
});

/** Términos por sentencia: SQLite admite 500 en un UNION. */
const CHUNK = 200;

async function countRows(tx: SqlExecutor, clock: Clock, periods: readonly PendingPeriod[], flag: 'incomplete' | 'receiptMissing'): Promise<PendingRows[]> {
  const out: PendingRows[] = [];
  for (let at = 0; at < periods.length; at += CHUNK) {
    const params: Record<string, SqlValue> = {};
    const parts = periods.slice(at, at + CHUNK).map((p, i) => {
      const compiled = compileFilter(pendingFilter(flag, p), { workspaceId: p.workspaceId, clock, paramPrefix: `p${i}_` });
      Object.assign(params, compiled.params);
      return `SELECT ${i} AS i, COUNT(*) AS n, SUM(CASE t.kind WHEN 'income' THEN t.amount_minor END) AS entered, SUM(CASE t.kind WHEN 'expense' THEN t.amount_minor END) AS spent
        FROM transactions t WHERE ${compiled.where}`;
    });
    const rows = await tx.all<{ n: number; entered: number | null; spent: number | null }>(`${parts.join(' UNION ALL ')} ORDER BY i`, params);
    out.push(...rows.map((r) => ({ count: Number(r.n), inMinor: minorOf(r.entered), outMinor: minorOf(r.spent) })));
  }
  return out;
}

// `month`: al cerrar varios meses de una vez cuenta el último. Conciliada o contada en enero no vale para cerrar hasta mayo.
const SPACES = `s AS MATERIALIZED (SELECT value ->> 'id' AS id, value ->> 'since' AS since, value ->> 'until' AS until, value ->> 'month' AS month FROM json_each(:spaces))`;
const MOVED = "EXISTS (SELECT 1 FROM transactions t WHERE t.account_id = a.id AND t.status = 'active' AND t.date BETWEEN s.since AND s.until)";

/**
 * Sin conciliar: se movió en el periodo y ninguna conciliación terminada llega al mes que se cierra. Basta con que caiga en
 * el mes: una tarjeta corta el 15. Se pide de las cuentas que ya se conciliaron alguna vez y, si el libro es de alguien que
 * declara, de todos los bancos y tarjetas: quien revisa necesita verlos aunque su dueño nunca lo haya hecho. Una a medias
 * sigue sin conciliar, y se dice cuál es.
 */
const BANKS = `WITH ${SPACES}
  SELECT s.id AS ws, a.id, a.name, (SELECT MAX(e.through_date) FROM statements e WHERE e.account_id = a.id AND e.status = 'done') AS last,
    (SELECT json_object('id', e.id, 'through', e.through_date, 'since', substr(e.created_at, 1, 10)) FROM statements e WHERE e.account_id = a.id AND e.status = 'open' ORDER BY e.through_date, e.id LIMIT 1) AS open,
    EXISTS (SELECT 1 FROM statements e WHERE e.account_id = a.id AND e.status = 'done' AND e.through_date >= s.month) AS done
  FROM s JOIN workspaces w ON w.id = s.id JOIN accounts a ON a.workspace_id = s.id
  WHERE a.archived_at IS NULL AND (EXISTS (SELECT 1 FROM statements e WHERE e.account_id = a.id) OR (a.type IN ('bank', 'card') AND ${isClientSql('w')})) AND ${MOVED}
  ORDER BY a.sort_order, a.id`;

/** Sin contar: una caja propia que se movió en el periodo y no se ha contado en el mes que se cierra ni después. */
const CASH = `WITH ${SPACES}
  SELECT s.id AS ws, a.id, a.name, (SELECT MAX(c.date) FROM cash_counts c WHERE c.account_id = a.id) AS last, NULL AS open,
    EXISTS (SELECT 1 FROM cash_counts c WHERE c.account_id = a.id AND c.date >= s.month) AS done
  FROM s JOIN accounts a ON a.workspace_id = s.id
  WHERE a.type = 'cash' AND a.archived_at IS NULL AND a.held_for IS NULL AND ${MOVED}
  ORDER BY a.sort_order, a.id`;

const CREDIT = `WITH ${SPACES}
  SELECT s.id AS ws, COUNT(*) AS n, SUM(e.amount_minor) AS total, MIN(e.date) AS first
  FROM s CROSS JOIN debts d ON d.workspace_id = s.id CROSS JOIN debt_entries e ON e.debt_id = d.id AND e.date BETWEEN s.since AND s.until
  WHERE ${creditReceiptMissingSql('e', 'd')}
  GROUP BY s.id`;

/** Un viaje por cosa, sean uno o veinte espacios. */
export async function readPending(tx: SqlExecutor, clock: Clock, periods: readonly PendingPeriod[]): Promise<Map<Id, Pending>> {
  const unclassified = await countRows(tx, clock, periods, 'incomplete');
  const receipts = await countRows(tx, clock, periods, 'receiptMissing');
  const out = new Map<Id, Pending>(
    periods.map((p, i) => [p.workspaceId, { unclassified: unclassified[i]!, receipts: receipts[i]!, credit: { count: 0, totalMinor: 0, first: null }, unreconciled: [], uncounted: [], questions: 0, hasBanks: false, hasCash: false }]),
  );
  const spaces = JSON.stringify(
    periods.map(({ workspaceId, from, to }) => {
      const month = `${monthKey(to)}-01`;
      return { id: workspaceId, since: from ?? FIRST_DAY, until: to, month: from !== null && from > month ? from : month };
    }),
  );
  for (const r of await tx.all<{ ws: Id; n: number; total: number; first: IsoDate }>(CREDIT, { spaces })) {
    out.get(r.ws)!.credit = { count: Number(r.n), totalMinor: minorOf(r.total), first: monthKey(r.first) };
  }
  type Row = { ws: Id; id: Id; name: string; last: IsoDate | null; open: string | null; done: 0 | 1 };
  for (const r of await tx.all<Row>(BANKS, { spaces })) {
    const p = out.get(r.ws)!;
    p.hasBanks = true;
    if (Number(r.done) === 0) p.unreconciled.push({ accountId: r.id, name: r.name, last: r.last, open: r.open === null ? null : (JSON.parse(r.open) as { id: Id; through: IsoDate; since: IsoDate }) });
  }
  for (const r of await tx.all<Row>(CASH, { spaces })) {
    const p = out.get(r.ws)!;
    p.hasCash = true;
    if (Number(r.done) === 0) p.uncounted.push({ accountId: r.id, name: r.name, last: r.last });
  }
  for (const r of await tx.all<{ id: Id; n: number }>(
    'SELECT q.workspace_id AS id, COUNT(*) AS n FROM json_each(?) j CROSS JOIN questions q ON q.workspace_id = j.value WHERE q.closed_at IS NULL AND q.answer IS NULL GROUP BY q.workspace_id',
    [JSON.stringify(periods.map((p) => p.workspaceId))],
  )) out.get(r.id)!.questions = Number(r.n);
  return out;
}

// ── Lo que se declara ────────────────────────────────────────────────────────────────

/**
 * Los meses, desde `from`, en que el libro trae un pago al exterior. Lo decide quien arma el 609: aquí solo se busca en qué
 * meses puede haber uno, y las filas se leen de esos. `needed` se salta los que no cambian nada.
 */
export async function readAbroad(tx: SqlExecutor, workspaceIds: readonly Id[], from: string, needed: (workspaceId: Id, month: string) => boolean = () => true): Promise<Map<Id, Set<string>>> {
  const out = new Map<Id, Set<string>>(workspaceIds.map((id) => [id, new Set()]));
  const maybe = await tx.all<{ ws: Id; month: string }>(
    // De un abono vale la fecha de su movimiento: si se cambió, la de la línea de la deuda se queda atrás.
    `SELECT DISTINCT v.workspace_id AS ws, substr(COALESCE(t.date, pt.date, p.date), 1, 7) AS month
     FROM json_each(:ids) j CROSS JOIN vouchers v ON v.workspace_id = j.value JOIN voucher_links l ON l.voucher_id = v.id
       LEFT JOIN transactions t ON t.id = l.transaction_id AND t.status = 'active'
       LEFT JOIN debt_entries e ON e.id = l.debt_entry_id
       LEFT JOIN debt_entries p ON p.debt_id = e.debt_id AND p.kind = 'payment' AND p.voided_at IS NULL
       LEFT JOIN transactions pt ON pt.id = p.transaction_id
     WHERE v.side = 'received' AND v.voided_at IS NULL AND substr(v.number, 1, 3) IN ('B17', 'E47') AND substr(COALESCE(t.date, pt.date, p.date), 1, 7) >= :from`,
    { ids: JSON.stringify(workspaceIds), from },
  );
  for (const { ws, month } of maybe) if (needed(ws, month) && (await loadFiscalRows(tx, ws, month, null)).foreign.length > 0) out.get(ws)!.add(month);
  return out;
}

/** ¿Se retuvo ISR a alguien? Lo que dicen las filas con las que se arma la hoja del IR-17. */
export const withheldIn = ({ isr }: Pick<FiscalRows, 'isr'>): boolean => isr.some((e) => e.withheldMinor > 0);

/** Los meses, desde `from`, en que se retuvo ISR a alguien. Como con lo de fuera: aquí se busca dónde puede haberlo. */
export async function readWithheld(tx: SqlExecutor, workspaceIds: readonly Id[], from: string, needed: (workspaceId: Id, month: string) => boolean = () => true): Promise<Map<Id, Set<string>>> {
  const out = new Map<Id, Set<string>>(workspaceIds.map((id) => [id, new Set()]));
  const maybe = await tx.all<{ ws: Id; month: string }>(
    `SELECT DISTINCT x.workspace_id AS ws, substr(t.date, 1, 7) AS month
     FROM json_each(:ids) j CROSS JOIN taxes x ON x.workspace_id = j.value AND x.kind = 'withholding' AND COALESCE(x.key, '') NOT LIKE '${VAT_WITHHOLDING_PREFIX}%'
       JOIN transaction_taxes l ON l.tax_id = x.id AND l.amount_minor > 0
       JOIN transactions t ON t.id = l.transaction_id AND t.status = 'active' AND t.direction = 'out'
     WHERE substr(t.date, 1, 7) >= :from`,
    { ids: JSON.stringify(workspaceIds), from },
  );
  for (const { ws, month } of maybe) if (needed(ws, month) && withheldIn(await loadFiscalRows(tx, ws, month, null))) out.get(ws)!.add(month);
  return out;
}

/** Quien declara y lo que ya marcó. */
export interface Filer {
  /**
   * El perfil con el que se declara ese mes ('AAAA-MM'), con lo que añade el libro: el que valía al terminar. Los meses por
   * venir usan el último. null: entonces no había datos. No hay un perfil «de ahora»: con él se calculaba junio.
   */
  profileAt(period: string): FiscalProfile | null;
  /** Lo que ya no está pendiente: `${obligación}|${periodo}`. Lo que «no tocaba» vuelve a tocar si el libro trae algo de ese mes. */
  filed: ReadonlySet<string>;
}
/** Los espacios con datos fiscales. `from`: el primer mes por el que se va a preguntar. */
export async function readFilers(tx: SqlExecutor, workspaceIds: readonly Id[], from: string): Promise<Map<Id, Filer>> {
  const histories = await readHistories(tx, workspaceIds);
  const ids = [...histories.keys()];
  if (ids.length === 0) return new Map();
  // De cada cosa manda la última marca.
  const latest = new Map<string, FilingRecord>();
  for (const r of await tx.all<FilingRecord>(
    `SELECT ${selectColumns('filings', 'f')} FROM json_each(?) j CROSS JOIN filings f ON f.workspace_id = j.value WHERE f.voided_at IS NULL ORDER BY f.created_at, f.id`,
    [JSON.stringify(ids)],
  )) latest.set(`${r.workspace_id}|${r.obligation}|${r.period}`, r);
  const skipped = (ws: Id, month: string) => latest.get(`${ws}|609|${month}`)?.status === 'not_applicable';
  // Si ya se contestó que sí y nadie ha dicho que ese mes no toca, el libro no cambia nada.
  const abroad = await readAbroad(tx, ids, from, (ws, month) => versionOf(histories.get(ws)!, month)?.paysAbroad !== true || skipped(ws, month));
  const withheld = await readWithheld(tx, ids, from, (ws, month) => {
    const p = versionOf(histories.get(ws)!, month);
    return p !== null && !alwaysFilesIr17(p);
  });
  const filed = new Map(ids.map((id) => [id, new Set<string>()]));
  for (const r of latest.values()) {
    if (r.status === 'not_applicable' && r.period >= from && isDeliverable(r.obligation)) {
      // El 609 solo depende de que haya un pago fuera; los demás hay que mirarlos, y son muy pocos.
      const again = r.obligation === '609' ? abroad.get(r.workspace_id)!.has(r.period) : reopens(toFiling(r), await loadMonthBook(tx, r.workspace_id, r.period, monthRange(r.period).to));
      if (again) continue;
    }
    filed.get(r.workspace_id)!.add(`${r.obligation}|${r.period}`);
  }
  return new Map(ids.map((id) => {
    const profileAt = (period: string): FiscalProfile | null => {
      const p = versionOf(histories.get(id)!, period);
      return p === null ? null : { ...p, abroadMonths: abroad.get(id)!, withheldMonths: withheld.get(id)! };
    };
    return [id, { profileAt, filed: filed.get(id)! }];
  }));
}
export const isFiled = (filed: ReadonlySet<string>, o: Pick<Obligation, 'key' | 'period'>): boolean => filed.has(`${o.key}|${o.period}`);

/** Lo que se presenta por ese mes, con el perfil de ese mes: vence en el siguiente. */
export function obligationsOfMonth(filer: Pick<Filer, 'profileAt'>, month: string): Obligation[] {
  const profile = filer.profileAt(month);
  return profile === null ? [] : obligationsFor(profile, shiftMonth(month, 1));
}
