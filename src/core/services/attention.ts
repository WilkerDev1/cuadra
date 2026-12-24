// Lo pendiente (docs/ARCHITECTURE.md 3.10): el ÚNICO registro. Pendientes, las insignias de la navegación y los
// avisos leen `list`; la hoja de cierre, `closing`. Nadie más decide qué está atrasado, descuadrado o por revisar.
//
// Lo que depende de la fecha (fijos, deudas, plazos, respaldo) sale de `datedItems(datos, día)`: la lista lo pide para
// hoy y los avisos (services/notices.ts) para cada uno de los próximos días. Así lo que suena es siempre lo que se verá.
//
// Cada línea dice qué pasa con datos (`facts`), no con texto, y a dónde se va a arreglar (`ref`, `destination`). Solo
// `now` cuenta en la insignia: un número que nunca baja a cero se deja de mirar. Las señales salen únicamente al
// cerrar: revisarlas cuesta un segundo en un libro grande y ninguna es urgente.
import { FIRST_DAY } from '../books/facts';
import { CARD_SOON_DAYS } from '../card-cycle';
import { isFiled, obligationsOfMonth, readFilers, readPending, type Filer } from '../clients/pending';
import { addDays, diffDays, isIsoDate, monthKey, toIsoDate } from '../dates';
import { DomainError } from '../errors';
import { shiftMonth } from '../fiscal/do/holidays';
import type { Obligation } from '../fiscal/do/obligations';
import { LEAD_DAYS, type RingSource } from '../notices/rings';
import type { Clock, SqlExecutor } from '../ports';
import { addCapped } from '../projection';
import type { AccountType, Actor, AttentionItem, AttentionKind, DebtSummary, DestinationKey, Id, IsoDate, Minor, Mutation, Signal } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { papersOf, type PaperBatch } from './batch-paper';
import { isOverdrawn, spaceMoney } from './balances';
import { findDuplicates } from './duplicates';
import { cardsWithTerms } from './cards';
import { firstShortDay } from './forecast';
import { agendaItems, debtItems, loadUpcoming, scheduleItems, type AgendaReason, type ScheduleAgendaItem, type UpcomingState } from './schedules';
import { MAX_SNOOZED, readSetting, readWsSetting, writeSetting } from './settings';
import type { SignalsService } from './signals';
import { requireWorkspace } from './workspaces';

/** Días hacia atrás en que un posible duplicado todavía se avisa. Los más viejos quedan entre las señales. */
export const DUPLICATE_WINDOW_DAYS = 30;
/** Más lejos no se pospone: una semana es «ahora no», y más es olvidarlo. */
export const MAX_SNOOZE_DAYS = 7;
/** Sin ningún respaldo, se pide cuando ya hay algo que perder. */
const FIRST_BACKUP = { movements: 20, days: 7 } as const;
/** Con ventas casi todos los días, la proyección no las conoce y siempre se hunde: ahí no dice nada. */
const DAILY_SALES = { of: 30, days: 15 } as const;

export interface AttentionService {
  /** Lo de ahora, lo más urgente primero. Un espacio archivado no pide nada. Con `snoozed`, también lo pospuesto, marcado. */
  list(workspaceId: Id, opts?: { snoozed?: boolean }): Promise<AttentionItem[]>;
  /** Cuánto espera en cada espacio activo que avisa, sin este. Solo lo de ahora, lo mismo que cuenta su insignia. */
  waiting(opts?: { except?: Id }): Promise<Array<{ workspaceId: Id; name: string; count: number }>>;
  /**
   * Vuelve solo ese día, como mucho en una semana; `null` lo trae ya. No mueve ningún vencimiento. Devuelve hasta cuándo
   * estaba antes cada uno. Una verificación fallida no se pospone.
   */
  snooze(workspaceId: Id, keys: readonly string[], until: IsoDate | null): Promise<Mutation<Record<string, IsoDate | null>>>;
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
  proposal_waiting: ['control', 'now'],
  filing_due: ['analysis', 'soon'], // now desde el día en que vence
  forecast_short: ['upcoming', 'soon'],
  goal_over_balance: ['upcoming', 'soon'],
  statement_open: ['accounts', 'soon'],
  batch_unbalanced: ['movements', 'soon'],
  duplicate: ['movements', 'soon'],
  period_open: ['control', 'soon'],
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

const NO_DATE = '9999';
/** Un libro dañado va delante de todo. Lo de ahora, por fecha; lo demás, por clase. */
const compare = (a: AttentionItem, b: AttentionItem): number => {
  const kind = ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind);
  const date = (a.date ?? NO_DATE).localeCompare(b.date ?? NO_DATE);
  return (
    URGENCY.indexOf(a.urgency) - URGENCY.indexOf(b.urgency) ||
    Number(b.kind === 'integrity_failed') - Number(a.kind === 'integrity_failed') ||
    (a.urgency === 'now' ? date || kind : kind || date) ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
};

// ── Fijos ────────────────────────────────────────────────────────────────────────────

/** Esperan a la persona sin que nada lo impida. Cualquier otro motivo hay que resolverlo antes. */
const WAITS: ReadonlySet<AgendaReason | null> = new Set([null, 'confirm', 'estimate', 'held']);

/** Una por fecha sin resolver, de la misma agenda que Por venir. Los fijos en pausa no insisten. */
function scheduleAttention(items: readonly ScheduleAgendaItem[]): AttentionItem[] {
  return items
    .filter((it) => it.reason !== 'paused')
    .map((it) =>
      item(WAITS.has(it.reason) ? 'schedule_due' : 'schedule_held', `${it.scheduleId!}:${it.dueDate}`, {
        amountMinor: it.amountMinor,
        date: it.date,
        ref: { type: 'schedule', id: it.scheduleId!, dueDate: it.dueDate },
        facts: { description: it.description, kind: it.kind, estimate: it.amountIsEstimate ? 1 : 0, reason: it.reason ?? 'confirm' },
      }),
    );
}

// ── Lo que no tiene su propia lectura, en una sentencia ──────────────────────────────

interface Rest {
  /** Movimientos del espacio, contando hasta los que hacen falta para pedir el primer respaldo. */
  movements: number;
  backup: Record<string, unknown>;
  snoozed: Record<string, IsoDate>;
  integrity: { checkedAt: string; problemCount: number } | null;
  batches: Array<{ id: Id; label: string; difference: Minor }>;
  statements: Array<{ id: Id; accountId: Id; through: IsoDate; since: IsoDate }>;
  /** Sin contestar. En la copia de un cliente contesta él, no quien la revisa: ahí es 0. */
  questions: number;
  /** Lo que espera en tarjetas, junto por quien lo propuso, con el nombre de la última. */
  proposals: Array<{ connectionId: Id | null; actor: Actor; count: number }>;
  declares: boolean;
  /** false: quitó el módulo Impuestos. Lo que vence no se anuncia: la pantalla a la que llevaría ya no está. */
  taxes: boolean;
  /** Alguna tarjeta tiene corte: sin él no hay nada que pagar y no se arma la agenda. */
  cards: boolean;
  /** Cierra sus meses: es un negocio, declara o ya cerró alguno. */
  closes: boolean;
  /** Fecha del primer movimiento posterior al último cierre. */
  firstOpen: IsoDate | null;
  /** Días distintos con ventas en el último mes. */
  salesDays: number;
}

/** Los lotes con total que no cuadran y que nadie ha dado por buenos así. */
async function unbalanced(tx: SqlExecutor, workspaceId: Id, batches: ReadonlyArray<Omit<PaperBatch, 'accepted'> & { label: string; accepted: number }>): Promise<Rest['batches']> {
  const papers = await papersOf(tx, workspaceId, batches.map((b) => ({ ...b, accepted: b.accepted === 1 })));
  return batches.flatMap((b) => {
    const { differenceMinor, accepted } = papers.get(b.id)!;
    return differenceMinor === null || differenceMinor === 0 || accepted ? [] : [{ id: b.id, label: b.label, difference: differenceMinor }];
  });
}

async function loadRest(tx: SqlExecutor, workspaceId: Id, today: IsoDate, now: Date, closed: IsoDate | null): Promise<Rest> {
  const row = await tx.get<Record<'movements' | 'questions' | 'declares' | 'untaxed' | 'cards' | 'closes' | 'firstOpen' | 'salesDays' | 'snoozed' | 'integrity' | 'backup' | 'batches' | 'statements' | 'proposals', string | null>>(
    `SELECT
       (SELECT COUNT(*) FROM (SELECT 1 FROM transactions t WHERE t.workspace_id = :ws LIMIT :enough)) AS movements,
       (SELECT MIN(t.date) FROM transactions t WHERE t.workspace_id = :ws AND t.status = 'active' AND t.date > :closed) AS firstOpen,
       (SELECT COUNT(DISTINCT t.date) FROM transactions t WHERE t.workspace_id = :ws AND t.status = 'active' AND t.kind = 'income' AND t.date > :monthAgo AND t.date <= :today) AS salesDays,
       EXISTS (SELECT 1 FROM workspaces w WHERE w.id = :ws AND w.template_id IN ('negocio', 'despacho'))
         OR EXISTS (SELECT 1 FROM period_closings p WHERE p.workspace_id = :ws) AS closes,
       (SELECT json_group_array(json(s.value)) FROM settings s WHERE s.scope_id IN ('', :ws) AND s.key = 'attention.snoozed') AS snoozed,
       (SELECT value FROM settings WHERE scope_id = :ws AND key = 'integrity.last') AS integrity,
       (SELECT json_group_object(s.key, json(s.value)) FROM settings s WHERE s.scope_id = '' AND s.key IN ('backup.lastVerifiedAt', 'backup.reminderDays')) AS backup,
       (SELECT json_group_array(json_object('id', b.id, 'label', b.label, 'accountId', b.account_id, 'control', b.control_total_minor, 'accepted', b.control_mismatch_accepted, 'meta', b.meta))
          FROM batches b WHERE b.workspace_id = :ws AND b.control_total_minor IS NOT NULL
            AND EXISTS (SELECT 1 FROM transactions t WHERE t.batch_id = b.id AND t.status = 'active')) AS batches,
       (SELECT json_group_array(json_object('id', s.id, 'accountId', s.account_id, 'through', s.through_date, 'since', substr(s.created_at, 1, 10)))
          FROM statements s WHERE s.workspace_id = :ws AND s.status = 'open') AS statements,
       (SELECT COUNT(*) FROM questions q WHERE q.workspace_id = :ws AND q.closed_at IS NULL AND q.answer IS NULL
          AND NOT EXISTS (SELECT 1 FROM settings c WHERE c.scope_id = :ws AND c.key = 'review.copy')) AS questions,
       (SELECT json_group_array(json_object('connectionId', p.connection_id, 'actor', json(p.actor), 'count', p.n))
          FROM (SELECT connection_id, actor, COUNT(*) AS n, MAX(created_at) FROM agent_proposals
            WHERE workspace_id = :ws AND status = 'pending' AND expires_at > :now GROUP BY connection_id) p) AS proposals,
       EXISTS (SELECT 1 FROM fiscal_profiles p WHERE p.workspace_id = :ws) AS declares,
       EXISTS (SELECT 1 FROM settings m WHERE m.scope_id = :ws AND m.key = 'modules' AND json_extract(m.value, '$.taxes') = 0) AS untaxed,
       EXISTS (SELECT 1 FROM accounts a JOIN card_terms c ON c.account_id = a.id
          WHERE a.workspace_id = :ws AND a.archived_at IS NULL AND c.closing_day IS NOT NULL) AS cards`,
    { ws: workspaceId, today, now: now.toISOString(), closed: closed ?? '', monthAgo: addDays(today, -DAILY_SALES.of), enough: FIRST_BACKUP.movements },
  );
  const parse = <T>(v: string | null | undefined, fallback: T): T => (typeof v === 'string' ? (JSON.parse(v) as T) : fallback);
  return {
    movements: Number(row?.movements ?? 0),
    snoozed: Object.assign({}, ...parse<Array<Record<string, IsoDate>>>(row?.snoozed, [])) as Record<string, IsoDate>,
    backup: parse(row?.backup, {}),
    integrity: parse(row?.integrity, null),
    batches: await unbalanced(tx, workspaceId, parse(row?.batches, [])),
    statements: parse(row?.statements, []),
    questions: Number(row?.questions ?? 0),
    proposals: parse(row?.proposals, []),
    declares: Number(row?.declares) === 1,
    taxes: Number(row?.untaxed) !== 1,
    cards: Number(row?.cards) === 1,
    closes: Number(row?.closes) === 1 || Number(row?.declares) === 1,
    firstOpen: row?.firstOpen ?? null,
    salesDays: Number(row?.salesDays ?? 0),
  };
}

/** ¿Toca otro respaldo? Al cumplirse el plazo que eligió la persona, o si no hay ninguno. */
export const isBackupOverdue = (daysSince: number | null, reminderDays: number): boolean => daysSince === null || daysSince >= reminderDays;

/** Desde cuándo toca un respaldo: al cumplirse el plazo o, si no hay ninguno, cuando el libro ya vale la pena. `null`: aún no. */
export function backupDue(settings: Record<string, unknown>, book: { movements: number; createdAt: string }) {
  const raw = settings['backup.lastVerifiedAt'];
  const last = typeof raw === 'string' && !Number.isNaN(Date.parse(raw)) ? toIsoDate(new Date(raw)) : null;
  const days = settings['backup.reminderDays'];
  const reminderDays = typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : 30;
  if (book.movements === 0) return { last, reminderDays, since: null }; // en un libro vacío no hay nada que respaldar
  if (last !== null) return { last, reminderDays, since: addDays(last, reminderDays) };
  return { last, reminderDays, since: book.movements < FIRST_BACKUP.movements ? null : addDays(toIsoDate(new Date(book.createdAt)), FIRST_BACKUP.days) };
}

// ── Deudas y facturas ────────────────────────────────────────────────────────────────

/**
 * Lo vencido, de la misma agenda que Por venir: cada factura con lo que le falta tras repartir los abonos, y de la deuda
 * solo lo que no tiene factura. Una factura vence al día siguiente de su fecha; una deuda, ese mismo día. Lo que debo se
 * dice unos días antes, que es cuando todavía se puede juntar.
 */
function owedAttention(st: UpcomingState): AttentionItem[] {
  const to = addDays(st.today, LEAD_DAYS.owe);
  return debtItems(st, scheduleItems(st, to), to).flatMap((it): AttentionItem[] => {
    const id = it.debtId as Id;
    const debt = st.debts.get(id)!;
    const { amountMinor, date } = it;
    if (it.invoice !== undefined) {
      if (date >= st.today) return [];
      return [item('invoice_overdue', it.invoice.id, { amountMinor, date, ref: { type: 'invoice', id: it.invoice.id }, facts: { ...who(debt), number: it.invoice.number } })];
    }
    const ahead = date > st.today;
    if (ahead && debt.side !== 'owe') return [];
    return [item('debt_due', id, { ...(ahead ? { urgency: 'soon' } : {}), destination: debt.side === 'owe' ? 'upcoming' : 'people', amountMinor, date, ref: { type: 'debt', id }, facts: { ...who(debt), side: debt.side } })];
  });
}
/** De quién es: su nombre y, si está en Personas, quién. Con eso se le reconoce igual en las dos pantallas. */
const who = (debt: DebtSummary) => ({ name: debt.name, ...(debt.contactId === null ? {} : { contactId: debt.contactId }) });

// ── Tarjetas ─────────────────────────────────────────────────────────────────────────

/** Los cortes por pagar que habrá desde `from`, hasta que alguna tarjeta vuelva a cortar. */
interface CardBills {
  from: IsoDate;
  items: readonly ScheduleAgendaItem[];
}

/** De hoy a `until`, una lectura por ciclo de la misma agenda que Por venir, que ya descuenta las transferencias programadas. */
async function loadCardBills(tx: SqlExecutor, st: UpcomingState, until: IsoDate): Promise<CardBills[]> {
  const out: CardBills[] = [];
  let from = st.today;
  while (from <= until) {
    const day = from === st.today ? st : { ...st, today: from };
    // Un corte vence como mucho un mes largo después: con eso se ve hasta el siguiente.
    const agenda = await agendaItems(tx, day, { from, to: addDays(from, 45) });
    out.push({ from, items: agenda.filter((it) => it.source === 'card') });
    if (from === until) break;
    const cuts = (await cardsWithTerms(tx, st.ws.workspace.id, from)).flatMap((c) => (c.bill === null ? [] : [addDays(c.bill.nextClosing, 1)]));
    if (cuts.length === 0) break;
    from = cuts.sort()[0]!;
  }
  return out;
}

/** El último corte que se conocerá ese día, si vence en una semana o ya venció. */
function cardAttention(bills: readonly CardBills[], day: IsoDate): AttentionItem[] {
  const soon = addDays(day, CARD_SOON_DAYS);
  const current = bills.filter((b) => b.from <= day).at(-1)?.items ?? [];
  return current
    .filter((it) => it.date <= soon)
    .map((it) => {
      const id = it.toAccountId as Id;
      return item('card_due', id, { urgency: it.date <= day ? 'now' : 'soon', amountMinor: it.amountMinor, date: it.date, ref: { type: 'account', id }, facts: { name: it.description } });
    });
}

const signalAttention = (s: Signal): AttentionItem =>
  item('signal', s.key, {
    date: s.date,
    amountMinor: typeof s.facts['amountMinor'] === 'number' ? Number(s.facts['batchMinor'] ?? s.facts['amountMinor']) : null,
    ref: { type: 'signal', id: s.key },
    facts: { ...s.facts, rule: s.rule, weight: s.weight },
  });

// ── Lo que se declara y se pregunta ──────────────────────────────────────────────────

const filing = (o: Obligation, urgency: AttentionItem['urgency']): AttentionItem =>
  item('filing_due', `${o.key}:${o.period}`, { urgency, date: o.dueDate, facts: { obligation: o.key, period: o.period, confirmed: o.confirmed ? 1 : 0, nominal: o.nominalDate } });

/**
 * Lo que vence este mes o en los próximos días y no se ha marcado como presentado. Más atrás no se mira: no se sabe qué se
 * presentó antes de llevarlo aquí. Con la fecha sin confirmar no se puede decir que ya venció.
 */
function filingAttention(filer: Filer | null, day: IsoDate): AttentionItem[] {
  if (filer === null) return [];
  const month = monthKey(day);
  const limit = addDays(day, LEAD_DAYS.filing);
  return [shiftMonth(month, -1), month]
    .flatMap((m) => obligationsOfMonth(filer, m))
    .filter((o) => o.nominalDate <= limit && !isFiled(filer.filed, o))
    .map((o) => filing(o, o.confirmed && o.dueDate <= day ? 'now' : 'soon'));
}

const questionLine = (n: number): AttentionItem[] => (n === 0 ? [] : [item('question_open', 'all', { count: n })]);

/** Una por conexión: así cada una ve lo suyo y no lo de otra. */
const proposalLines = (waiting: Rest['proposals']): AttentionItem[] =>
  waiting.map(({ connectionId, actor, count }) =>
    item('proposal_waiting', connectionId ?? 'app', { count, facts: { name: actor.client, ...(connectionId === null ? {} : { connectionId }) } }),
  );

// ── Lo que depende del día ───────────────────────────────────────────────────────────

/** De un espacio, lo que hace falta para saber qué pediría cualquier día si nada cambia. */
export interface DatedFacts {
  st: UpcomingState;
  rest: Rest;
  /** null: no declara, o Impuestos está apagado. */
  filer: Filer | null;
  cards: readonly CardBills[];
  /** El primer día en que el dinero no alcanza. */
  shortOn: IsoDate | null;
}

/** `days`: hasta dónde mira la proyección. `until`: el último día por el que se va a preguntar. */
async function loadDated(tx: SqlExecutor, workspaceId: Id, clock: Clock, days: number, until?: IsoDate) {
  const today = clock.today();
  const st = await loadUpcoming(tx, workspaceId, today);
  if (st.ws.workspace.archived_at !== null) return null;
  const rest = await loadRest(tx, workspaceId, today, clock.now(), st.closed);
  const money = await spaceMoney(tx, workspaceId, today);
  const files = rest.declares && rest.taxes;
  return {
    st,
    rest,
    money,
    filer: files ? ((await readFilers(tx, [workspaceId], shiftMonth(monthKey(today), -1))).get(workspaceId) ?? null) : null,
    cards: rest.cards ? await loadCardBills(tx, st, until ?? today) : [],
    // En un libro sin nada anotado no se sabe cuánto hay: cualquier fijo parecería que no alcanza.
    shortOn: rest.movements === 0 || rest.salesDays >= DAILY_SALES.days ? null : await firstShortDay(tx, st, money, days),
  };
}

/** Lo que pedirá la lista ese día, sin mirar aún qué se pospuso: por eso los avisos no pueden decir otra cosa. */
export function datedItems({ st: now, rest, filer, cards, shortOn }: DatedFacts, day: IsoDate): AttentionItem[] {
  const st = day === now.today ? now : { ...now, today: day };
  const workspaceId = st.ws.workspace.id;
  // Un automático sin motivo se registra solo al abrir (runDue): no hay nada que pedir.
  const out = [
    ...scheduleAttention(scheduleItems(st, day).filter((it) => it.reason !== null)),
    ...owedAttention(st),
    ...cardAttention(cards, day),
    ...filingAttention(filer, day),
  ];
  // Se llama siempre igual aunque el día se mueva con cada gasto: es el mismo aviso.
  if (shortOn !== null && day <= shortOn && diffDays(day, shortOn) <= LEAD_DAYS.short) out.push(item('forecast_short', workspaceId, { date: shortOn }));
  const monthEnd = addDays(`${monthKey(day)}-01`, -1);
  if (rest.closes && rest.firstOpen !== null && rest.firstOpen <= monthEnd) {
    const month = monthKey(monthEnd);
    out.push(item('period_open', month, { date: `${monthKey(day)}-01`, facts: { month } }));
  }
  const backup = backupDue(rest.backup, { movements: rest.movements, createdAt: st.ws.workspace.created_at });
  if (backup.since !== null && backup.since <= day) {
    // El respaldo es de toda la instalación, no de un espacio.
    const daysSince = backup.last === null ? {} : { daysSince: Math.max(0, diffDays(backup.last, day)) };
    out.push(item('backup_overdue', 'app', { date: backup.since, facts: { reminderDays: backup.reminderDays, ...daysSince } }));
  }
  return out;
}

/** Con el día en que vuelve, si se pospuso y aún no ha llegado. Una verificación fallida se dice siempre. */
function markSnoozed({ snoozed }: Rest, it: AttentionItem, day: IsoDate): AttentionItem {
  const until = it.kind === 'integrity_failed' ? undefined : snoozed[it.key];
  return until === undefined || until <= day ? it : { ...it, snoozedUntil: until };
}
/** Lo que se ve: lo que no está pospuesto. */
export const isWaiting = (it: AttentionItem): boolean => it.snoozedUntil === undefined;

/** Lo que necesitan los avisos: qué pedirá cada uno de los próximos días. `null`: está archivado o no avisa. */
export async function datedSource(tx: SqlExecutor, workspaceId: Id, clock: Clock, days: number): Promise<Pick<RingSource, 'itemsOn' | 'snoozed'> | null> {
  const facts = await loadDated(tx, workspaceId, clock, days + LEAD_DAYS.short, addDays(clock.today(), days - 1));
  return facts === null ? null : { itemsOn: (day) => datedItems(facts, day).filter((it) => isWaiting(markSnoozed(facts.rest, it, day))), snoozed: facts.rest.snoozed };
}

/** Los espacios en uso que avisan, en su orden. */
export const loudSpaces = (tx: Pick<SqlExecutor, 'all'>): Promise<Array<{ id: Id; name: string }>> =>
  tx.all(
    `SELECT w.id, w.name FROM workspaces w WHERE w.archived_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.scope_id = w.id AND s.key = 'attention.muted' AND s.value = 'true') ORDER BY w.sort_order, w.created_at, w.id`,
  );

/** Lo que suman las fechas de un mismo asunto. */
export const attentionAmount = (items: readonly AttentionItem[]): Minor => items.reduce((sum, it) => addCapped(sum, it.amountMinor ?? 0), 0);

/**
 * Hacia dónde va el dinero que espera: lo que hay que cobrar o lo que hay que pagar. `null`, no es dinero por moverse con
 * nadie: lo que le falta a un lote, un saldo en negativo o pasar de una cuenta a otra.
 */
export function attentionSide(it: Pick<AttentionItem, 'kind' | 'facts'>): 'in' | 'out' | null {
  switch (it.kind) {
    case 'schedule_due':
    case 'schedule_held':
      return it.facts['kind'] === 'income' ? 'in' : it.facts['kind'] === 'expense' ? 'out' : null;
    case 'debt_due':
      return it.facts['side'] === 'owe' ? 'out' : 'in';
    case 'invoice_overdue':
      return 'in';
    case 'card_due':
      return 'out';
    default:
      return null;
  }
}

/** Lo que hay por cobrar y por pagar entre esos asuntos. */
export function attentionTotals(items: readonly AttentionItem[]): { inMinor: Minor; outMinor: Minor } {
  const of = (side: 'in' | 'out'): Minor => attentionAmount(items.filter((it) => attentionSide(it) === side));
  return { inMinor: of('in'), outMinor: of('out') };
}

/** Lo que cuenta la insignia. */
export const waitingCount = (items: readonly AttentionItem[]): number => items.reduce((n, it) => (it.urgency === 'now' ? n + it.count : n), 0);

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createAttentionService(deps: CoreDeps, signals: Pick<SignalsService, 'list'>): AttentionService {
  const { clock } = deps;

  const statementLine = (name: string, s: Rest['statements'][number]): AttentionItem =>
    item('statement_open', s.id, { date: s.through, ref: { type: 'statement', id: s.id }, facts: { name, accountId: s.accountId, since: s.since } });

  const listOf = (workspaceId: Id): Promise<AttentionItem[]> =>
      readTx(deps, async (tx) => {
        const today = clock.today();
        const dated = await loadDated(tx, workspaceId, clock, LEAD_DAYS.short);
        if (dated === null) return [];
        const { st, rest, money } = dated;
        const duplicates = await findDuplicates(tx, workspaceId, { since: addDays(today, 1 - DUPLICATE_WINDOW_DAYS), pending: true });
        const out = datedItems(dated, today);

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
        out.push(...proposalLines(rest.proposals));
        out.push(...rest.statements.map((s) => statementLine(st.ws.accounts.get(s.accountId)?.name ?? '', s)));
        for (const b of rest.batches) out.push(item('batch_unbalanced', b.id, { amountMinor: b.difference, ref: { type: 'batch', id: b.id }, facts: { label: b.label } }));
        for (const { key, later, earlier, count, totalMinor } of duplicates) {
          const line = item('duplicate', '', {
            count,
            amountMinor: totalMinor,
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
        return out.map((it) => markSnoozed(rest, it, today)).sort(compare);
      });
  const list: AttentionService['list'] = async (workspaceId, { snoozed = false } = {}) => (await listOf(workspaceId)).filter((it) => snoozed || isWaiting(it));

  return {
    list,

    async waiting({ except } = {}) {
      const out = [];
      for (const { id, name } of await loudSpaces(deps.driver)) if (id !== except) out.push({ workspaceId: id, name, count: waitingCount(await list(id)) });
      return out;
    },

    async snooze(workspaceId, keys, until) {
      const today = clock.today();
      if (until !== null && (!isIsoDate(until) || until <= today || until > addDays(today, MAX_SNOOZE_DAYS))) throw new DomainError('invalid_date', { date: until });
      // El respaldo es de todos: si se pospone, el cambio no es de un solo espacio y los demás también se releen.
      const shared = keys.some((k) => k.startsWith('backup_overdue:'));
      return mutate(deps, shared ? null : workspaceId, 'attention.snooze', async (ctx) => {
        await requireWorkspace(ctx.tx, workspaceId);
        const before: Record<string, IsoDate | null> = {};
        // El respaldo es de todos los espacios: pospuesto en uno, pospuesto en todos.
        for (const scope of ['', workspaceId]) {
          const mine = keys.filter((k) => k.startsWith('backup_overdue:') === (scope === '') && !k.startsWith('integrity_failed:'));
          if (mine.length === 0) continue;
          const saved = await readSetting(ctx.tx, scope, 'attention.snoozed');
          for (const k of mine) before[k] = (saved[k] ?? '') > today ? saved[k]! : null;
          const kept = Object.entries(saved).filter(([k, day]) => day >= today && !mine.includes(k));
          await writeSetting(ctx, scope, 'attention.snoozed', Object.fromEntries([...kept, ...(until === null ? [] : mine.map((k) => [k, until] as const))].slice(-MAX_SNOOZED)));
        }
        return before;
      });
    },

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
        const off = (await readWsSetting(tx, workspaceId, 'modules'))['taxes'] === false;
        const filer = off ? undefined : (await readFilers(tx, [workspaceId], month)).get(workspaceId);
        const obligations = filer === undefined ? [] : obligationsOfMonth(filer, month);
        const period = { to, ...(from === null ? {} : { from }) };
        const { unclassified, receipts, credit } = pending;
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
          // El mismo asunto, en su propio renglón: no son movimientos y se arreglan en el mes de Impuestos.
          ...(credit.count === 0 ? [] : [item('receipt_missing', `${month}:credit`, { count: credit.count, amountMinor: credit.totalMinor, date: to, facts: { ...period, credit: credit.first! } })]),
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
          ...obligations.filter((o) => !isFiled(filer!.filed, o)).map((o) => filing(o, 'closing')),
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
