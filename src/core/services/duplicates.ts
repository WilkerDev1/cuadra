// Posibles duplicados: las consultas. La regla está en core/duplicates.ts.
import { addDays, diffDays } from '../dates';
import {
  chargeGroup,
  DUPLICATE_DAYS,
  DUPLICATE_ROUTINE_WINDOW_DAYS,
  duplicateDays,
  duplicateKey,
  duplicatePairs,
  isEveryday,
  isRoutine,
  repeatsOf,
  type Charge,
  type ChargeRow,
  type DuplicatePair,
} from '../duplicates';
import type { SqlExecutor, SqlValue } from '../ports';
import type { Direction, Id, IsoDate, Minor } from '../types';
import { receiptHeadSql, receiptMinorSql } from './receipts';

// Una transferencia son dos filas y una sola cosa que mirar: el lado de salida. Una compra dividida, varias: se compara
// entera, por su primer movimiento y con el total del recibo.
const ONE_SIDE = "t.status = 'active' AND t.kind <> 'opening' AND (t.kind <> 'transfer' OR t.direction = 'out')";
const COUNTS = `${ONE_SIDE} AND ${receiptHeadSql('t')}`;
const AMOUNT = receiptMinorSql('t');
/** Cada cosa que comparar, con lo justo para saber si tiene otra igual cerca. */
const oneSql = (from: string, where: string, whole: string): string => `SELECT t.rowid AS rid, t.account_id, t.direction, t.date, ${whole} AS whole FROM ${from} WHERE t.workspace_id = :ws AND ${where}`;
/** Desde una fecha son pocos: se lee cada uno. */
const RECENT = oneSql('transactions t', `${COUNTS} AND t.date >= :from`, AMOUNT);
/**
 * El libro entero: lo que no está dividido, casi todo, sale del índice sin abrir el movimiento, y solo lo dividido se suma.
 * Con 50 000 movimientos es la diferencia entre 250 y 70 ms.
 */
const WHOLE_BOOK = `${oneSql('transactions t', `${ONE_SIDE} AND t.rowid NOT IN (SELECT s.rowid FROM transaction_groups g CROSS JOIN transactions s ON s.id = g.transaction_id)`, 't.amount_minor')}
  UNION ALL ${oneSql('transaction_groups g CROSS JOIN transactions t ON t.id = g.transaction_id', COUNTS, AMOUNT)}`;
/** Los números de factura o de referencia de `t`, por campo, como JSON. */
export const referencesSql = `(SELECT json_group_object(v.field_id, COALESCE(v.value_text, v.value_number)) FROM transaction_field_values v JOIN fields f ON f.id = v.field_id
  WHERE v.transaction_id = t.id AND f.role = 'reference' AND COALESCE(v.value_text, v.value_number) IS NOT NULL)`;
const COLUMNS = `t.id, t.seq, t.account_id, t.kind, t.direction, ${AMOUNT} AS amount_minor, t.date, t.recorded_at, t.batch_id, t.description, ${referencesSql} AS refs`;

type Row = {
  id: Id; seq: number; account_id: Id; kind: string; direction: string; amount_minor: number; date: IsoDate;
  recorded_at: string; batch_id: Id | null; description: string; refs: string | null;
};
export interface DuplicateRow extends ChargeRow {
  kind: string;
}

export const parseReferences = (json: string | null): Record<Id, string> =>
  json === null ? {} : Object.fromEntries(Object.entries(JSON.parse(json) as Record<Id, string | number>).map(([k, v]) => [k, String(v)]));

const toRow = (r: Row): DuplicateRow => ({
  id: r.id,
  seq: Number(r.seq),
  accountId: r.account_id,
  kind: r.kind,
  direction: r.direction as Direction,
  amountMinor: Number(r.amount_minor),
  date: r.date,
  recordedAt: r.recorded_at,
  batchId: r.batch_id,
  description: r.description,
  references: parseReferences(r.refs),
});

/** Todo lo de unos grupos a menos de un año largo de esas fechas: con eso se juzga si es costumbre. */
async function historyOf(tx: SqlExecutor, charges: ReadonlyArray<Pick<Charge, 'accountId' | 'direction' | 'amountMinor' | 'date'>>): Promise<DuplicateRow[]> {
  const accounts = [...new Set(charges.map((c) => c.accountId))];
  const dates = charges.map((c) => c.date).sort();
  const groups = new Set(charges.map(chargeGroup));
  // El total de un recibo solo se conoce al sumarlo: los divididos vienen todos y se descartan aquí.
  const rows = await tx.all<Row>(
    `SELECT ${COLUMNS} FROM transactions t
     WHERE t.account_id IN (SELECT value FROM json_each(?)) AND t.date BETWEEN ? AND ?
       AND (t.account_id || '|' || t.direction || '|' || t.amount_minor IN (SELECT value FROM json_each(?))
            OR t.id IN (SELECT transaction_id FROM transaction_groups)) AND ${COUNTS}`,
    [
      JSON.stringify(accounts),
      addDays(dates[0]!, -DUPLICATE_ROUTINE_WINDOW_DAYS - DUPLICATE_DAYS),
      addDays(dates.at(-1)!, DUPLICATE_ROUTINE_WINDOW_DAYS + DUPLICATE_DAYS),
      JSON.stringify([...groups]),
    ],
  );
  return rows.map(toRow).filter((r) => groups.has(chargeGroup(r)));
}

const habitKey = (c: Pick<Charge, 'accountId' | 'description'>) => `${c.accountId}|${c.description}`;

/**
 * Lo que quita un aviso, en una lectura: `habits`, lo que se anota cada pocos días en esas cuentas con el monto que sea;
 * `reviewed`, las claves que la persona ya miró.
 */
async function excusesOf(tx: SqlExecutor, charges: ReadonlyArray<Pick<Charge, 'accountId' | 'description'>>, keys: readonly string[]): Promise<{ habits: Set<string>; reviewed: Set<string> }> {
  const habits = new Set<string>();
  const reviewed = new Set<string>();
  if (charges.length === 0 && keys.length === 0) return { habits, reviewed };
  const rows = await tx.all<{ account_id: Id | null; text: string; n: number; first: IsoDate; last: IsoDate }>(
    `SELECT account_id, description AS text, COUNT(*) AS n, MIN(date) AS first, MAX(date) AS last FROM transactions t
     WHERE ${receiptHeadSql('t')} AND account_id IN (SELECT value FROM json_each(?)) AND status = 'active' AND description IN (SELECT value FROM json_each(?))
     GROUP BY account_id, description
     UNION ALL SELECT NULL, signal_key, 0, '', '' FROM signal_reviews WHERE signal_key IN (SELECT value FROM json_each(?))`,
    [JSON.stringify([...new Set(charges.map((c) => c.accountId))]), JSON.stringify([...new Set(charges.map((c) => c.description))]), JSON.stringify(keys)],
  );
  for (const r of rows) {
    if (r.account_id === null) reviewed.add(r.text);
    else if (isRoutine(Number(r.n), diffDays(r.first, r.last))) habits.add(habitKey({ accountId: r.account_id, description: r.text }));
  }
  return { habits, reviewed };
}

// ── Lo que ya está anotado ───────────────────────────────────────────────────────────

/** Una pareja, o todas las que salen de cargar dos veces la misma tabla o archivo: eso es un descuido, no cien. */
export interface FoundDuplicate extends DuplicatePair<DuplicateRow> {
  /** La de la señal: revisarla quita el aviso en todas partes. */
  key: string;
  /** Movimientos repetidos que representa, y lo que suman. */
  count: number;
  totalMinor: Minor;
}

/**
 * Posibles duplicados del espacio, del más viejo al más nuevo. `since`: solo los que toquen esa fecha o una posterior.
 * `pending`: sin los ya revisados.
 */
export async function findDuplicates(tx: SqlExecutor, workspaceId: Id, opts: { since?: IsoDate; pending?: boolean } = {}): Promise<FoundDuplicate[]> {
  const params: Record<string, SqlValue> = { ws: workspaceId };
  if (opts.since !== undefined) params['from'] = addDays(opts.since, -DUPLICATE_DAYS);
  // Solo las filas con otra igual en cuenta, sentido y monto a pocos días: el resto no llega a salir de la base.
  const rows = (
    await tx.all<Row>(
      `WITH one AS MATERIALIZED (${opts.since === undefined ? WHOLE_BOOK : RECENT}),
       near AS (SELECT rid, date, LAG(date) OVER w AS prev, LEAD(date) OVER w AS next FROM one WHERE whole > 0
                WINDOW w AS (PARTITION BY account_id, direction, whole ORDER BY date))
       SELECT ${COLUMNS} FROM near CROSS JOIN transactions t ON t.rowid = near.rid
       WHERE julianday(near.date) - julianday(near.prev) <= ${DUPLICATE_DAYS} OR julianday(near.next) - julianday(near.date) <= ${DUPLICATE_DAYS}`,
      params,
    )
  ).map(toRow);
  let pairs = duplicatePairs(rows);
  if (opts.since !== undefined && pairs.length > 0) {
    const since = opts.since;
    pairs = duplicatePairs(rows, await historyOf(tx, pairs.map((p) => p.later))).filter((p) => p.later.date >= since || p.earlier.date >= since);
  }
  const { habits, reviewed } = await excusesOf(
    tx,
    pairs.filter((p) => p.days > 0).flatMap((p) => [p.later, p.earlier]),
    opts.pending === true ? pairs.map((p) => duplicateKey(p.later, p.earlier)) : [],
  );
  const kept = pairs
    .filter((p) => p.days === 0 || !(habits.has(habitKey(p.later)) || habits.has(habitKey(p.earlier))))
    .sort((a, b) => (a.later.date < b.later.date ? -1 : a.later.date > b.later.date ? 1 : a.later.id < b.later.id ? -1 : 1));
  const batches = new Map<string, FoundDuplicate>();
  /** Una fila que cae entre dos iguales del otro lote sale en dos parejas y es una sola repetida. */
  const told = new Set<string>();
  const out: FoundDuplicate[] = [];
  for (const p of kept) {
    const group = p.later.batchId === null || p.earlier.batchId === null ? null : `${p.earlier.batchId}:${p.later.batchId}`;
    const seen = group === null ? undefined : batches.get(group);
    const again = told.has(`${group}:${p.later.id}`);
    told.add(`${group}:${p.later.id}`);
    if (seen !== undefined) {
      if (again) continue;
      seen.count += 1;
      seen.totalMinor += p.later.amountMinor;
      continue;
    }
    const found: FoundDuplicate = { ...p, key: duplicateKey(p.later, p.earlier), count: 1, totalMinor: p.later.amountMinor };
    if (group !== null) batches.set(group, found);
    out.push(found);
  }
  return out.filter((d) => !reviewed.has(d.key));
}

// ── Lo que se está escribiendo ───────────────────────────────────────────────────────

/** Un movimiento por anotar. `editing`: el que se está corrigiendo (los dos lados, si es una transferencia). */
export type ChargeDraft = Omit<Charge, 'batchId'> & { editing?: readonly Id[] };
export type ExistingCharge = Pick<ChargeRow, 'id' | 'seq' | 'accountId' | 'direction' | 'amountMinor' | 'date' | 'description'>;

/** Subconsulta JSON con los candidatos a duplicado en cuentas y ventana de fechas, para combinar con otras lecturas. */
export const nearChargesJsonSql = (accountsParam = ':dupAccounts', fromParam = ':dupFrom', toParam = ':dupTo'): string =>
  `(SELECT json_group_array(json_object(
      'id', t.id, 'seq', t.seq, 'accountId', t.account_id, 'direction', t.direction,
      'amountMinor', ${AMOUNT}, 'date', t.date, 'description', t.description
    )) FROM transactions t
    WHERE t.account_id IN (SELECT value FROM json_each(${accountsParam}))
      AND t.date BETWEEN ${fromParam} AND ${toParam} AND ${COUNTS})`;

export { DUPLICATE_DAYS };

/**
 * Con qué movimiento ya anotado choca cada borrador, o null. `candidates`: los activos de esas cuentas y fechas, si
 * quien llama ya los leyó. Solo cuando algo se parece se mira lo demás (referencias, costumbre, revisiones).
 */
export async function matchExisting(
  tx: SqlExecutor,
  drafts: ReadonlyArray<ChargeDraft | null>,
  opts: { excludeIds?: ReadonlySet<Id>; candidates?: readonly ExistingCharge[] } = {},
): Promise<Array<ExistingCharge | null>> {
  const none = drafts.map(() => null);
  const wanted = drafts.filter((d): d is ChargeDraft => d !== null && d.amountMinor > 0);
  if (wanted.length === 0) return none;
  const dates = wanted.map((d) => d.date).sort();
  const near: readonly ExistingCharge[] =
    opts.candidates ??
    (
      await tx.all<Row>(
        `SELECT t.id, t.seq, t.account_id, t.direction, ${AMOUNT} AS amount_minor, t.date, t.description FROM transactions t
         WHERE t.account_id IN (SELECT value FROM json_each(?)) AND t.date BETWEEN ? AND ? AND ${COUNTS}`,
        [JSON.stringify([...new Set(wanted.map((d) => d.accountId))]), addDays(dates[0]!, -DUPLICATE_DAYS), addDays(dates.at(-1)!, DUPLICATE_DAYS)],
      )
    ).map((r) => ({ id: r.id, seq: Number(r.seq), accountId: r.account_id, direction: r.direction as Direction, amountMinor: Number(r.amount_minor), date: r.date, description: r.description }));

  const byGroup = new Map<string, ExistingCharge[]>();
  for (const c of near) {
    if (opts.excludeIds?.has(c.id)) continue;
    const key = chargeGroup(c);
    const list = byGroup.get(key);
    if (list) list.push(c);
    else byGroup.set(key, [c]);
  }
  const asCharge = (d: ChargeDraft | ExistingCharge): Charge => ({ batchId: null, references: {}, ...d });
  const suspects = wanted.filter((d) => (byGroup.get(chargeGroup(d)) ?? []).some((c) => duplicateDays({ ...asCharge(d), references: {} }, asCharge(c)) !== null));
  if (suspects.length === 0) return none;

  const history = new Map<string, DuplicateRow[]>();
  for (const row of await historyOf(tx, suspects)) {
    if (opts.excludeIds?.has(row.id)) continue;
    const key = chargeGroup(row);
    const list = history.get(key);
    if (list) list.push(row);
    else history.set(key, [row]);
  }
  const repeats = new Map([...history].map(([key, rows]) => [key, repeatsOf(rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq)))]));
  const found = new Map<ChargeDraft, Array<{ row: DuplicateRow; days: number }>>();
  for (const d of suspects) {
    const key = chargeGroup(d);
    if (isEveryday(repeats.get(key) ?? [], d, 1)) continue; // con esta ya sería una más de tantas
    const hits = (history.get(key) ?? []).flatMap((row) => {
      const days = duplicateDays(asCharge(d), row);
      return days === null ? [] : [{ row, days }];
    });
    // La más cercana en fecha y, a igual distancia, la última anotada.
    if (hits.length > 0) found.set(d, hits.sort((a, b) => a.days - b.days || b.row.seq - a.row.seq));
  }
  const spread = [...found].filter(([, hits]) => hits[0]!.days > 0);
  // Lo que la persona ya revisó no vuelve a avisar al corregir otra cosa de ese movimiento.
  const pairKeys = (d: ChargeDraft, row: DuplicateRow): string[] =>
    (d.editing ?? []).flatMap((id) => {
      const self = { id, amountMinor: d.amountMinor, date: d.date };
      return [duplicateKey(self, row), duplicateKey(row, self)];
    });
  const { habits, reviewed } = await excusesOf(tx, spread.flatMap(([d, hits]) => [d, hits[0]!.row]), [...found].flatMap(([d, hits]) => hits.flatMap((h) => pairKeys(d, h.row))));
  return drafts.map((d) => {
    const hits = d === null ? undefined : found.get(d);
    if (d === null || hits === undefined) return null;
    const hit = hits.find((h) => !pairKeys(d, h.row).some((k) => reviewed.has(k)));
    if (hit === undefined) return null;
    return hit.days > 0 && (habits.has(habitKey(d)) || habits.has(habitKey(hit.row))) ? null : hit.row;
  });
}
