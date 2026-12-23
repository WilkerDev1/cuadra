// Señales: consultas de cada regla y revisión. Se calculan al pedirlas; solo se guarda qué revisó la persona.
// Umbrales y porqués, en core/signals.ts.
import { diffDays, toIsoDate } from '../dates';
import { DomainError } from '../errors';
import type { SqlExecutor } from '../ports';
import {
  BACKDATED_DAYS,
  BACKDATED_HIGH_DAYS,
  COUNT_GRACE_DAYS,
  COUNT_TOLERANCE_SHARE,
  DUPLICATE_DAYS,
  duplicatePairs,
  isRoutine,
  LATE_VOID_DAYS,
  LOWERED_AFTER_HOURS,
  LOWERED_MIN_SHARE,
  onePerBatch,
  parseSignalKey,
  SETUP_DAYS,
  signalKey,
  UNUSUAL_HIGH_TIMES,
  unusualAmounts,
} from '../signals';
import { insertSql, recordValues, type SignalReviewRecord } from '../sql/rows';
import { normalizeSearch } from '../text';
import type { Id, IsoDate, Mutation, Signal } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { receiptHeadIdSql, receiptHeadSql, receiptMinorSql } from './receipts';
import { assertMaxLength, MAX_NOTES_LENGTH } from './validation';
import { requireWorkspace } from './workspaces';

export interface SignalsService {
  /**
   * Las importantes primero y, dentro, las más recientes. Con fechas, las del movimiento o las del día en que pasó
   * lo que se señala (facts.on). Las revisadas solo salen con includeReviewed.
   */
  list(workspaceId: Id, opts?: { from?: IsoDate; to?: IsoDate; includeReviewed?: boolean }): Promise<Signal[]>;
  /** Marca una señal como revisada; otra vez, cambia la nota. `not_found` si ya no salta con esos valores. */
  review(key: string, note?: string): Promise<Mutation<Signal>>;
  /** Vuelve a dejarla sin revisar. La revisión sigue en el historial. */
  unreview(key: string): Promise<Mutation<void>>;
}

/** Columnas de todo movimiento señalado. */
type Subject = {
  id: string; account_id: string; seq: number; kind: string; direction: string; amount_minor: number; date: string;
  description: string; recorded_at: string; batch_id: string | null;
};
const columns = (amount: string) => `t.id, t.account_id, t.seq, t.kind, t.direction, ${amount} AS amount_minor, t.date, t.description, t.recorded_at, t.batch_id`;
const ROW = columns('t.amount_minor');
/** De una compra dividida se señala la compra: su primer movimiento con el total del recibo. */
const SUBJECT = columns(receiptMinorSql('t'));
/** Una transferencia son dos filas y una sola cosa que mirar: el lado de salida. Una compra dividida, también una. */
const ONE_THING = `(t.kind <> 'transfer' OR t.direction = 'out') AND ${receiptHeadSql('t')}`;
/** Cuánto cambió el monto de un recibo en una acción. Repartirlo de otra manera da cero. */
const DELTA = `SUM(CASE c.path WHEN 'amount_minor' THEN CAST(c.new_value AS INTEGER) - CAST(c.old_value AS INTEGER)
  WHEN '*' THEN CAST(c.new_value ->> '$.amountMinor' AS INTEGER) ELSE 0 END)`;
const AMOUNT_LINES = "(c.path = 'amount_minor' OR (c.path = '*' AND l.entity_type = 'split'))";
/** Lo que trae una importación o los datos de ejemplo tiene por fuerza fechas de antes. */
const BY_HAND = "NOT EXISTS (SELECT 1 FROM batches b WHERE b.id = t.batch_id AND b.source IN ('import', 'demo'))";

const DAY_MS = 86_400_000;
const localDay = (at: string): IsoDate => toIsoDate(new Date(at));


type Found = { signal: Signal; group: string | null };

function about(t: Subject, rule: Signal['rule'], weight: Signal['weight'], values: Array<string | number>, facts: Signal['facts']): Signal {
  return {
    key: signalKey(rule, t.id, ...values),
    rule,
    weight,
    date: t.date,
    transactionId: t.id,
    cashCountId: null,
    accountId: t.account_id,
    facts: { seq: Number(t.seq), description: t.description, kind: t.kind, direction: t.direction, amountMinor: Number(t.amount_minor), ...facts },
    reviewed: null,
  };
}

async function backdated(tx: SqlExecutor, ws: Id): Promise<Signal[]> {
  // julianday acota en UTC con un día de margen; el día local exacto se mira después.
  const rows = await tx.all<Subject & { account_created: string }>(
    `SELECT ${SUBJECT}, a.created_at AS account_created FROM transactions t JOIN accounts a ON a.id = t.account_id
     WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind <> 'opening' AND ${ONE_THING}
       AND julianday(t.recorded_at) - julianday(t.date) >= ${BACKDATED_DAYS - 1}
       AND julianday(t.recorded_at) - julianday(a.created_at) >= ${SETUP_DAYS} AND ${BY_HAND}
     ORDER BY t.date, t.id`,
    [ws],
  );
  return onePerBatch(
    rows.flatMap((t): Found[] => {
      const on = localDay(t.recorded_at);
      const days = diffDays(t.date, on);
      if (days < BACKDATED_DAYS) return [];
      return [{ group: t.batch_id, signal: about(t, 'backdated', days >= BACKDATED_HIGH_DAYS ? 'high' : 'normal', [t.date], { on, days }) }];
    }),
  );
}

async function lowered(tx: SqlExecutor, ws: Id): Promise<Signal[]> {
  // El primer valor que tuvo y la última vez que cambió: rebajar en varios pasos es lo mismo que de una.
  const rows = await tx.all<Subject & { original: number; at: string }>(
    `SELECT s.*, s.amount_minor - s.change AS original FROM (
       SELECT ${SUBJECT}, e.change, e.at FROM (
         SELECT id, SUM(delta) AS change, MAX(at) AS at FROM (
           SELECT ${receiptHeadIdSql('c.entity_id')} AS id, l.at, ${DELTA} AS delta
           FROM audit_log l JOIN audit_log_changes c ON c.action_id = l.id
           WHERE l.workspace_id = :ws AND l.action = 'edit' AND ${AMOUNT_LINES} GROUP BY l.id, 1
         ) WHERE delta <> 0 GROUP BY id
       ) e JOIN transactions t ON t.id = e.id WHERE t.status = 'active' AND t.kind <> 'opening' AND ${ONE_THING}
     ) s WHERE s.change < 0 AND s.amount_minor <= (s.amount_minor - s.change) * (1 - ${LOWERED_MIN_SHARE}) ORDER BY s.date, s.id`,
    { ws },
  );
  return rows
    .filter((t) => Date.parse(t.at) - Date.parse(t.recorded_at) >= LOWERED_AFTER_HOURS * 3_600_000)
    .map((t) => {
      const on = localDay(t.at);
      // Cobrar 1 000 y dejar anotados 600 es la forma más simple de que falte dinero sin que falte en el libro.
      return about(t, 'lowered', t.direction === 'in' ? 'high' : 'normal', [t.original, t.amount_minor], {
        originalMinor: Number(t.original), on, days: diffDays(localDay(t.recorded_at), on),
      });
    });
}

async function lateVoid(tx: SqlExecutor, ws: Id): Promise<Signal[]> {
  const rows = await tx.all<Subject & { voided_at: string; void_reason: string | null; voided_with_batch: number }>(
    `SELECT ${SUBJECT}, t.voided_at, t.void_reason, t.voided_with_batch FROM transactions t
     WHERE t.workspace_id = ? AND t.status = 'voided' AND t.kind <> 'opening' AND ${ONE_THING}
       AND julianday(t.voided_at) - julianday(t.recorded_at) >= ${LATE_VOID_DAYS} ORDER BY t.date, t.id`,
    [ws],
  );
  return onePerBatch(
    rows.map((t): Found => {
      const on = localDay(t.voided_at);
      return {
        group: t.voided_with_batch === 1 ? `${t.batch_id}` : null,
        signal: about(t, 'late_void', t.direction === 'in' && t.kind !== 'transfer' ? 'high' : 'normal', [Date.parse(t.voided_at)], {
          on, days: Math.floor((Date.parse(t.voided_at) - Date.parse(t.recorded_at)) / DAY_MS), reason: t.void_reason ?? '',
        }),
      };
    }),
  );
}

async function changedAfterCount(tx: SqlExecutor, ws: Id): Promise<Signal[]> {
  if ((await tx.get('SELECT 1 AS x FROM cash_counts WHERE workspace_id = ? LIMIT 1', [ws])) === undefined) return [];
  // Cambios de algo que ya entraba en el saldo contado, con el arqueo inmediatamente anterior al cambio.
  const changes = await tx.all<Subject & { status: string; at: string; action: string; count_id: string; count_date: string; old_date: string | null }>(
    `SELECT ${SUBJECT}, t.status, x.at, x.action, k.id AS count_id, k.date AS count_date, x.old_date FROM (
       SELECT ${receiptHeadIdSql('c.entity_id')} AS id, l.at, l.id AS action_id, l.action, MAX(CASE WHEN c.path = 'date' THEN c.old_value ->> '$' END) AS old_date
       FROM audit_log l JOIN audit_log_changes c ON c.action_id = l.id
       WHERE l.workspace_id = :ws AND l.action IN ('edit', 'void', 'restore', 'batch_void', 'batch_restore')
         AND (c.path IN ('date', 'kind', 'direction', 'status') OR ${AMOUNT_LINES})
       GROUP BY l.id, 1 HAVING l.entity_type IS NOT 'split' OR ${DELTA} <> 0
     ) x JOIN transactions t ON t.id = x.id
       JOIN cash_counts k ON k.id = (SELECT y.id FROM cash_counts y WHERE y.account_id = t.account_id AND y.created_at < x.at ORDER BY y.created_at DESC, y.id DESC LIMIT 1)
     WHERE t.recorded_at < k.created_at AND min(t.date, COALESCE(x.old_date, t.date)) <= k.date
     ORDER BY x.at DESC, x.action_id DESC, t.id`,
    { ws },
  );
  const latest = new Map<Id, (typeof changes)[number]>();
  for (const c of changes) if (!latest.has(c.id)) latest.set(c.id, c);
  const edited = onePerBatch(
    [...latest.values()].map((t): Found => {
      const on = localDay(t.at);
      return {
        group: t.action.startsWith('batch_') ? `${t.batch_id}:${t.at}` : null,
        signal: about(t, 'changed_after_count', 'high', [t.count_id, t.status, t.kind, t.amount_minor, t.date], {
          change: t.action.endsWith('void') ? 'void' : t.action.endsWith('restore') ? 'restore' : 'edit', on, countDate: t.count_date,
        }),
      };
    }),
  );
  const added = await tx.all<Subject & { status: string; count_id: string; count_date: string }>(
    `SELECT ${SUBJECT}, t.status, k.id AS count_id, k.date AS count_date FROM transactions t
     JOIN cash_counts k ON k.id = (SELECT y.id FROM cash_counts y WHERE y.account_id = t.account_id AND y.created_at < t.recorded_at ORDER BY y.created_at DESC, y.id DESC LIMIT 1)
     WHERE t.workspace_id = :ws AND t.status = 'active' AND t.kind <> 'opening' AND ${receiptHeadSql('t')} AND ${BY_HAND}
       AND julianday(k.date) - julianday(t.date) > ${COUNT_GRACE_DAYS} ORDER BY t.date, t.id`,
    { ws },
  );
  const late = onePerBatch(
    added.filter((t) => !latest.has(t.id)).map((t): Found => ({
      group: t.batch_id,
      signal: about(t, 'changed_after_count', 'normal', [t.count_id, t.status, t.kind, t.amount_minor, t.date], {
        change: 'add', on: localDay(t.recorded_at), countDate: t.count_date,
      }),
    })),
  );
  return [...edited, ...late];
}

async function unusual(tx: SqlExecutor, ws: Id): Promise<Signal[]> {
  const groups = await tx.all<{ option_id: string; label: string; direction: string; amounts: string }>(
    `SELECT c.id AS option_id, c.label, t.direction, json_group_array(t.amount_minor) AS amounts
     FROM fields f JOIN field_options o ON o.field_id = f.id JOIN field_options c ON c.id = COALESCE(o.merged_into_id, o.id)
       JOIN transaction_field_values v ON v.value_option_id = o.id JOIN transactions t ON t.id = v.transaction_id
     WHERE f.workspace_id = ? AND f.role = 'category' AND t.status = 'active' AND t.kind IN ('income', 'expense') AND t.amount_minor > 0
     GROUP BY c.id, t.direction ORDER BY c.id, t.direction`,
    [ws],
  );
  const out: Signal[] = [];
  for (const g of groups) {
    const range = unusualAmounts(JSON.parse(g.amounts) as number[]);
    if (range === null || range.unusual.size === 0) continue;
    const rows = await tx.all<Subject>(
      `SELECT ${ROW} FROM transaction_field_values v JOIN transactions t ON t.id = v.transaction_id
       WHERE v.value_option_id IN (SELECT id FROM field_options WHERE COALESCE(merged_into_id, id) = ?) AND t.direction = ? AND t.status = 'active' AND t.kind IN ('income', 'expense')
         AND t.amount_minor IN (SELECT value FROM json_each(?)) ORDER BY t.date, t.id`,
      [g.option_id, g.direction, JSON.stringify([...range.unusual])],
    );
    for (const t of rows) {
      const times = t.amount_minor / range.median;
      out.push(
        about(t, 'unusual_amount', times >= UNUSUAL_HIGH_TIMES ? 'high' : 'normal', [t.amount_minor, g.option_id], {
          category: g.label, usualMinor: Math.round(range.median), times: Math.round(times * 10) / 10, samples: range.samples, on: localDay(t.recorded_at),
        }),
      );
    }
  }
  return out;
}

async function duplicates(tx: SqlExecutor, ws: Id): Promise<Signal[]> {
  const rows = await tx.all<Subject & { reference: string | null }>(
    `SELECT ${ROW},
       (SELECT group_concat(COALESCE(v.value_text, v.value_number), ' ') FROM transaction_field_values v JOIN fields f ON f.id = v.field_id
        WHERE v.transaction_id = t.id AND f.role = 'reference') AS reference
     FROM (SELECT t.*, LAG(t.date) OVER w AS prev, LEAD(t.date) OVER w AS next FROM (
             SELECT ${SUBJECT} FROM transactions t WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind <> 'opening' AND ${ONE_THING}
           ) t WHERE t.amount_minor > 0
           WINDOW w AS (PARTITION BY t.account_id, t.direction, t.amount_minor ORDER BY t.date)) t
     WHERE julianday(t.date) - julianday(t.prev) <= ${DUPLICATE_DAYS} OR julianday(t.next) - julianday(t.date) <= ${DUPLICATE_DAYS}`,
    [ws],
  );
  const pairs = duplicatePairs(
    rows.map((t) => ({
      ...t,
      recordedAt: t.recorded_at,
      batchId: t.batch_id,
      group: JSON.stringify([t.account_id, t.kind, t.direction, t.amount_minor, normalizeSearch(t.description)]),
      reference: t.reference === null ? null : normalizeSearch(t.reference),
    })),
    diffDays,
  );
  const spread = pairs.filter((p) => p.days > 0);
  const habits = new Map(
    (spread.length === 0 ? [] : await tx.all<{ account_id: string; description: string; n: number; first: string; last: string }>(
      `SELECT account_id, description, COUNT(*) AS n, MIN(date) AS first, MAX(date) AS last FROM transactions t
       WHERE workspace_id = ? AND status = 'active' AND ${receiptHeadSql('t')} AND description IN (SELECT value FROM json_each(?)) GROUP BY account_id, description`,
      [ws, JSON.stringify([...new Set(spread.map((p) => p.later.description))])],
    )).map((h) => [`${h.account_id}:${h.description}`, isRoutine(h.n, diffDays(h.first, h.last))]),
  );
  const kept = pairs.filter(({ later, days }) => days === 0 || habits.get(`${later.account_id}:${later.description}`) !== true);
  kept.sort((a, b) => (a.later.date < b.later.date ? -1 : a.later.date > b.later.date ? 1 : a.later.id < b.later.id ? -1 : 1));
  return onePerBatch(
    kept.map(({ earlier, later, days }): Found => ({
      // Volver a cargar una tabla o un archivo entero es un descuido, no cien.
      group: later.batch_id === null || earlier.batch_id === null ? null : `${earlier.batch_id}:${later.batch_id}`,
      signal: about(later, 'duplicate', 'normal', [earlier.id, later.amount_minor, later.date, earlier.date], {
        otherId: earlier.id, otherSeq: Number(earlier.seq), otherDate: earlier.date, days, on: localDay(later.recorded_at),
      }),
    })),
  );
}

async function countDifferences(tx: SqlExecutor, ws: Id): Promise<Signal[]> {
  const rows = await tx.all<{ id: string; account_id: string; account: string; date: string; expected: number; counted: number; adjustment: string | null }>(
    `SELECT c.id, c.account_id, a.name AS account, c.date, c.expected_minor AS expected, c.counted_minor AS counted, c.adjustment_transaction_id AS adjustment
     FROM cash_counts c JOIN accounts a ON a.id = c.account_id
     WHERE c.workspace_id = ? AND c.counted_minor <> c.expected_minor
       AND abs(c.counted_minor - c.expected_minor) >= abs(c.expected_minor) * ${COUNT_TOLERANCE_SHARE} ORDER BY c.created_at, c.id`,
    [ws],
  );
  return rows.map((c) => {
    const differenceMinor = c.counted - c.expected;
    return {
      key: signalKey('count_difference', c.id, differenceMinor),
      rule: 'count_difference' as const,
      weight: differenceMinor < 0 ? ('high' as const) : ('normal' as const),
      date: c.date,
      transactionId: null,
      cashCountId: c.id,
      accountId: c.account_id,
      facts: { account: c.account, expectedMinor: c.expected, countedMinor: c.counted, differenceMinor, adjusted: c.adjustment === null ? 0 : 1, on: c.date },
      reviewed: null,
    };
  });
}

const RULES = [backdated, lowered, lateVoid, changedAfterCount, unusual, duplicates, countDifferences];

export function createSignalsService(deps: CoreDeps): SignalsService {
  async function all(tx: SqlExecutor, workspaceId: Id): Promise<Signal[]> {
    const signals: Signal[] = [];
    for (const rule of RULES) signals.push(...(await rule(tx, workspaceId)));
    const reviews = new Map(
      (await tx.all<Pick<SignalReviewRecord, 'signal_key' | 'note' | 'reviewed_at'>>(
        'SELECT signal_key, note, reviewed_at FROM signal_reviews WHERE workspace_id = ?', [workspaceId],
      )).map((r) => [r.signal_key, { at: r.reviewed_at, note: r.note }]),
    );
    for (const s of signals) s.reviewed = reviews.get(s.key) ?? null;
    const rank = (s: Signal) => (s.weight === 'high' ? 0 : 1);
    return signals.sort((a, b) => rank(a) - rank(b) || (a.date < b.date ? 1 : a.date > b.date ? -1 : a.key < b.key ? -1 : 1));
  }

  /** Espacio de una clave, por su movimiento o su arqueo. */
  async function workspaceOfKey(key: string): Promise<Id> {
    const parsed = parseSignalKey(key);
    const table = parsed?.rule === 'count_difference' ? 'cash_counts' : 'transactions';
    const row = parsed === null ? undefined : await deps.driver.get<{ ws: string }>(`SELECT workspace_id AS ws FROM ${table} WHERE id = ?`, [parsed.subject]);
    if (row === undefined) throw new DomainError('not_found', { entity: 'signal', id: key });
    return row.ws;
  }

  return {
    list: (workspaceId, opts = {}) =>
      readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const { from = '', to = '9999-99-99' } = opts;
        const inside = (d: string | number | undefined) => typeof d === 'string' && d >= from && d <= to;
        return (await all(tx, workspaceId)).filter(
          (s) => (opts.includeReviewed === true || s.reviewed === null) && (inside(s.date) || inside(s.facts['on'])),
        );
      }),

    async review(key, note = '') {
      const text = note.trim();
      assertMaxLength(text, MAX_NOTES_LENGTH, 'notes');
      const workspaceId = await workspaceOfKey(key);
      return mutate(deps, workspaceId, 'signals.review', async (ctx) => {
        const signal = (await all(ctx.tx, workspaceId)).find((s) => s.key === key);
        if (signal === undefined) throw new DomainError('not_found', { entity: 'signal', id: key });
        if (signal.reviewed?.note === text) return signal;
        const at = ctx.clock.now().toISOString();
        await ctx.tx.run('DELETE FROM signal_reviews WHERE workspace_id = ? AND signal_key = ?', [workspaceId, key]);
        await ctx.tx.run(
          insertSql('signal_reviews'),
          recordValues('signal_reviews', { id: ctx.ids.next(), workspace_id: workspaceId, signal_key: key, note: text, reviewed_at: at }),
        );
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'review',
          entityType: 'signal',
          entityId: signal.transactionId ?? signal.cashCountId,
          accountId: signal.accountId,
          batchId: null,
          message: text === '' ? 'audit.signal.review' : 'audit.signal.review_note',
          params: { key, rule: signal.rule, facts: signal.facts, note: text },
          changes: [],
        });
        ctx.touch('signal_reviews');
        return { ...signal, reviewed: { at, note: text } };
      });
    },

    async unreview(key) {
      const workspaceId = await workspaceOfKey(key);
      return mutate(deps, workspaceId, 'signals.unreview', async (ctx) => {
        const row = await ctx.tx.get<{ note: string }>('SELECT note FROM signal_reviews WHERE workspace_id = ? AND signal_key = ?', [workspaceId, key]);
        if (row === undefined) return;
        const { rule, subject } = parseSignalKey(key)!;
        await ctx.tx.run('DELETE FROM signal_reviews WHERE workspace_id = ? AND signal_key = ?', [workspaceId, key]);
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'review',
          entityType: 'signal',
          entityId: subject,
          accountId: null,
          batchId: null,
          message: 'audit.signal.unreview',
          params: { key, rule, note: row.note },
          changes: [],
        });
        ctx.touch('signal_reviews');
      });
    },
  };
}
