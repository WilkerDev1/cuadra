// Lo que le falta a un libro para cerrar un mes: qué es cada cosa y cuántas hay. La única lectura de «sin categoría», «sin
// comprobante», «sin conciliar», «sin contar» y «sin contestar»: el registro (services/attention.ts) la usa con un espacio
// y la cartera (services/clients.ts), con todos. Lo que son movimientos se cuenta con el mismo filtro que abre su lista.
import { FIRST_DAY } from '../books/facts';
import { monthKey } from '../dates';
import { shiftMonth } from '../fiscal/do/holidays';
import { obligationsFor, type Obligation } from '../fiscal/do/obligations';
import type { FiscalProfile } from '../fiscal/do/types';
import type { TaxIdValue } from '../fiscal/tax-id';
import type { Clock, SqlExecutor, SqlValue } from '../ports';
import { minorOf } from '../services/queries';
import { compileFilter } from '../sql/filter';
import { selectColumns, type FiscalProfileRecord } from '../sql/rows';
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
  receipts: PendingRows;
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

/** Un viaje por cosa, sean uno o veinte espacios. */
export async function readPending(tx: SqlExecutor, clock: Clock, periods: readonly PendingPeriod[]): Promise<Map<Id, Pending>> {
  const unclassified = await countRows(tx, clock, periods, 'incomplete');
  const receipts = await countRows(tx, clock, periods, 'receiptMissing');
  const out = new Map<Id, Pending>(
    periods.map((p, i) => [p.workspaceId, { unclassified: unclassified[i]!, receipts: receipts[i]!, unreconciled: [], uncounted: [], questions: 0, hasBanks: false, hasCash: false }]),
  );
  const spaces = JSON.stringify(
    periods.map(({ workspaceId, from, to }) => {
      const month = `${monthKey(to)}-01`;
      return { id: workspaceId, since: from ?? FIRST_DAY, until: to, month: from !== null && from > month ? from : month };
    }),
  );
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

/** El perfil que valía ese día en cada espacio. */
export async function readProfiles(tx: SqlExecutor, workspaceIds: readonly Id[], date: IsoDate): Promise<Map<Id, FiscalProfile>> {
  const rows = await tx.all<FiscalProfileRecord>(
    `SELECT ${selectColumns('fiscal_profiles', 'p')} FROM json_each(?) j CROSS JOIN fiscal_profiles p ON p.workspace_id = j.value WHERE p.from_date <= ? ORDER BY p.from_date`, [JSON.stringify(workspaceIds), date]);
  return new Map(
    rows.map((r) => [
      r.workspace_id,
      {
        legalName: r.legal_name,
        taxId: r.tax_id === null ? null : { kind: r.tax_id_kind as TaxIdValue['kind'], value: r.tax_id },
        person: r.person as FiscalProfile['person'],
        regime: r.regime as FiscalProfile['regime'],
        size: r.size as FiscalProfile['size'],
        fiscalYearEnd: r.fiscal_year_end as FiscalProfile['fiscalYearEnd'],
        billing: r.billing as FiscalProfile['billing'],
        hasEmployees: Number(r.has_employees) === 1,
      },
    ]),
  );
}

/** Lo que ya se marcó como presentado: `${obligación}|${periodo}` de cada espacio. */
export async function readFiled(tx: SqlExecutor, workspaceIds: readonly Id[]): Promise<Map<Id, Set<string>>> {
  const out = new Map<Id, Set<string>>(workspaceIds.map((id) => [id, new Set()]));
  for (const r of await tx.all<{ ws: Id; obligation: string; period: string }>(
    'SELECT f.workspace_id AS ws, f.obligation, f.period FROM json_each(?) j CROSS JOIN filings f ON f.workspace_id = j.value WHERE f.voided_at IS NULL', [JSON.stringify(workspaceIds)],
  )) out.get(r.ws)!.add(`${r.obligation}|${r.period}`);
  return out;
}
export const isFiled = (filed: ReadonlySet<string>, o: Pick<Obligation, 'key' | 'period'>): boolean => filed.has(`${o.key}|${o.period}`);

/** Lo que se presenta por ese mes: vence en el siguiente. */
export const obligationsOfMonth = (profile: FiscalProfile, month: string): Obligation[] => obligationsFor(profile, shiftMonth(month, 1));
