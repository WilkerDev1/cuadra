// Lo que pide atención (docs/ARCHITECTURE.md 3.10): el ÚNICO registro. Inicio, las insignias de la navegación y los
// avisos leen `list`; la hoja de cierre, `closing`. Nadie más decide qué está atrasado, descuadrado o por revisar.
//
// Cada línea dice qué pasa con datos (`facts`), no con texto, y a dónde se va a arreglar (`ref`, `destination`). Solo
// `now` cuenta en la insignia: un número que nunca baja a cero se deja de mirar. Las señales salen únicamente al
// cerrar: revisarlas cuesta un segundo en un libro grande y ninguna es urgente.
import { FIRST_DAY } from '../books/facts';
import { addDays, diffDays, monthKey, toIsoDate } from '../dates';
import type { Clock, SqlExecutor } from '../ports';
import { compileFilter } from '../sql/filter';
import type { AccountType, AttentionItem, AttentionKind, DestinationKey, Id, IsoDate, Minor, Signal } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { isOverdrawn, spaceMoney } from './balances';
import { DEBT_LINE_AMOUNT, DEBT_LINE_COUNTS } from './debts';
import { findDuplicates } from './duplicates';
import { debtItems, loadUpcoming, scheduleItems, type AgendaReason, type ScheduleAgendaItem, type UpcomingState } from './schedules';
import type { SignalsService } from './signals';

/** Días hacia atrás en que un posible duplicado todavía se avisa. Los más viejos quedan entre las señales. */
export const DUPLICATE_WINDOW_DAYS = 30;

export interface AttentionService {
  /** Lo de ahora, lo más urgente primero. Un espacio archivado no pide nada. */
  list(workspaceId: Id): Promise<AttentionItem[]>;
  /** Lo que conviene mirar antes de cerrar un periodo. Nada de esto impide cerrar. */
  closing(workspaceId: Id, period: { from: IsoDate | null; to: IsoDate }): Promise<AttentionItem[]>;
}

/** Dónde se atiende cada cosa y cuánto apura. El orden de la tabla es el de la lista. */
const KINDS: Record<AttentionKind, readonly [destination: DestinationKey, urgency: AttentionItem['urgency']]> = {
  schedule_due: ['upcoming', 'now'],
  schedule_held: ['upcoming', 'now'],
  debt_due: ['upcoming', 'now'], // lo que me deben, en Personas
  invoice_overdue: ['people', 'now'],
  account_negative: ['accounts', 'now'],
  integrity_failed: ['control', 'now'],
  goal_over_balance: ['upcoming', 'soon'],
  statement_open: ['accounts', 'soon'],
  batch_unbalanced: ['movements', 'soon'],
  duplicate: ['movements', 'soon'],
  backup_overdue: ['settings', 'soon'],
  account_unreconciled: ['accounts', 'closing'],
  cash_uncounted: ['accounts', 'closing'],
  receipt_missing: ['analysis', 'closing'],
  movement_unclassified: ['movements', 'closing'],
  signal: ['control', 'closing'],
};
const ORDER = Object.keys(KINDS) as AttentionKind[];
const URGENCY = ['now', 'soon', 'closing'] as const;

type Draft = Partial<Pick<AttentionItem, 'count' | 'amountMinor' | 'date' | 'ref' | 'facts' | 'destination'>>;
function item(kind: AttentionKind, id: string, draft: Draft): AttentionItem {
  const [destination, urgency] = KINDS[kind];
  return { key: `${kind}:${id}`, kind, destination, urgency, count: 1, amountMinor: null, date: null, ref: null, facts: {}, ...draft };
}

const compare = (a: AttentionItem, b: AttentionItem): number =>
  URGENCY.indexOf(a.urgency) - URGENCY.indexOf(b.urgency) ||
  ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
  (a.date ?? '').localeCompare(b.date ?? '') ||
  (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

// ── Fijos ────────────────────────────────────────────────────────────────────────────

/** Esperan a la persona sin que nada lo impida. Cualquier otro motivo hay que resolverlo antes. */
const WAITS: ReadonlySet<AgendaReason | null> = new Set([null, 'confirm', 'estimate', 'held']);

/** Una línea por fijo con todas sus fechas sin resolver, de la misma agenda que Por venir. Los fijos en pausa no insisten. */
function scheduleAttention(items: readonly ScheduleAgendaItem[]): AttentionItem[] {
  const out = new Map<string, AttentionItem>();
  for (const it of items) {
    if (it.reason === 'paused') continue;
    const kind = WAITS.has(it.reason) ? 'schedule_due' : 'schedule_held';
    const id = it.scheduleId as Id;
    const seen = out.get(`${kind}:${id}`);
    if (seen !== undefined) {
      // Vienen por fecha: la primera es la más atrasada y la que se abre.
      seen.count += 1;
      seen.amountMinor = (seen.amountMinor as Minor) + it.amountMinor;
      continue;
    }
    const line = item(kind, id, {
      amountMinor: it.amountMinor,
      date: it.date,
      ref: { type: 'schedule', id, dueDate: it.dueDate },
      facts: { description: it.description, kind: it.kind, estimate: it.amountIsEstimate ? 1 : 0, reason: it.reason ?? 'confirm' },
    });
    out.set(line.key, line);
  }
  return [...out.values()];
}

// ── Lo que no tiene su propia lectura, en una sentencia ──────────────────────────────

interface Rest {
  used: boolean;
  backup: Record<string, unknown>;
  integrity: { checkedAt: string; problemCount: number } | null;
  batches: Array<{ id: Id; label: string; difference: Minor }>;
  statements: Array<{ id: Id; accountId: Id; through: IsoDate; since: IsoDate }>;
  invoices: Array<{ id: Id; number: number; due: IsoDate; debtId: Id; pending: Minor }>;
}

/** Conciliaciones a medias. Hasta que se terminen no dicen nada de la cuenta. */
const OPEN_STATEMENTS = `(SELECT json_group_array(json_object('id', s.id, 'accountId', s.account_id, 'through', s.through_date, 'since', substr(s.created_at, 1, 10)))
  FROM statements s WHERE s.workspace_id = :ws AND s.status = 'open')`;

async function loadRest(tx: SqlExecutor, workspaceId: Id, today: IsoDate): Promise<Rest> {
  const row = await tx.get<Record<'used' | 'integrity' | 'backup' | 'batches' | 'statements' | 'invoices', string | null>>(
    `SELECT
       EXISTS (SELECT 1 FROM transactions t WHERE t.workspace_id = :ws) AS used,
       (SELECT value FROM settings WHERE scope_id = :ws AND key = 'integrity.last') AS integrity,
       (SELECT json_group_object(s.key, json(s.value)) FROM settings s WHERE s.scope_id = '' AND s.key IN ('backup.lastVerifiedAt', 'backup.reminderDays')) AS backup,
       (SELECT json_group_array(json_object('id', y.id, 'label', y.label, 'difference', y.s - y.control)) FROM (
          SELECT b.id, b.label, b.control_total_minor AS control, SUM(t.amount_minor) AS s FROM batches b JOIN transactions t ON t.batch_id = b.id AND t.status = 'active'
          WHERE b.workspace_id = :ws AND b.control_total_minor IS NOT NULL GROUP BY b.id HAVING s <> b.control_total_minor) y) AS batches,
       ${OPEN_STATEMENTS} AS statements,
       (SELECT json_group_array(json_object('id', i.id, 'number', i.number, 'due', i.due_date, 'debtId', c.debt_id, 'pending', i.total_minor - COALESCE((
            SELECT SUM(min(p.amount_minor, ${DEBT_LINE_AMOUNT})) FROM invoice_payments p JOIN debt_entries e ON e.id = p.debt_entry_id LEFT JOIN transactions t ON t.id = e.transaction_id
            WHERE p.invoice_id = i.id AND ${DEBT_LINE_COUNTS}), 0)))
          FROM invoices i JOIN debt_entries c ON c.id = i.debt_entry_id JOIN debts d ON d.id = c.debt_id
          WHERE i.workspace_id = :ws AND i.kind = 'invoice' AND i.status = 'issued' AND i.due_date < :today AND c.voided_at IS NULL) AS invoices`,
    { ws: workspaceId, today },
  );
  const parse = <T>(v: string | null | undefined, fallback: T): T => (typeof v === 'string' ? (JSON.parse(v) as T) : fallback);
  return {
    used: Number(row?.used) === 1,
    backup: parse(row?.backup, {}),
    integrity: parse(row?.integrity, null),
    batches: parse(row?.batches, []),
    statements: parse(row?.statements, []),
    invoices: parse(row?.invoices, []),
  };
}

/** Cuándo se comprobó el último respaldo y si ya toca otro. En un libro vacío no hay nada que respaldar. */
export function backupState(settings: Record<string, unknown>, isEmpty: boolean, clock: Clock) {
  const raw = settings['backup.lastVerifiedAt'];
  const lastVerifiedAt = typeof raw === 'string' && !Number.isNaN(Date.parse(raw)) ? raw : null;
  const days = settings['backup.reminderDays'];
  const reminderDays = typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : 30;
  const daysSince = lastVerifiedAt === null ? null : Math.max(0, diffDays(toIsoDate(new Date(lastVerifiedAt)), clock.today()));
  const overdue = !isEmpty && (daysSince === null || daysSince > reminderDays);
  return { lastVerifiedAt, reminderDays, daysSince, overdue };
}

// ── Deudas y facturas ────────────────────────────────────────────────────────────────

/**
 * Una factura deja su cargo en la deuda de esa persona: lo que la factura ya dice no se repite en la deuda. Nunca se pide
 * más de lo que la deuda tiene pendiente.
 */
function owedAttention(st: UpcomingState, scheduled: readonly ScheduleAgendaItem[], invoices: Rest['invoices']): AttentionItem[] {
  const out: AttentionItem[] = [];
  const billed = new Map<Id, Minor>();
  for (const i of [...invoices].sort((a, b) => (a.due < b.due ? -1 : 1))) {
    const debt = st.debts.get(i.debtId);
    if (debt === undefined || debt.settledAt !== null) continue;
    const before = billed.get(i.debtId) ?? 0;
    const amountMinor = Math.min(i.pending, debt.balanceMinor - before);
    if (amountMinor <= 0) continue;
    billed.set(i.debtId, before + amountMinor);
    out.push(item('invoice_overdue', i.id, { amountMinor, date: i.due, ref: { type: 'invoice', id: i.id }, facts: { name: debt.name, number: i.number } }));
  }
  for (const it of debtItems(st, scheduled, st.today)) {
    const id = it.debtId as Id;
    const debt = st.debts.get(id)!;
    const amountMinor = it.amountMinor - (billed.get(id) ?? 0);
    if (amountMinor <= 0) continue;
    out.push(
      item('debt_due', id, {
        destination: debt.side === 'owe' ? 'upcoming' : 'people',
        amountMinor,
        date: it.date,
        ref: { type: 'debt', id },
        facts: { name: debt.name, side: debt.side },
      }),
    );
  }
  return out;
}

const signalAttention = (s: Signal): AttentionItem =>
  item('signal', s.key, {
    date: s.date,
    amountMinor: typeof s.facts['amountMinor'] === 'number' ? s.facts['amountMinor'] : null,
    ref: { type: 'signal', id: s.key },
    facts: { ...s.facts, rule: s.rule, weight: s.weight },
  });

// ── Al cerrar ────────────────────────────────────────────────────────────────────────

/** Tiene un comprobante con número y sin anular: suyo, de otra parte de la misma compra o de la deuda que paga. */
const HAS_VOUCHER = `EXISTS (SELECT 1 FROM voucher_links l JOIN vouchers v ON v.id = l.voucher_id
    WHERE v.voided_at IS NULL AND v.number IS NOT NULL
      AND l.transaction_id IN (SELECT t.id UNION ALL SELECT o.transaction_id FROM transaction_groups g JOIN transaction_groups o ON o.group_id = g.group_id WHERE g.transaction_id = t.id))
  OR EXISTS (SELECT 1 FROM voucher_links l JOIN vouchers v ON v.id = l.voucher_id
    WHERE v.voided_at IS NULL AND v.number IS NOT NULL AND l.debt_entry_id IN (SELECT e.id FROM debt_entries e WHERE e.transaction_id = t.id AND e.voided_at IS NULL))`;

type AccountLine = { id: string; name: string; last: string | null };

async function closingRows(tx: SqlExecutor, workspaceId: Id, period: { from: IsoDate | null; to: IsoDate }, clock: Clock) {
  const { to } = period;
  const from = period.from ?? FIRST_DAY;
  const range = { ws: workspaceId, from, to };
  const moved = "EXISTS (SELECT 1 FROM transactions t WHERE t.account_id = a.id AND t.status = 'active' AND t.date BETWEEN :from AND :to)";
  const uncounted = await tx.all<AccountLine>(
    `SELECT a.id, a.name, (SELECT MAX(c.date) FROM cash_counts c WHERE c.account_id = a.id) AS last FROM accounts a
     WHERE a.workspace_id = :ws AND a.type = 'cash' AND a.archived_at IS NULL AND a.held_for IS NULL AND ${moved}
       AND NOT EXISTS (SELECT 1 FROM cash_counts c WHERE c.account_id = a.id AND c.date >= :from)
     ORDER BY a.sort_order, a.id`,
    range,
  );
  // Al cerrar varios meses de una vez cuenta el último: conciliada en enero no vale para cerrar hasta mayo.
  const month = `${monthKey(to)}-01`;
  const unreconciled = await tx.all<AccountLine>(
    `SELECT a.id, a.name, MAX(s.through_date) AS last FROM accounts a JOIN statements s ON s.account_id = a.id AND s.status = 'done'
     WHERE a.workspace_id = :ws AND a.archived_at IS NULL AND ${moved}
       AND NOT EXISTS (SELECT 1 FROM statements o WHERE o.account_id = a.id AND o.status = 'open')
     GROUP BY a.id HAVING last < :since ORDER BY a.sort_order, a.id`,
    { ...range, since: from > month ? from : month },
  );
  const receipts = await tx.get<{ n: number; minor: number | null }>(
    `SELECT COUNT(*) AS n, SUM(t.amount_minor) AS minor FROM transactions t
     WHERE t.workspace_id = :ws AND t.status = 'active' AND t.kind = 'expense' AND t.date BETWEEN :from AND :to
       AND EXISTS (SELECT 1 FROM transaction_taxes x WHERE x.transaction_id = t.id) AND NOT (${HAS_VOUCHER})`,
    range,
  );
  // Con los libros puestos: porque se encendió el módulo o porque ya tienen catálogo.
  const books = await tx.get<{ own: string | null; used: number }>(
    `SELECT (SELECT json_extract(value, '$.books') FROM settings WHERE scope_id = :ws AND key = 'modules') AS own,
       EXISTS (SELECT 1 FROM ledger_accounts WHERE workspace_id = :ws) AS used`,
    { ws: workspaceId },
  );
  const withBooks = books?.own === null || books?.own === undefined ? Number(books?.used) === 1 : Number(books.own) === 1;
  let loose = 0;
  if (withBooks) {
    const { where, params } = compileFilter({ incomplete: true, period: { to, ...(period.from === null ? {} : { from }) } }, { workspaceId, clock });
    loose = Number((await tx.get<{ n: number }>(`SELECT COUNT(*) AS n FROM transactions t WHERE ${where}`, params))?.n ?? 0);
  }
  const statements = JSON.parse((await tx.get<{ s: string }>(`SELECT ${OPEN_STATEMENTS} AS s`, { ws: workspaceId }))?.s ?? '[]') as Rest['statements'];
  return { uncounted, unreconciled, receipts: { n: Number(receipts?.n ?? 0), minor: Number(receipts?.minor ?? 0) }, loose, statements };
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createAttentionService(deps: CoreDeps, signals: Pick<SignalsService, 'list'>): AttentionService {
  const { clock } = deps;

  const statementLine = (st: UpcomingState, s: Rest['statements'][number]): AttentionItem =>
    item('statement_open', s.id, {
      date: s.through,
      ref: { type: 'statement', id: s.id },
      facts: { name: st.ws.accounts.get(s.accountId)?.name ?? '', accountId: s.accountId, since: s.since },
    });

  return {
    list: (workspaceId) =>
      readTx(deps, async (tx) => {
        const today = clock.today();
        const st = await loadUpcoming(tx, workspaceId, today);
        if (st.ws.workspace.archived_at !== null) return [];
        const rest = await loadRest(tx, workspaceId, today);
        const money = await spaceMoney(tx, workspaceId, today);
        const duplicates = await findDuplicates(tx, workspaceId, { since: addDays(today, 1 - DUPLICATE_WINDOW_DAYS), pending: true });

        const scheduled = scheduleItems(st, today);
        // Un automático sin motivo se registra solo al abrir (runDue): no hay nada que pedir.
        const out = [...scheduleAttention(scheduled.filter((it) => it.reason !== null)), ...owedAttention(st, scheduled, rest.invoices)];

        for (const m of money.accounts) {
          const account = st.ws.accounts.get(m.accountId);
          if (!m.inTotal || account === undefined) continue;
          const ref = { type: 'account', id: m.accountId } as const;
          if (isOverdrawn({ type: account.type as AccountType }, m.balanceMinor)) {
            out.push(item('account_negative', m.accountId, { amountMinor: m.balanceMinor, ref, facts: { name: account.name } }));
          } else if (m.reservedMinor > 0 && m.reservedMinor > m.balanceMinor) {
            out.push(
              item('goal_over_balance', m.accountId, {
                amountMinor: m.reservedMinor - m.balanceMinor,
                ref,
                facts: { name: account.name, reservedMinor: m.reservedMinor, balanceMinor: m.balanceMinor },
              }),
            );
          }
        }

        if (rest.integrity !== null && rest.integrity.problemCount > 0) {
          out.push(item('integrity_failed', workspaceId, { count: rest.integrity.problemCount, date: toIsoDate(new Date(rest.integrity.checkedAt)) }));
        }
        out.push(...rest.statements.map((s) => statementLine(st, s)));
        for (const b of rest.batches) out.push(item('batch_unbalanced', b.id, { amountMinor: b.difference, ref: { type: 'batch', id: b.id }, facts: { label: b.label } }));
        for (const { key, later, earlier, count } of duplicates) {
          const line = item('duplicate', '', {
            count,
            amountMinor: later.amountMinor,
            date: later.date,
            ref: { type: 'movement', id: later.id },
            facts: { description: later.description, laterId: later.id, earlierId: earlier.id, kind: later.kind },
          });
          // La clave de la señal, que ya empieza por «duplicate:»: con ella se dice «está bien» (signals.review).
          out.push({ ...line, key });
        }
        const backup = backupState(rest.backup, !rest.used, clock);
        if (backup.overdue) {
          // El respaldo es de toda la instalación, no de un espacio.
          out.push(item('backup_overdue', 'app', { facts: { reminderDays: backup.reminderDays, ...(backup.daysSince === null ? {} : { daysSince: backup.daysSince }) } }));
        }
        return out.sort(compare);
      }),

    async closing(workspaceId, { from, to }) {
      const out = await readTx(deps, async (tx) => {
        const st = await loadUpcoming(tx, workspaceId, clock.today());
        const rows = await closingRows(tx, workspaceId, { from, to }, clock);
        const period = { to, ...(from === null ? {} : { from }) };
        const account = (kind: AttentionKind, a: AccountLine) => item(kind, a.id, { date: a.last, ref: { type: 'account', id: a.id }, facts: { name: a.name } });
        return [
          ...scheduleAttention(scheduleItems(st, to).filter((it) => it.date >= (from ?? FIRST_DAY))),
          ...rows.statements.map((s) => statementLine(st, s)),
          ...rows.unreconciled.map((a) => account('account_unreconciled', a)),
          ...rows.uncounted.map((a) => account('cash_uncounted', a)),
          ...(rows.receipts.n === 0 ? [] : [item('receipt_missing', to, { count: rows.receipts.n, amountMinor: rows.receipts.minor, date: to, facts: period })]),
          ...(rows.loose === 0 ? [] : [item('movement_unclassified', to, { count: rows.loose, date: to, facts: period })]),
        ];
      });
      const found = await signals.list(workspaceId, { ...(from === null ? {} : { from }), to });
      return [...out, ...found.map(signalAttention)].sort(compare);
    },
  };
}
