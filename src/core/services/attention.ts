// Lo que pide atención (docs/ARCHITECTURE.md 3.10): el ÚNICO registro. Inicio, las insignias de la navegación y los
// avisos leen `list`; la hoja de cierre, `closing`. Nadie más decide qué está atrasado, descuadrado o por revisar.
//
// Cada línea dice qué pasa con datos (`facts`), no con texto, y a dónde se va a arreglar (`ref`, `destination`). Solo
// `now` cuenta en la insignia: un número que nunca baja a cero se deja de mirar. Las señales salen únicamente al
// cerrar: revisarlas cuesta un segundo en un libro grande y ninguna es urgente.
import { FIRST_DAY } from '../books/facts';
import { CARD_SOON_DAYS } from '../card-cycle';
import { isFiled, obligationsOfMonth, readFiled, readPending, readProfiles } from '../clients/pending';
import { addDays, diffDays, monthKey, toIsoDate } from '../dates';
import { shiftMonth } from '../fiscal/do/holidays';
import { obligationsFor, type Obligation } from '../fiscal/do/obligations';
import type { Clock, SqlExecutor } from '../ports';
import type { AccountType, AttentionItem, AttentionKind, DestinationKey, Id, IsoDate, Minor, Signal } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { isOverdrawn, spaceMoney } from './balances';
import { findDuplicates } from './duplicates';
import { agendaItems, debtItems, loadUpcoming, scheduleItems, type AgendaReason, type ScheduleAgendaItem, type UpcomingState } from './schedules';
import { readWsSetting } from './settings';
import type { SignalsService } from './signals';

/** Días hacia atrás en que un posible duplicado todavía se avisa. Los más viejos quedan entre las señales. */
export const DUPLICATE_WINDOW_DAYS = 30;
/** Con cuántos días de adelanto se avisa de lo que hay que presentar. */
export const FILING_NOTICE_DAYS = 7;

export interface AttentionService {
  /** Lo de ahora, lo más urgente primero. Un espacio archivado no pide nada. */
  list(workspaceId: Id): Promise<AttentionItem[]>;
  /** Lo que conviene mirar antes de cerrar un periodo. Nada de esto impide cerrar. */
  closing(workspaceId: Id, period: { from: IsoDate | null; to: IsoDate }): Promise<ClosingAttention>;
}

export interface ClosingAttention {
  /** Solo lo que falta. */
  items: AttentionItem[];
  /** Qué clases le tocan a este espacio en ese periodo, falte algo o no: así una lista puede tachar lo que ya está. */
  applies: AttentionKind[];
}

/** Dónde se atiende cada cosa y cuánto apura. El orden de la tabla es el de la lista. */
const KINDS: Record<AttentionKind, readonly [destination: DestinationKey, urgency: AttentionItem['urgency']]> = {
  schedule_due: ['upcoming', 'now'],
  schedule_held: ['upcoming', 'now'],
  debt_due: ['upcoming', 'now'], // lo que me deben, en Personas
  card_due: ['upcoming', 'now'], // soon mientras no venza
  invoice_overdue: ['people', 'now'],
  account_negative: ['accounts', 'now'],
  integrity_failed: ['control', 'now'],
  question_open: ['control', 'now'],
  filing_due: ['analysis', 'soon'], // now desde el día en que vence
  goal_over_balance: ['upcoming', 'soon'],
  statement_open: ['accounts', 'soon'],
  batch_unbalanced: ['movements', 'soon'],
  duplicate: ['movements', 'soon'],
  backup_overdue: ['settings', 'soon'],
  account_unreconciled: ['accounts', 'closing'],
  cash_uncounted: ['accounts', 'closing'],
  book_missing: ['movements', 'closing'],
  receipt_missing: ['movements', 'closing'],
  movement_unclassified: ['movements', 'closing'],
  signal: ['control', 'closing'],
};
const ORDER = Object.keys(KINDS) as AttentionKind[];
const URGENCY = ['now', 'soon', 'closing'] as const;

type Draft = Partial<Pick<AttentionItem, 'count' | 'amountMinor' | 'date' | 'ref' | 'facts' | 'destination' | 'urgency'>>;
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
  /** Sin contestar. En la copia de un cliente contesta él, no quien la revisa: ahí es 0. */
  questions: number;
  declares: boolean;
  /** false: quitó el módulo Impuestos. Lo que vence no se anuncia: la pantalla a la que llevaría ya no está. */
  taxes: boolean;
  /** Alguna tarjeta tiene corte: sin él no hay nada que pagar y no se arma la agenda. */
  cards: boolean;
}

async function loadRest(tx: SqlExecutor, workspaceId: Id): Promise<Rest> {
  const row = await tx.get<Record<'used' | 'questions' | 'declares' | 'untaxed' | 'cards' | 'integrity' | 'backup' | 'batches' | 'statements', string | null>>(
    `SELECT
       EXISTS (SELECT 1 FROM transactions t WHERE t.workspace_id = :ws) AS used,
       (SELECT value FROM settings WHERE scope_id = :ws AND key = 'integrity.last') AS integrity,
       (SELECT json_group_object(s.key, json(s.value)) FROM settings s WHERE s.scope_id = '' AND s.key IN ('backup.lastVerifiedAt', 'backup.reminderDays')) AS backup,
       (SELECT json_group_array(json_object('id', y.id, 'label', y.label, 'difference', y.s - y.control)) FROM (
          SELECT b.id, b.label, b.control_total_minor AS control, SUM(t.amount_minor) AS s FROM batches b JOIN transactions t ON t.batch_id = b.id AND t.status = 'active'
          WHERE b.workspace_id = :ws AND b.control_total_minor IS NOT NULL GROUP BY b.id HAVING s <> b.control_total_minor) y) AS batches,
       (SELECT json_group_array(json_object('id', s.id, 'accountId', s.account_id, 'through', s.through_date, 'since', substr(s.created_at, 1, 10)))
          FROM statements s WHERE s.workspace_id = :ws AND s.status = 'open') AS statements,
       (SELECT COUNT(*) FROM questions q WHERE q.workspace_id = :ws AND q.closed_at IS NULL AND q.answer IS NULL
          AND NOT EXISTS (SELECT 1 FROM settings c WHERE c.scope_id = :ws AND c.key = 'review.copy')) AS questions,
       EXISTS (SELECT 1 FROM fiscal_profiles p WHERE p.workspace_id = :ws) AS declares,
       EXISTS (SELECT 1 FROM settings m WHERE m.scope_id = :ws AND m.key = 'modules' AND json_extract(m.value, '$.taxes') = 0) AS untaxed,
       EXISTS (SELECT 1 FROM accounts a JOIN card_terms c ON c.account_id = a.id
          WHERE a.workspace_id = :ws AND a.archived_at IS NULL AND c.closing_day IS NOT NULL) AS cards`,
    { ws: workspaceId },
  );
  const parse = <T>(v: string | null | undefined, fallback: T): T => (typeof v === 'string' ? (JSON.parse(v) as T) : fallback);
  return {
    used: Number(row?.used) === 1,
    backup: parse(row?.backup, {}),
    integrity: parse(row?.integrity, null),
    batches: parse(row?.batches, []),
    statements: parse(row?.statements, []),
    questions: Number(row?.questions ?? 0),
    declares: Number(row?.declares) === 1,
    taxes: Number(row?.untaxed) !== 1,
    cards: Number(row?.cards) === 1,
  };
}

/** ¿Toca otro respaldo? Al cumplirse el plazo que eligió la persona, o si no hay ninguno. */
export const isBackupOverdue = (daysSince: number | null, reminderDays: number): boolean => daysSince === null || daysSince >= reminderDays;

/** Cuándo se comprobó el último respaldo y si ya toca otro. En un libro vacío no hay nada que respaldar. */
export function backupState(settings: Record<string, unknown>, isEmpty: boolean, clock: Clock) {
  const raw = settings['backup.lastVerifiedAt'];
  const lastVerifiedAt = typeof raw === 'string' && !Number.isNaN(Date.parse(raw)) ? raw : null;
  const days = settings['backup.reminderDays'];
  const reminderDays = typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : 30;
  const daysSince = lastVerifiedAt === null ? null : Math.max(0, diffDays(toIsoDate(new Date(lastVerifiedAt)), clock.today()));
  const overdue = !isEmpty && isBackupOverdue(daysSince, reminderDays);
  return { lastVerifiedAt, reminderDays, daysSince, overdue };
}

// ── Deudas y facturas ────────────────────────────────────────────────────────────────

/**
 * Lo vencido, de la misma agenda que Por venir: cada factura con lo que le falta tras repartir los abonos, y de la deuda
 * solo lo que no tiene factura. Una factura vence al día siguiente de su fecha; una deuda, ese mismo día.
 */
function owedAttention(st: UpcomingState, scheduled: readonly ScheduleAgendaItem[]): AttentionItem[] {
  return debtItems(st, scheduled, st.today).flatMap((it): AttentionItem[] => {
    const id = it.debtId as Id;
    const debt = st.debts.get(id)!;
    const { amountMinor, date } = it;
    if (it.invoice !== undefined) {
      if (date >= st.today) return [];
      return [item('invoice_overdue', it.invoice.id, { amountMinor, date, ref: { type: 'invoice', id: it.invoice.id }, facts: { name: debt.name, number: it.invoice.number } })];
    }
    return [item('debt_due', id, { destination: debt.side === 'owe' ? 'upcoming' : 'people', amountMinor, date, ref: { type: 'debt', id }, facts: { name: debt.name, side: debt.side } })];
  });
}

/** El corte por pagar, de la misma agenda que Por venir, que ya descuenta las transferencias programadas. */
async function cardAttention(tx: SqlExecutor, st: UpcomingState): Promise<AttentionItem[]> {
  const agenda = await agendaItems(tx, st, { from: st.today, to: addDays(st.today, CARD_SOON_DAYS) });
  return agenda
    .filter((it) => it.source === 'card')
    .map((it) => {
      const id = it.toAccountId as Id;
      return item('card_due', id, { urgency: it.date <= st.today ? 'now' : 'soon', amountMinor: it.amountMinor, date: it.date, ref: { type: 'account', id }, facts: { name: it.description } });
    });
}

const signalAttention = (s: Signal): AttentionItem =>
  item('signal', s.key, {
    date: s.date,
    amountMinor: typeof s.facts['amountMinor'] === 'number' ? s.facts['amountMinor'] : null,
    ref: { type: 'signal', id: s.key },
    facts: { ...s.facts, rule: s.rule, weight: s.weight },
  });

// ── Lo que se declara y se pregunta ──────────────────────────────────────────────────

const filing = (o: Obligation, urgency: AttentionItem['urgency']): AttentionItem =>
  item('filing_due', `${o.key}:${o.period}`, { urgency, date: o.dueDate, facts: { obligation: o.key, period: o.period, confirmed: o.confirmed ? 1 : 0 } });

/**
 * Lo que vence este mes o en los próximos días y no se ha marcado como presentado. Más atrás no se mira: no se sabe qué se
 * presentó antes de llevarlo aquí. Con la fecha sin confirmar no se puede decir que ya venció.
 */
async function filingAttention(tx: SqlExecutor, workspaceId: Id, today: IsoDate): Promise<AttentionItem[]> {
  const profile = (await readProfiles(tx, [workspaceId], today)).get(workspaceId);
  if (profile === undefined) return [];
  const filed = (await readFiled(tx, [workspaceId])).get(workspaceId)!;
  const month = monthKey(today);
  const limit = addDays(today, FILING_NOTICE_DAYS);
  return [month, shiftMonth(month, 1)]
    .flatMap((m) => obligationsFor(profile, m))
    .filter((o) => o.dueDate <= limit && !isFiled(filed, o))
    .map((o) => filing(o, o.confirmed && o.dueDate <= today ? 'now' : 'soon'));
}

const questionLine = (n: number): AttentionItem[] => (n === 0 ? [] : [item('question_open', 'all', { count: n })]);

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createAttentionService(deps: CoreDeps, signals: Pick<SignalsService, 'list'>): AttentionService {
  const { clock } = deps;

  const statementLine = (name: string, s: Rest['statements'][number]): AttentionItem =>
    item('statement_open', s.id, { date: s.through, ref: { type: 'statement', id: s.id }, facts: { name, accountId: s.accountId, since: s.since } });

  return {
    list: (workspaceId) =>
      readTx(deps, async (tx) => {
        const today = clock.today();
        const st = await loadUpcoming(tx, workspaceId, today);
        if (st.ws.workspace.archived_at !== null) return [];
        const rest = await loadRest(tx, workspaceId);
        const money = await spaceMoney(tx, workspaceId, today);
        const duplicates = await findDuplicates(tx, workspaceId, { since: addDays(today, 1 - DUPLICATE_WINDOW_DAYS), pending: true });

        const scheduled = scheduleItems(st, today);
        // Un automático sin motivo se registra solo al abrir (runDue): no hay nada que pedir.
        const out = [...scheduleAttention(scheduled.filter((it) => it.reason !== null)), ...owedAttention(st, scheduled)];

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
        out.push(...questionLine(rest.questions));
        if (rest.cards) out.push(...(await cardAttention(tx, st)));
        if (rest.declares && rest.taxes) out.push(...(await filingAttention(tx, workspaceId, today)));
        out.push(...rest.statements.map((s) => statementLine(st.ws.accounts.get(s.accountId)?.name ?? '', s)));
        for (const b of rest.batches) out.push(item('batch_unbalanced', b.id, { amountMinor: b.difference, ref: { type: 'batch', id: b.id }, facts: { label: b.label } }));
        for (const { key, later, earlier, count } of duplicates) {
          const line = item('duplicate', '', {
            count,
            amountMinor: later.amountMinor,
            date: later.date,
            ref: { type: 'movement', id: later.id },
            facts: {
              description: later.description,
              laterId: later.id,
              earlierId: earlier.id,
              kind: later.kind,
              // Con más de una pareja, las dos son de lotes distintos: lo repetido es el lote entero.
              ...(count > 1 ? { batchId: later.batchId! } : {}),
            },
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
      const known = await readTx(deps, async (tx): Promise<ClosingAttention> => {
        const st = await loadUpcoming(tx, workspaceId, clock.today());
        const pending = (await readPending(tx, clock, [{ workspaceId, from, to }])).get(workspaceId)!;
        const month = monthKey(to);
        const has = await tx.get<Record<'moved' | 'category' | 'fiscal' | 'asked', number>>(
          `SELECT EXISTS (SELECT 1 FROM transactions WHERE workspace_id = :ws AND status = 'active' AND kind <> 'opening' AND date BETWEEN :first AND :to) AS moved,
             EXISTS (SELECT 1 FROM fields WHERE workspace_id = :ws AND role = 'category' AND deactivated_at IS NULL) AS category,
             EXISTS (SELECT 1 FROM transaction_taxes x JOIN taxes k ON k.id = x.tax_id WHERE k.workspace_id = :ws AND k.kind = 'vat')
               OR EXISTS (SELECT 1 FROM option_fiscal o JOIN field_options fo ON fo.id = o.option_id JOIN fields f ON f.id = fo.field_id WHERE f.workspace_id = :ws AND o.purchase_type IS NOT NULL) AS fiscal,
             EXISTS (SELECT 1 FROM questions WHERE workspace_id = :ws AND closed_at IS NULL) AS asked`,
          { ws: workspaceId, first: `${month}-01`, to },
        );
        const profile = (await readProfiles(tx, [workspaceId], to)).get(workspaceId);
        const filed = (await readFiled(tx, [workspaceId])).get(workspaceId)!;
        const off = (await readWsSetting(tx, workspaceId, 'modules'))['taxes'] === false;
        const obligations = profile === undefined || off ? [] : obligationsOfMonth(profile, month);
        const period = { to, ...(from === null ? {} : { from }) };
        const { unclassified, receipts } = pending;
        const items = [
          ...(Number(has?.moved) === 1 ? [] : [item('book_missing', month, { date: to, facts: { month } })]),
          ...scheduleAttention(scheduleItems(st, to).filter((it) => it.date >= (from ?? FIRST_DAY))),
          // Una conciliación a medias se dice como tal: es la misma cuenta, no otra más.
          ...pending.unreconciled.map((a) =>
            a.open !== null
              ? statementLine(a.name, { ...a.open, accountId: a.accountId })
              : item('account_unreconciled', a.accountId, { date: a.last, ref: { type: 'account', id: a.accountId }, facts: { name: a.name } }),
          ),
          ...pending.uncounted.map((a) => item('cash_uncounted', a.accountId, { date: a.last, ref: { type: 'account', id: a.accountId }, facts: { name: a.name } })),
          ...(receipts.count === 0 ? [] : [item('receipt_missing', month, { count: receipts.count, amountMinor: receipts.outMinor, date: to, facts: period })]),
          ...(unclassified.count === 0
            ? []
            : [
                item('movement_unclassified', month, {
                  count: unclassified.count,
                  amountMinor: unclassified.inMinor - unclassified.outMinor,
                  date: to,
                  facts: { ...period, inMinor: unclassified.inMinor, outMinor: unclassified.outMinor },
                }),
              ]),
          ...questionLine(pending.questions),
          ...obligations.filter((o) => !isFiled(filed, o)).map((o) => filing(o, 'closing')),
        ];
        const applies: AttentionKind[] = ['book_missing', 'signal'];
        if (pending.hasBanks) applies.push('account_unreconciled');
        if (pending.hasCash) applies.push('cash_uncounted');
        if (st.schedules.length > 0) applies.push('schedule_due');
        if (Number(has?.category) === 1) applies.push('movement_unclassified');
        if (Number(has?.fiscal) === 1) applies.push('receipt_missing');
        if (Number(has?.asked) === 1) applies.push('question_open');
        if (obligations.length > 0) applies.push('filing_due');
        return { items, applies };
      });
      const found = await signals.list(workspaceId, { ...(from === null ? {} : { from }), to });
      return { items: [...known.items, ...found.map(signalAttention)].sort(compare), applies: known.applies };
    },
  };
}
