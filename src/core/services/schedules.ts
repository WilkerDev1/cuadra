// Fijos (docs/PLAN-0.2.md §2): lo que se repite. Un fijo es una regla de fechas y la plantilla de un movimiento.
//
// - Cada fecha se resuelve UNA vez: se registra o se omite. La garantía es la clave (fijo, dueDate) del esquema más
//   la comprobación dentro de la misma transacción que anota el movimiento: ni dos pestañas ni un corte duplican.
// - 'pending' es una fecha que debía registrarse sola y espera a la persona (eran demasiadas, algo lo impidió, o
//   se recuperó tras omitirla). Desde ahí nunca se registra sola.
// - Registrar es definitivo para la fecha: si después se anula el movimiento, la fecha no vuelve a pedirse sola. A
//   mano sí se puede registrar de nuevo, o enlazar con el movimiento que se anotó en su lugar. Deshacer (`undo`) es otra
//   cosa: no se pagó, así que anula lo registrado y vuelve a pedir la fecha.
// - Quien ya anotó el pago no lo anota otra vez: `link` da la fecha por registrada con ese movimiento.
import { addDays, diffDays } from '../dates';
import { DomainError, isDomainError, type ErrorCode } from '../errors';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { LINK_DAYS, matchSchedules, scheduleMismatch, type MatchableMovement, type ScheduleMatch } from '../schedule-match';
import { equivalents, invalidRuleField, occurrenceOn, occurrencesBetween, rebaseRule, ruleDays, type RuleOccurrence } from '../schedule-rule';
import { assertOpenDates } from '../integrity/period';
import { fieldValueToRecord, insertSql, parseTaxes, recordValues, taxesJsonSql } from '../sql/rows';
import { taxInForce, taxRejected, type TaxInput } from '../tax-math';
import type {
  AgendaItem,
  DebtSummary,
  FieldValue,
  FieldValues,
  Id,
  IsoDate,
  Minor,
  Mutation,
  Occurrence,
  Schedule,
  ScheduleKind,
  ScheduleMode,
  ScheduleRule,
  Transaction,
} from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { debtMovementKind, insertDebtEntries, noteDebtCleared, loadDebts, loadLedgers, principalToStore, requireDebt, warnOverpaid, type DebtLedger, type NewDebtEntry } from './debts';
import {
  loadOccurrences,
  loadSchedules,
  localDay,
  marks,
  nextOpen,
  openOccurrences,
  requireSchedule,
  rowsOf,
  scheduleToRecord,
  endedBeforeStart,
  neverWas,
  occurrenceLine,
  skipIdleDates,
  writeOccurrences,
  type OccurrenceRow,
  type OccurrenceRows,
} from './schedule-store';
import { bonusItem, cardItems } from './agenda-extras';
import { receiptHeadSql, receiptMinorSql } from './receipts';
import { suggestSchedules, type ScheduleSuggestion } from './schedule-suggest';
import { defaultTaxes, type TaxHint } from './taxes';
import { insertMovements, livePartsOf, loadOne, workspaceOfTransaction, type Loaded, type TransferDraft, type TxDraft } from './transactions';
import {
  assertDate,
  assertLeg,
  assertValues,
  draftLegs,
  fieldValueEquals,
  loadWorkspaceContext,
  normalizeValues,
  presentValues,
  resolveForeignAccounts,
  type WorkspaceContext,
} from './validation';
import { ACCOUNT_MOVES } from './movement-guard';
import { readWsSetting, writeWsSetting } from './settings';
import { pastAction, voidMovements, type PastAction } from './undo';
import { requireWorkspace } from './workspaces';

/** Con más vencidas que estas a la vez, los automáticos no se registran solos: se pregunta en bloque. */
export const MAX_AUTO_POSTS = 31;
/** Fechas ya vencidas que puede traer una regla nueva. Más es casi seguro un año mal escrito. */
const MAX_BACKLOG = 1000;
/** Ventana máxima de una agenda, en días. */
const MAX_AGENDA_DAYS = 1830;

// ── Formas públicas ──────────────────────────────────────────────────────────────────

/** Regla tal como se pide: lo que falta toma su valor habitual. */
export type ScheduleRuleInput = Pick<ScheduleRule, 'freq' | 'startDate'> & Partial<ScheduleRule>;

export interface CreateScheduleInput {
  workspaceId: Id;
  kind: ScheduleKind;
  accountId: Id;
  toAccountId?: Id | null;
  amountMinor: Minor;
  /** El monto cambia cada vez. Obliga a confirmar, diga lo que diga `mode`. */
  amountIsEstimate?: boolean;
  description: string;
  notes?: string;
  values?: FieldValues;
  /** Cada registro abona esta deuda. */
  debtId?: Id | null;
  rule: ScheduleRuleInput;
  mode?: ScheduleMode; // por defecto 'confirm'
}
export type SchedulePatch = Partial<Omit<CreateScheduleInput, 'workspaceId' | 'rule' | 'values'>> & {
  rule?: Partial<ScheduleRule>;
  values?: Record<Id, FieldValue | null>; // null = vaciar
};

/** active: en marcha. finished: la regla se acabó y no queda nada pendiente. ended: lo terminó la persona. */
export type ScheduleStatus = 'active' | 'paused' | 'ended' | 'finished';

export interface ScheduleView extends Schedule {
  status: ScheduleStatus;
  /** Próxima fecha sin resolver, hoy o después. */
  next: RuleOccurrence | null;
  /** Fechas ya pasadas sin registrar ni omitir. */
  overdueCount: number;
  /** Lo que supone al mes (prorrateado). */
  monthlyMinor: Minor;
  /** Lo mismo al año: justo, no doce veces un mes redondeado. */
  yearlyMinor: Minor;
  /** Lo que hoy impediría registrarlo tal como está (cuenta archivada, opción desactivada…). */
  issue: ErrorCode | null;
}
export interface ScheduleDetail extends ScheduleView {
  /** Fechas registradas u omitidas, de la más nueva a la más vieja. */
  occurrences: ScheduleOccurrence[];
}
export interface ScheduleOccurrence extends Occurrence {
  /** Lo que se registró de verdad; null si se omitió. */
  amountMinor: Minor | null;
  /** El movimiento que dejó está anulado. */
  voided: boolean;
}

/**
 * Por qué una fecha espera a la persona. null: se registra sola.
 *   confirm, estimate  el fijo pide confirmar, o su monto cambia
 *   held               automático que se retuvo (demasiados a la vez, o hubo un problema ya resuelto)
 *   paused             quedó atrasada antes de la pausa
 *   debt_overpaid      la deuda que abona ya no debe tanto
 *   un código de error lo que lo impide: account_archived, option_inactive, field_inactive, period_closed…
 */
export type AgendaReason = 'confirm' | 'estimate' | 'held' | 'paused' | 'debt_overpaid' | ErrorCode;
export interface ScheduleAgendaItem extends AgendaItem {
  reason: AgendaReason | null;
  /** Campos del fijo, para rellenar un movimiento que lo cumpla. Solo en fechas de fijos. */
  values?: FieldValues;
}

/** Algo de la agenda que ya está resuelto, con el movimiento que lo cumplió. */
export type SettledItem = Pick<AgendaItem, 'date' | 'description' | 'kind' | 'amountMinor' | 'accountId' | 'toAccountId' | 'scheduleId' | 'debtId' | 'contactId' | 'san'> & { transactionId: Id };

/** Una fecha de un fijo en la agenda. */
export type LinkableItem = ScheduleAgendaItem & { scheduleId: Id };

export interface PostOverrides {
  amountMinor?: Minor;
  date?: IsoDate; // por defecto, la de la regla con su ajuste
  accountId?: Id;
  toAccountId?: Id;
  description?: string;
  notes?: string;
  values?: Record<Id, FieldValue | null>; // se suman a los del fijo; null = vaciar
  /** En fijos que pagan una deuda: cuánto va a la deuda. El resto son intereses. */
  principalMinor?: Minor;
  /** Los impuestos de esta vez. Sin darlos, los de la última; `[]`, ninguno. */
  taxes?: readonly TaxInput[];
}
export interface OccurrenceRef {
  scheduleId: Id;
  dueDate: IsoDate;
}
export interface PostedOccurrence extends OccurrenceRef {
  /** En transferencias, el lado de salida. */
  transaction: Transaction;
}
export interface BulkResult<T> {
  done: T[];
  /** Las que no se pudieron, con su motivo. No impiden las demás. */
  failed: Array<OccurrenceRef & { reason: ErrorCode }>;
}
export interface RunDueResult {
  posted: PostedOccurrence[];
  /** Vencidas hasta hoy que esperan a la persona, con el porqué en `reason`. */
  toConfirm: ScheduleAgendaItem[];
  /** Automáticas retenidas: para preguntar en bloque («¿registrar las 40?» → postMany o skipMany). */
  deferred: ScheduleAgendaItem[];
}

export interface SchedulesService {
  list(workspaceId: Id, opts?: { includeEnded?: boolean }): Promise<ScheduleView[]>;
  get(id: Id): Promise<ScheduleDetail>;
  create(input: CreateScheduleInput): Promise<Mutation<ScheduleView>>;
  /** Cambiar la regla solo afecta a lo que no está resuelto (ver rebaseRule). */
  update(id: Id, patch: SchedulePatch): Promise<Mutation<ScheduleView>>;
  pause(id: Id): Promise<Mutation<ScheduleView>>;
  /** Lo que cayó durante la pausa se da por omitido; lo de hoy sigue pendiente. */
  resume(id: Id): Promise<Mutation<ScheduleView>>;
  /** Lo registrado se queda; lo pendiente deja de pedirse. */
  end(id: Id): Promise<Mutation<ScheduleView>>;
  /** Vuelve a ponerlo en marcha. Lo que cayó mientras estuvo terminado se da por omitido. */
  reopen(id: Id): Promise<Mutation<ScheduleView>>;
  /**
   * Lo que entra y sale entre dos fechas: fijos sin resolver, movimientos ya anotados con fecha futura y deudas con
   * vencimiento. Las atrasadas van primero, y salen siempre que la ventana incluya hoy.
   */
  agenda(workspaceId: Id, range: { from: IsoDate; to: IsoDate }): Promise<ScheduleAgendaItem[]>;
  /** Lo que ya se pagó o se cobró entre dos fechas, de lo último a lo primero: fechas de fijos, abonos y pagos de tarjeta. */
  settled(workspaceId: Id, range: { from: IsoDate; to: IsoDate }): Promise<SettledItem[]>;
  /** Registra una fecha: vencida, futura u omitida antes. */
  post(scheduleId: Id, dueDate: IsoDate, overrides?: PostOverrides): Promise<Mutation<PostedOccurrence>>;
  /**
   * Da una fecha por registrada con un movimiento que ya está anotado, sin anotar otro. Tiene que ser de la misma
   * cuenta y tipo, a 5 días o menos y del mismo monto (o a menos de un 35 % si es estimado): `link_mismatch` dice qué
   * no encaja. Si el fijo paga una deuda, el movimiento la abona, salvo que ya la abonara.
   */
  link(scheduleId: Id, dueDate: IsoDate, transactionId: Id, opts?: { principalMinor?: Minor }): Promise<Mutation<PostedOccurrence>>;
  /** Fechas pendientes que un movimiento ya anotado podría cumplir, la más probable primero. Solo propone. */
  linkCandidates(transactionId: Id): Promise<Array<ScheduleMatch<LinkableItem>>>;
  postMany(workspaceId: Id, items: ReadonlyArray<OccurrenceRef & PostOverrides>): Promise<Mutation<BulkResult<PostedOccurrence>>>;
  skip(scheduleId: Id, dueDate: IsoDate): Promise<Mutation<Occurrence>>;
  skipMany(workspaceId: Id, items: readonly OccurrenceRef[]): Promise<Mutation<BulkResult<OccurrenceRef>>>;
  /** Vuelve a pedirla. Espera confirmación aunque el fijo sea automático. */
  unskip(scheduleId: Id, dueDate: IsoDate): Promise<Mutation<Occurrence>>;
  /**
   * Deshace una acción de registrar, enlazar u omitir (`auditActionId`), de una fecha o de varias, y vuelve a pedirlas.
   * Lo registrado se anula; lo enlazado sigue anotado y pierde el abono que se le añadió. Lo que ya cambió se salta.
   * También deshace crear un fijo o una suscripción (termina, sin quedar como cancelada), reanudar y volver a poner
   * (vuelve a su fecha de antes, y lo que se omitió de paso deja de estarlo).
   * `checked`: quien llama ya comprobó que nadie de fuera tocó esas fechas (deshacer un grupo); solo se mira cómo están.
   */
  undo(actionId: Id, opts?: { checked?: boolean }): Promise<Mutation<BulkResult<OccurrenceRef>>>;
  /**
   * Registra los automáticos vencidos y dice qué falta por decidir. Se llama al abrir y al cambiar de día; repetirla
   * o llamarla desde dos pestañas a la vez no duplica nada.
   */
  runDue(workspaceId: Id): Promise<RunDueResult>;
  /** Movimientos que se repiten y podrían ser fijos. Pocas y seguras; `draft` va directo a create(). */
  suggest(workspaceId: Id): Promise<ScheduleSuggestion[]>;
  /** No volver a proponerlo. `on: false` lo vuelve a proponer. */
  dismiss(workspaceId: Id, key: string, on?: boolean): Promise<void>;
  /** Fechas pendientes que ya están anotadas a mano, casi seguro. Solo propone: `link` las enlaza. */
  noted(workspaceId: Id): Promise<NotedDate[]>;
}

/** Una fecha pendiente y el movimiento que parece cumplirla. */
export interface NotedDate extends OccurrenceRef {
  transaction: Pick<Transaction, 'id' | 'date' | 'amountMinor' | 'description'>;
}

/** De qué fijo habla una entrada, cuánto es y cada cuánto: para decirlo sin ir a buscarlo. */
const which = (s: Pick<Schedule, 'description' | 'amountMinor' | 'rule'>) => ({ description: s.description, amountMinor: s.amountMinor, rule: s.rule });

/** Lo que cambió el fijo entero, y qué se dice al deshacerlo. */
const UNDO_WHOLE: Record<string, { action: 'end' | 'pause'; message: string }> = {
  'audit.schedule.create': { action: 'end', message: 'audit.schedule.undo_create' },
  'audit.subscription.create': { action: 'end', message: 'audit.schedule.undo_create' },
  'audit.schedule.resume': { action: 'pause', message: 'audit.schedule.undo_resume' },
  'audit.schedule.reopen': { action: 'end', message: 'audit.schedule.undo_reopen' },
  'audit.subscription.resume': { action: 'end', message: 'audit.schedule.undo_reopen' },
};
const UNDOABLE = [...['post', 'auto', 'post_many', 'link', 'skip', 'skip_many'].map((verb) => `audit.schedule.${verb}`), 'audit.statement.record'];
const MAX_DISMISSED = 200;
/** Más atrás no se busca si algo atrasado ya se anotó. */
const NOTED_DAYS = 120;

// ── Estado del espacio (lo comparten la agenda, runDue y la proyección) ──────────────

export interface UpcomingState {
  today: IsoDate;
  ws: WorkspaceContext;
  schedules: Schedule[];
  rows: ReadonlyMap<Id, OccurrenceRows>;
  debts: ReadonlyMap<Id, DebtSummary>;
  /** Por dentro, las que llevan facturas: cada una vence cuando dice ella, no su libreta. */
  ledgers: ReadonlyMap<Id, DebtLedger>;
  closed: IsoDate | null;
}

export async function loadUpcoming(tx: SqlExecutor, workspaceId: Id, today: IsoDate, opts: { includeEnded?: boolean } = {}): Promise<UpcomingState> {
  const ws = await loadWorkspaceContext(tx, workspaceId);
  const debts = await loadDebts(tx, { workspaceId, includeSettled: true });
  // Solo factura quien tiene clientes que deben: los demás no pagan otro viaje.
  const invoiced = debts.some((d) => d.side === 'owed' && d.contactId !== null && d.settledAt === null && d.balanceMinor > 0);
  return {
    today,
    ws,
    schedules: await loadSchedules(tx, workspaceId, { includeEnded: opts.includeEnded ?? false }),
    rows: await loadOccurrences(tx, { workspaceId }),
    debts: new Map(debts.map((d) => [d.id, d])),
    ledgers: invoiced ? await loadLedgers(tx, { workspaceId }, { withInvoices: true, open: true }) : new Map(),
    closed: ws.closedThrough,
  };
}

/** Lo que le pasó a cada fecha de un fijo después de una acción, en orden. La clave es `fijo/fecha`. */
async function sinceAction(tx: SqlExecutor, workspaceId: Id, actionId: Id) {
  const rows = await tx.all<{ entity_id: Id; path: string; old_value: string | null; new_value: string | null; message: string; reverts: Id | null }>(
    `SELECT c.entity_id, c.path, c.old_value, c.new_value, a.message, a.params ->> '$.reverts' AS reverts
     FROM audit_chain k JOIN audit_log a ON a.id = k.action_id JOIN audit_log_changes c ON c.action_id = a.id
     WHERE k.scope = :ws AND k.pos > (SELECT pos FROM audit_chain WHERE action_id = :action) AND c.path LIKE 'occurrence:%'
     ORDER BY k.pos, c.ord`,
    { ws: workspaceId, action: actionId },
  );
  const read = (json: string | null): unknown => (json === null ? null : JSON.parse(json));
  const out = new Map<string, Array<{ old: unknown; new: unknown; message: string; reverts: Id | null }>>();
  for (const r of rows) {
    const key = `${r.entity_id}/${r.path.slice('occurrence:'.length)}`;
    out.set(key, [...(out.get(key) ?? []), { old: read(r.old_value), new: read(r.new_value), message: r.message, reverts: r.reverts }]);
  }
  return out;
}

/** Lo que impide registrar el fijo tal como está, con independencia de la fecha. */
function issueOf(st: UpcomingState, s: Schedule): ErrorCode | null {
  if (st.ws.workspace.archived_at !== null) return 'workspace_archived';
  for (const id of [s.accountId, s.toAccountId]) {
    if (id !== null && st.ws.accounts.get(id)?.archived_at !== null) return 'account_archived';
  }
  for (const [fieldId, v] of Object.entries(s.values)) {
    if (st.ws.fields.get(fieldId)?.deactivated_at !== null) return 'field_inactive';
    if (v.type === 'list' && st.ws.options.get(v.optionId)?.deactivated_at !== null) return 'option_inactive';
  }
  if (s.debtId !== null && st.debts.get(s.debtId)?.settledAt !== null) return 'debt_settled';
  return null;
}

function reasonOf(st: UpcomingState, s: Schedule, o: RuleOccurrence, row: OccurrenceRow | undefined): AgendaReason | null {
  // Antes que nada: en pausa no se paga ni resta, aunque además su mes esté cerrado o su cuenta archivada.
  if (s.pausedAt !== null) return 'paused';
  const issue = issueOf(st, s);
  if (issue !== null) return issue;
  if (st.closed !== null && o.date <= st.closed) return 'period_closed';
  if (s.amountIsEstimate) return 'estimate';
  if (s.mode === 'confirm') return 'confirm';
  const debt = s.debtId === null ? undefined : st.debts.get(s.debtId);
  if (debt && o.date <= st.today && debt.chargedMinor > 0 && debt.balanceMinor < s.amountMinor) return 'debt_overpaid';
  if (row?.status === 'pending') return 'held';
  return null;
}

/** De quién es, para ponerle cara: el contacto de su deuda, o que es de un san. */
function whose(st: UpcomingState, it: { debtId: Id | null; accountId: Id | null; toAccountId: Id | null }): Pick<AgendaItem, 'contactId' | 'san'> {
  const contactId = it.debtId === null ? null : (st.debts.get(it.debtId)?.contactId ?? null);
  const san = [it.accountId, it.toAccountId].some((id) => id !== null && st.ws.accounts.get(id)?.held_for === 'san');
  return { ...(contactId === null ? {} : { contactId }), ...(san ? { san } : {}) };
}

const stateOf = (date: IsoDate, today: IsoDate): AgendaItem['state'] => (date < today ? 'overdue' : date === today ? 'today' : 'upcoming');

const byDate = (a: ScheduleAgendaItem, b: ScheduleAgendaItem): number =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0;

/**
 * Fechas de fijos sin resolver hasta `to`, con todas las atrasadas. Un fijo que paga una deuda deja de proyectarse
 * en cuanto lo proyectado la cubre: nadie sigue pagando un préstamo ya saldado.
 */
export function scheduleItems(st: UpcomingState, to: IsoDate): ScheduleAgendaItem[] {
  const items = st.schedules.flatMap((s) => {
    const rows = rowsOf(st.rows, s.id);
    return openOccurrences(s, rows, to).map((o): ScheduleAgendaItem => ({
      key: `s:${s.id}:${o.dueDate}`,
      source: 'schedule',
      date: o.date,
      dueDate: o.dueDate,
      description: s.description,
      kind: s.kind,
      amountMinor: s.amountMinor,
      amountIsEstimate: s.amountIsEstimate,
      accountId: s.accountId,
      toAccountId: s.toAccountId,
      scheduleId: s.id,
      debtId: s.debtId,
      transactionId: null,
      mode: s.mode,
      state: stateOf(o.date, st.today),
      reason: reasonOf(st, s, o, rows.get(o.dueDate)),
      values: s.values,
      ...whose(st, s),
    }));
  });
  items.sort(byDate);
  const left = new Map<Id, Minor>();
  return items.filter((it) => {
    if (it.debtId === null) return true;
    const debt = st.debts.get(it.debtId);
    if (!debt || debt.chargedMinor === 0) return true; // sin cargos anotados no se sabe cuánto falta
    const remaining = left.get(debt.id) ?? debt.balanceMinor;
    if (it.date > st.today && remaining <= 0) return false;
    left.set(debt.id, remaining - it.amountMinor);
    return true;
  });
}

/** Lo que vence de una deuda: cada factura en su fecha y lo demás en la de la deuda. Sin fecha no vence. */
function dueParts(st: UpcomingState, d: DebtSummary): Array<{ date: IsoDate; amountMinor: Minor; invoice?: { id: Id; number: number } }> {
  const ledger = st.ledgers.get(d.id);
  if (ledger === undefined) return d.dueDate === null ? [] : [{ date: d.dueDate, amountMinor: d.balanceMinor }];
  const parts: ReturnType<typeof dueParts> = [];
  let rest: Minor = 0;
  for (const c of ledger.charges) {
    const amountMinor = ledger.settlement.pending.get(c.id) ?? 0;
    if (amountMinor === 0) continue;
    if (c.invoiceId === null) rest = Money.add(rest, amountMinor);
    else if (c.dueDate !== null) parts.push({ date: c.dueDate, amountMinor, invoice: { id: c.invoiceId, number: c.invoiceNumber ?? 0 } });
  }
  if (rest > 0 && d.dueDate !== null) parts.push({ date: d.dueDate, amountMinor: rest });
  return parts.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Deudas y facturas abiertas que vencen hasta `to`: solo lo que los fijos de esa deuda no llegan a cubrir para esa fecha. */
export function debtItems(st: UpcomingState, scheduled: readonly ScheduleAgendaItem[], to: IsoDate): ScheduleAgendaItem[] {
  const out: ScheduleAgendaItem[] = [];
  for (const d of st.debts.values()) {
    if (d.settledAt !== null || d.balanceMinor <= 0) continue;
    // En pausa no se paga: no cubre nada, y la deuda sigue pidiéndose.
    const planned = scheduled.filter((it) => it.debtId === d.id && it.reason !== 'paused');
    let used: Minor = 0;
    for (const part of dueParts(st, d)) {
      if (part.date > to) break;
      const limit = part.date > st.today ? part.date : st.today;
      const covered = Math.min(part.amountMinor, Math.max(0, planned.reduce((sum, it) => (it.date <= limit ? sum + it.amountMinor : sum), 0) - used));
      used += covered;
      if (covered === part.amountMinor) continue;
      out.push({
        key: part.invoice === undefined ? `d:${d.id}` : `i:${part.invoice.id}`,
        source: part.invoice === undefined ? 'debt' : 'invoice',
        date: part.date,
        dueDate: part.date,
        description: d.name,
        kind: debtMovementKind(d.side, 'payment'),
        amountMinor: part.amountMinor - covered,
        amountIsEstimate: false,
        accountId: null,
        toAccountId: null,
        scheduleId: null,
        debtId: d.id,
        ...(d.contactId === null ? {} : { contactId: d.contactId }),
        ...(part.invoice === undefined ? {} : { invoice: part.invoice }),
        transactionId: null,
        mode: null,
        state: stateOf(part.date, st.today),
        reason: 'confirm',
      });
    }
  }
  return out;
}

type FutureRow = {
  id: string;
  kind: string;
  direction: string;
  account_id: string;
  amount_minor: number;
  date: string;
  description: string;
  to_account_id: string | null;
  schedule_id: string | null;
  due_date: string | null;
  debt_id: string | null;
};

/** Movimientos activos ya anotados con fecha posterior a hoy. Una transferencia es una línea, y una compra dividida también. */
export async function futureMovementItems(tx: SqlExecutor, st: UpcomingState, range: { from: IsoDate; to: IsoDate }): Promise<ScheduleAgendaItem[]> {
  const from = range.from > st.today ? range.from : addDays(st.today, 1);
  if (from > range.to) return [];
  const rows = await tx.all<FutureRow>(
    `SELECT t.id, t.kind, t.direction, t.account_id, ${receiptMinorSql('t')} AS amount_minor, t.date, t.description, t2.account_id AS to_account_id,
       o.schedule_id, o.due_date, e.debt_id
     FROM transactions t
     LEFT JOIN transactions t2 ON t2.transfer_group_id = t.transfer_group_id AND t2.id <> t.id
     LEFT JOIN schedule_occurrences o ON o.transaction_id = t.id
     LEFT JOIN debt_entries e ON e.transaction_id = t.id AND e.voided_at IS NULL
     WHERE t.workspace_id = ? AND t.date BETWEEN ? AND ? AND t.status = 'active'
       AND NOT (t.kind = 'transfer' AND t.direction = 'in') AND ${receiptHeadSql('t')}`,
    [st.ws.workspace.id, from, range.to],
  );
  return rows.map((r) => ({
    key: `t:${r.id}`,
    source: 'transaction',
    date: r.date,
    dueDate: r.due_date ?? r.date,
    description: r.description,
    // Un saldo inicial con fecha futura también mueve el saldo ese día.
    kind: r.kind === 'transfer' ? 'transfer' : r.direction === 'in' ? 'income' : 'expense',
    amountMinor: Number(r.amount_minor),
    amountIsEstimate: false,
    accountId: r.account_id,
    toAccountId: r.to_account_id,
    scheduleId: r.schedule_id,
    debtId: r.debt_id,
    transactionId: r.id,
    mode: null,
    state: 'upcoming',
    reason: null,
    ...whose(st, { debtId: r.debt_id, accountId: r.account_id, toAccountId: r.to_account_id }),
  }));
}

type SettledRow = Omit<FutureRow, 'direction' | 'due_date'> & { contact_id: string | null; san: number };

/** Lo ya resuelto entre dos fechas: lo que cumplió un fijo, abonó una deuda o pagó una tarjeta. Lo demás se anotó sin esperarlo. */
async function settledItems(tx: SqlExecutor, workspaceId: Id, range: { from: IsoDate; to: IsoDate }): Promise<SettledItem[]> {
  const rows = await tx.all<SettledRow>(
    `SELECT t.id, t.kind, t.account_id, ${receiptMinorSql('t')} AS amount_minor, t.date, t.description, t2.account_id AS to_account_id,
       MIN(o.schedule_id) AS schedule_id, MIN(e.debt_id) AS debt_id, MIN(d.contact_option_id) AS contact_id,
       COALESCE(a.held_for = 'san', 0) + COALESCE(a2.held_for = 'san', 0) AS san
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     LEFT JOIN transactions t2 ON t2.transfer_group_id = t.transfer_group_id AND t2.id <> t.id
     LEFT JOIN accounts a2 ON a2.id = t2.account_id
     LEFT JOIN schedule_occurrences o ON o.transaction_id = t.id
     LEFT JOIN debt_entries e ON e.transaction_id = t.id AND e.voided_at IS NULL AND e.kind = 'payment'
     LEFT JOIN debts d ON d.id = e.debt_id
     WHERE t.workspace_id = ? AND t.date BETWEEN ? AND ? AND t.status = 'active'
       AND NOT (t.kind = 'transfer' AND t.direction = 'in') AND ${receiptHeadSql('t')}
       AND (o.schedule_id IS NOT NULL OR e.debt_id IS NOT NULL OR a2.type = 'card')
     GROUP BY t.id
     ORDER BY t.date DESC, t.seq DESC`,
    [workspaceId, range.from, range.to],
  );
  return rows.map((r) => ({
    date: r.date,
    description: r.description,
    kind: r.kind as SettledItem['kind'],
    amountMinor: Number(r.amount_minor),
    accountId: r.account_id,
    toAccountId: r.to_account_id,
    scheduleId: r.schedule_id,
    debtId: r.debt_id,
    ...(r.contact_id === null ? {} : { contactId: r.contact_id }),
    ...(Number(r.san) > 0 ? { san: true as const } : {}),
    transactionId: r.id,
  }));
}

/** Todo lo que viene hasta `to`, con lo atrasado delante. */
export async function agendaItems(tx: SqlExecutor, st: UpcomingState, range: { from: IsoDate; to: IsoDate }): Promise<ScheduleAgendaItem[]> {
  const { from, to } = range;
  const { today } = st;
  // Lo que cubren los fijos de una deuda se mira hasta hoy aunque la ventana sea anterior.
  const scheduled = scheduleItems(st, to > today ? to : today);
  const withOverdue = from <= today && today <= to;
  const inWindow = (it: ScheduleAgendaItem) => it.date <= to && (it.date >= from || (withOverdue && it.state === 'overdue'));
  const items = [...scheduled, ...debtItems(st, scheduled, to)].filter(inWindow);
  items.push(...(await futureMovementItems(tx, st, range)));
  const bonus = await bonusItem(tx, st, to);
  items.push(...[...(await cardItems(tx, st, [...scheduled, ...items.filter((it) => it.source === 'transaction')], to)), ...(bonus === null ? [] : [bonus])].filter(inWindow));
  return items.sort(byDate);
}

// ── Vista de un fijo ─────────────────────────────────────────────────────────────────

export function toView(st: UpcomingState, s: Schedule): ScheduleView {
  const rows = rowsOf(st.rows, s.id);
  const next = nextOpen(s, rows, st.today);
  const overdueCount = openOccurrences(s, rows, addDays(st.today, -1)).length;
  const status: ScheduleStatus =
    s.endedAt !== null ? 'ended' : s.pausedAt !== null ? 'paused' : next === null && overdueCount === 0 ? 'finished' : 'active';
  return {
    ...s,
    status,
    next,
    overdueCount,
    ...equivalents([s]),
    issue: status === 'ended' || status === 'finished' ? null : issueOf(st, s),
  };
}

// ── Validar un fijo ──────────────────────────────────────────────────────────────────

function normalizeRule(input: ScheduleRuleInput): ScheduleRule {
  const rule: ScheduleRule = {
    freq: input.freq,
    every: input.every ?? 1,
    days: input.days ?? null,
    weekend: input.weekend ?? 'keep',
    startDate: input.startDate,
    endDate: input.endDate ?? null,
    maxTimes: input.maxTimes ?? null,
  };
  assertDate(rule.startDate, { field: 'startDate' });
  if (rule.endDate !== null) assertDate(rule.endDate, { field: 'endDate' });
  assertRule(rule);
  // Los días quedan escritos: cambiar luego startDate no los mueve sin querer.
  return { ...rule, days: rule.freq === 'week' || rule.freq === 'month' ? ruleDays(rule) : null };
}
/** La regla que queda al cambiarla, y las fechas que ya cubre lo resuelto con la vieja. La misma para guardar y para probar. */
export function patchRule(prev: ScheduleRule, patch: Partial<ScheduleRule>, rows: OccurrenceRows, today: IsoDate): { rule: ScheduleRule; covered: IsoDate[] } {
  const freqChanged = patch.freq !== undefined && patch.freq !== prev.freq;
  const wanted = normalizeRule({ ...prev, ...(freqChanged ? { days: null } : {}), ...patch });
  const resolved = new Set([...rows].filter(([, r]) => r.status !== 'pending').map(([due]) => due));
  const next = rebaseRule(prev, wanted, resolved, today);
  assertRule(next.rule);
  return next;
}
function assertRule(rule: ScheduleRule): void {
  const field = invalidRuleField(rule);
  if (field !== null) throw new DomainError('schedule_invalid', { field });
}

/** Comprobaciones duras de un fijo. Lo que ya tenía y no cambia se respeta (cuenta archivada, opción inactiva). */
async function assertSchedule(tx: SqlExecutor, ws: WorkspaceContext, next: Schedule, prev: Schedule | null): Promise<void> {
  if (ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId: ws.workspace.id });
  if (!['income', 'expense', 'transfer'].includes(next.kind)) throw new DomainError('schedule_invalid', { field: 'kind' });
  if (!['auto', 'confirm'].includes(next.mode)) throw new DomainError('schedule_invalid', { field: 'mode' });
  if (!Money.isValidAmount(next.amountMinor) || next.amountMinor === 0) throw new DomainError('invalid_amount', { amount: next.amountMinor });
  if (next.kind === 'transfer') {
    if (next.toAccountId === null) throw new DomainError('transfer_requires_both_sides', { field: 'toAccountId' });
    if (next.toAccountId === next.accountId) throw new DomainError('transfer_same_account', { accountId: next.accountId });
  }
  const accounts = [next.accountId, ...(next.toAccountId === null ? [] : [next.toAccountId])];
  await resolveForeignAccounts(tx, ws, accounts);
  const kept = new Set([prev?.accountId, prev?.toAccountId]);
  for (const accountId of accounts) {
    assertLeg(
      ws,
      {
        accountId,
        kind: next.kind,
        direction: next.kind === 'income' ? 'in' : 'out',
        amountMinor: next.amountMinor,
        date: next.rule.startDate,
        description: next.description,
        notes: next.notes,
        values: next.values,
      },
      { isNew: !kept.has(accountId), previousValues: prev?.values ?? {} },
    );
  }
  if (next.debtId !== null) {
    const debt = await requireDebt(tx, next.debtId);
    if (debt.workspaceId !== next.workspaceId) throw new DomainError('workspace_mismatch', { debtId: debt.id });
    const expected = debtMovementKind(debt.side, 'payment');
    if (next.kind !== expected) throw new DomainError('debt_side_mismatch', { debtId: debt.id, expected, kind: next.kind });
    if (debt.settledAt !== null && prev?.debtId !== next.debtId) throw new DomainError('debt_settled', { debtId: debt.id });
  }
}

async function writeValues(ctx: UowCtx, id: Id, before: FieldValues, after: FieldValues): Promise<void> {
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((f) => !fieldValueEquals(before[f], after[f]));
  if (changed.length === 0) return;
  await ctx.tx.run(`DELETE FROM schedule_field_values WHERE schedule_id = ? AND field_id IN (${marks(changed.length)})`, [id, ...changed]);
  const rows = changed.flatMap((fieldId) => {
    const v = after[fieldId];
    if (v === undefined) return [];
    const { transaction_id, ...cols } = fieldValueToRecord(id, fieldId, v);
    return [recordValues('schedule_field_values', { schedule_id: transaction_id, ...cols })];
  });
  if (rows.length > 0) await ctx.tx.runMany(insertSql('schedule_field_values'), rows);
  ctx.touch('schedule_field_values');
}

/** Lo que cambió, para el historial. La regla va entera: la interfaz la describe con describeRule. */
function diffSchedule(a: Schedule, b: Schedule): AuditRecordInput['changes'] {
  const lines: AuditRecordInput['changes'] = [];
  const push = (path: string, old: unknown, next: unknown) => {
    if (JSON.stringify(old) !== JSON.stringify(next)) lines.push({ entityId: a.id, path, old, new: next });
  };
  push('kind', a.kind, b.kind);
  push('account_id', a.accountId, b.accountId);
  push('to_account_id', a.toAccountId, b.toAccountId);
  push('amount_minor', a.amountMinor, b.amountMinor);
  push('amount_is_estimate', a.amountIsEstimate, b.amountIsEstimate);
  push('description', a.description, b.description);
  push('notes', a.notes, b.notes);
  push('debt_id', a.debtId, b.debtId);
  push('mode', a.mode, b.mode);
  push('rule', a.rule, b.rule);
  for (const f of [...new Set([...Object.keys(a.values), ...Object.keys(b.values)])].sort()) {
    if (!fieldValueEquals(a.values[f], b.values[f])) lines.push({ entityId: a.id, path: `field:${f}`, old: a.values[f] ?? null, new: b.values[f] ?? null });
  }
  return lines;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// ── Registrar ────────────────────────────────────────────────────────────────────────

export interface PostPlan {
  schedule: Schedule;
  dueDate: IsoDate;
  draft: TxDraft | TransferDraft;
  principalMinor: Minor | null;
  previous: string | null;
}

/** La fecha existe en el fijo y sigue sin registrar. `reopened`: su movimiento se anuló y se registra de nuevo. */
function requireOccurrence(st: UpcomingState, ref: OccurrenceRef, reopened = false): { schedule: Schedule; occurrence: RuleOccurrence; row: OccurrenceRow | undefined } {
  const schedule = st.schedules.find((s) => s.id === ref.scheduleId);
  if (!schedule) throw new DomainError('not_found', { entity: 'schedule', id: ref.scheduleId });
  assertDate(ref.dueDate, { field: 'dueDate' });
  const row = rowsOf(st.rows, schedule.id).get(ref.dueDate);
  if (row?.status === 'posted' && !reopened) throw new DomainError('occurrence_resolved', { ...pick(ref), transactionId: row.transactionId });
  if (schedule.endedAt !== null) throw new DomainError('schedule_ended', { scheduleId: schedule.id });
  const occurrence = occurrenceOn(schedule.rule, ref.dueDate);
  if (occurrence === null) throw new DomainError('occurrence_not_due', pick(ref));
  return { schedule, occurrence, row };
}
const pick = (ref: OccurrenceRef): { scheduleId: Id; dueDate: IsoDate } => ({ scheduleId: ref.scheduleId, dueDate: ref.dueDate });

/** ¿Consta como registrada, pero con un movimiento que se anuló? */
async function postedThenVoided(tx: SqlExecutor, st: UpcomingState, ref: OccurrenceRef): Promise<boolean> {
  const row = rowsOf(st.rows, ref.scheduleId).get(ref.dueDate);
  if (row?.status !== 'posted') return false;
  return (await tx.get<{ status: string }>('SELECT status FROM transactions WHERE id = ?', [row.transactionId]))?.status === 'voided';
}

/** Comprueba una fecha y arma su movimiento, sin escribir. Todo lo previsible sale aquí como DomainError. */
export async function planPost(tx: SqlExecutor, st: UpcomingState, ref: OccurrenceRef & PostOverrides): Promise<PostPlan> {
  const { schedule: s, occurrence, row } = requireOccurrence(st, ref, await postedThenVoided(tx, st, ref));
  const values = { ...s.values } as Record<Id, FieldValue | null>;
  for (const [fieldId, v] of Object.entries(normalizeValues(ref.values))) values[fieldId] = v;
  const common = {
    amountMinor: ref.amountMinor ?? s.amountMinor,
    date: ref.date ?? occurrence.date,
    description: ref.description ?? s.description,
    notes: ref.notes ?? s.notes,
    values: presentValues(values),
  };
  const accountId = ref.accountId ?? s.accountId;
  if (s.kind === 'transfer' && ref.taxes !== undefined && ref.taxes.length > 0) throw taxRejected('movement', pick(ref));
  const draft: TxDraft | TransferDraft =
    s.kind === 'transfer'
      ? { fromAccountId: accountId, toAccountId: ref.toAccountId ?? (s.toAccountId as Id), ...common }
      : { accountId, kind: s.kind, ...common, ...(ref.taxes === undefined ? {} : { taxes: ref.taxes }) };
  const legs = draftLegs(draft);
  await resolveForeignAccounts(tx, st.ws, legs.map((l) => l.accountId));
  if (legs.length === 2 && legs[0]!.accountId === legs[1]!.accountId) throw new DomainError('transfer_same_account', { accountId });
  assertValues(st.ws, values);
  for (const leg of legs) assertLeg(st.ws, leg, { isNew: true });
  if (st.closed !== null && common.date <= st.closed) throw new DomainError('period_closed', { throughDate: st.closed, date: common.date });
  let principalMinor: Minor | null = null;
  if (s.debtId !== null) {
    if (st.debts.get(s.debtId)?.settledAt !== null) throw new DomainError('debt_settled', { debtId: s.debtId });
    if (common.amountMinor > 0) principalMinor = principalToStore(common.amountMinor, ref.principalMinor);
  }
  return { schedule: s, dueDate: ref.dueDate, draft, principalMinor, previous: row?.transactionId ?? row?.status ?? null };
}

/** Tras abonar: avisa si se pagó de más y dice si con esto quedó en cero. */
async function afterPayment(ctx: UowCtx, st: UpcomingState, debtId: Id): Promise<void> {
  const after = await requireDebt(ctx.tx, debtId);
  warnOverpaid(ctx, after);
  const before = st.debts.get(debtId);
  if (before !== undefined) await noteDebtCleared(ctx, after, before);
}

/**
 * Los impuestos que no se dijeron: los que llevó este fijo la última vez que se registró (también si fue ninguno) y,
 * la primera vez, los que le tocarían a un movimiento igual. Siempre con la tasa de su fecha y calculados sobre lo que
 * se paga ahora. Lo que abona una deuda no lleva: los llevó la compra. Sin impuestos en el espacio no hay viaje.
 */
async function withTaxes(tx: SqlExecutor, ws: WorkspaceContext, plans: readonly PostPlan[]): Promise<Array<TxDraft | TransferDraft>> {
  const drafts = plans.map((p) => p.draft);
  const asking = plans.flatMap((p, i) => ('accountId' in p.draft && p.draft.taxes === undefined && p.schedule.debtId === null && p.draft.amountMinor > 0 ? [{ i, draft: p.draft, s: p.schedule }] : []));
  if (ws.taxes.size === 0 || asking.length === 0) return drafts;
  const rows = await tx.all<{ schedule_id: Id; taxes: string }>(
    `SELECT s.value AS schedule_id, ${taxesJsonSql('t.id')} AS taxes FROM json_each(?) s JOIN transactions t ON t.id = (
       SELECT x.id FROM schedule_occurrences o JOIN transactions x ON x.id = o.transaction_id
       WHERE o.schedule_id = s.value AND x.status = 'active' AND x.kind IN ('income', 'expense') ORDER BY o.due_date DESC LIMIT 1)`,
    [JSON.stringify([...new Set(asking.map((a) => a.s.id))])],
  );
  const last = new Map(rows.map((r) => [r.schedule_id, parseTaxes(r.taxes).map((x) => x.taxId)]));
  const optionOf = (draft: TxDraft, role: 'category' | 'contact'): Id | null => {
    const v = Object.entries(draft.values ?? {}).find(([fieldId, x]) => x?.type === 'list' && ws.fields.get(fieldId)?.role === role)?.[1];
    return v?.type === 'list' ? v.optionId : null;
  };
  const first = asking.filter((a) => !last.has(a.s.id));
  const hints = first.map(({ draft }): TaxHint => ({
    direction: draft.kind === 'income' ? 'in' : 'out', date: draft.date, categoryOptionId: optionOf(draft, 'category'), contactId: optionOf(draft, 'contact'),
  }));
  const usual = await defaultTaxes(tx, ws.taxes, ws.workspace.id, hints);
  for (const { i, draft, s } of asking) {
    const direction = draft.kind === 'income' ? 'in' : 'out';
    const ids = (last.get(s.id) ?? []).flatMap((id) => taxInForce(ws.taxes, id, draft.date) ?? []);
    const mine = ids.filter((id) => ['both', direction].includes(ws.taxes.get(id)!.appliesTo)).map((taxId) => ({ taxId }));
    const taxes = last.has(s.id) ? mine : usual[first.findIndex((f) => f.i === i)]!;
    if (taxes.length > 0) drafts[i] = { ...draft, taxes };
  }
  return drafts;
}

/** Anota lo planeado: movimientos, estado de cada fecha y abonos a deudas. Sin historial: lo escribe quien llama. */
export async function writePosts(ctx: UowCtx, st: UpcomingState, plans: readonly PostPlan[]): Promise<{ posted: PostedOccurrence[]; changes: AuditRecordInput['changes'] }> {
  const inserted = await insertMovements(ctx, st.ws, await withTaxes(ctx.tx, st.ws, plans));
  const posted = plans.map((p, i) => ({ scheduleId: p.schedule.id, dueDate: p.dueDate, transaction: inserted.items[i]![0]! }));
  await writeOccurrences(ctx, posted.map((p) => ({ scheduleId: p.scheduleId, dueDate: p.dueDate, status: 'posted', transactionId: p.transaction.id })));
  const entries = plans.flatMap((p, i): NewDebtEntry[] => {
    const t = posted[i]!.transaction;
    if (p.schedule.debtId === null || t.amountMinor === 0) return []; // un mes en cero no abona nada
    return [{ debtId: p.schedule.debtId, kind: 'payment', amountMinor: p.principalMinor, date: t.date, note: '', transactionId: t.id }];
  });
  const debts = await insertDebtEntries(ctx, entries);
  for (const debtId of new Set(entries.map((e) => e.debtId))) await afterPayment(ctx, st, debtId);
  return {
    posted,
    changes: [...inserted.changes, ...plans.map((p, i) => occurrenceLine({ scheduleId: p.schedule.id, dueDate: p.dueDate }, p.previous, posted[i]!.transaction.id)), ...debts.changes],
  };
}

// ── Enlazar con lo ya anotado ────────────────────────────────────────────────────────

/** El movimiento tal como se compara con un fijo. En transferencias manda el lado de salida. */
function asMatchable(l: Loaded): { head: Transaction; movement: MatchableMovement } {
  const head = l.other !== null && l.tx.direction === 'in' ? l.other.tx : l.tx;
  const other = l.other === null ? null : head === l.tx ? l.other.tx : l.tx;
  const { accountId, amountMinor, date, description } = head;
  return { head, movement: { kind: head.kind as ScheduleKind, accountId, toAccountId: other?.accountId ?? null, amountMinor, date, description } };
}
const isDivided = (l: Loaded): boolean => l.receipt !== null && livePartsOf(l.receipt.members).length > 1;

async function linkedDate(tx: SqlExecutor, transactionId: Id): Promise<OccurrenceRef | null> {
  const row = await tx.get<{ schedule_id: string; due_date: string }>('SELECT schedule_id, due_date FROM schedule_occurrences WHERE transaction_id = ?', [transactionId]);
  return row ? { scheduleId: row.schedule_id, dueDate: row.due_date } : null;
}

async function linkOne(ctx: UowCtx, st: UpcomingState, ref: OccurrenceRef, transactionId: Id, principal: Minor | undefined): Promise<{ schedule: Schedule; head: Transaction; changes: AuditRecordInput['changes'] } | Transaction> {
  if (st.ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId: st.ws.workspace.id });
  const loaded = await loadOne(ctx.tx, transactionId);
  const { head, movement } = asMatchable(loaded);
  if (head.workspaceId !== st.ws.workspace.id) throw new DomainError('workspace_mismatch', { transactionId });
  if (head.status !== 'active') throw new DomainError('already_voided', { id: transactionId });
  const has = await linkedDate(ctx.tx, head.id);
  if (has !== null && has.scheduleId === ref.scheduleId && has.dueDate === ref.dueDate) return head;
  const { schedule: s, occurrence, row } = requireOccurrence(st, ref, await postedThenVoided(ctx.tx, st, ref));
  if (has !== null) throw new DomainError('occurrence_resolved', { ...has, transactionId: head.id });
  // Un fijo registrado no se divide (splits.ts), así que lo dividido tampoco se enlaza.
  if (isDivided(loaded)) throw new DomainError('split_mismatch', { reason: 'link', transactionId });
  const mismatch = scheduleMismatch(movement, { ...s, date: occurrence.date });
  if (mismatch !== null) throw new DomainError('link_mismatch', { ...pick(ref), transactionId: head.id, reason: mismatch });

  await writeOccurrences(ctx, [{ ...pick(ref), status: 'posted', transactionId: head.id }]);
  const changes: AuditRecordInput['changes'] = [
    occurrenceLine(ref, row?.transactionId ?? row?.status ?? null, head.id),
    // La misma línea vista desde el movimiento, para que salga en su historial.
    { entityId: head.id, path: 'schedule', old: null, new: pick(ref) },
  ];
  if (s.debtId !== null) {
    const entry = await ctx.tx.get<{ debt_id: string; kind: string }>('SELECT debt_id, kind FROM debt_entries WHERE transaction_id = ? AND voided_at IS NULL', [head.id]);
    if (entry !== undefined && (entry.debt_id !== s.debtId || entry.kind !== 'payment')) {
      throw new DomainError('debt_transaction_linked', { transactionId: head.id, debtId: entry.debt_id });
    }
    if (entry === undefined) {
      if (st.debts.get(s.debtId)?.settledAt !== null) throw new DomainError('debt_settled', { debtId: s.debtId });
      assertOpenDates(st.closed, [head.date]);
      const added = await insertDebtEntries(ctx, [
        { debtId: s.debtId, kind: 'payment', amountMinor: principalToStore(head.amountMinor, principal), date: head.date, note: '', transactionId: head.id },
      ]);
      changes.push(...added.changes);
      await afterPayment(ctx, st, s.debtId);
    }
  }
  return { schedule: s, head, changes };
}

/** Valida y escribe un fijo dentro de la transacción de quien llama. Sin historial: devuelve sus líneas. */
export async function insertSchedule(ctx: UowCtx, ws: WorkspaceContext, input: CreateScheduleInput): Promise<{ schedule: Schedule; changes: AuditRecordInput['changes'] }> {
  const now = ctx.clock.now().toISOString();
  const estimate = input.amountIsEstimate ?? false;
  const s: Schedule = {
    id: ctx.ids.next(),
    workspaceId: input.workspaceId,
    kind: input.kind,
    accountId: input.accountId,
    toAccountId: input.kind === 'transfer' ? (input.toAccountId ?? null) : null,
    amountMinor: input.amountMinor,
    amountIsEstimate: estimate,
    description: text(input.description),
    notes: text(input.notes),
    values: presentValues(normalizeValues(input.values)),
    debtId: input.debtId ?? null,
    rule: normalizeRule(input.rule),
    mode: estimate ? 'confirm' : (input.mode ?? 'confirm'),
    pausedAt: null,
    endedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await assertSchedule(ctx.tx, ws, s, null);
  assertBacklog(s, ctx.clock.today());
  await ctx.tx.run(insertSql('schedules'), recordValues('schedules', scheduleToRecord(s)));
  ctx.touch('schedules');
  await writeValues(ctx, s.id, {}, s.values);
  const { id, workspaceId: _ws, createdAt: _c, updatedAt: _u, pausedAt: _p, endedAt: _e, ...snapshot } = s;
  return { schedule: s, changes: [{ entityId: id, path: '*', new: snapshot }] };
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createSchedulesService(deps: CoreDeps): SchedulesService {
  const today = () => deps.clock.today();

  async function workspaceOf(id: Id): Promise<Id> {
    const r = await deps.driver.get<{ workspace_id: string }>('SELECT workspace_id FROM schedules WHERE id = ?', [id]);
    if (!r) throw new DomainError('not_found', { entity: 'schedule', id });
    return r.workspace_id;
  }
  const viewOf = async (tx: SqlExecutor, s: Pick<Schedule, 'id' | 'workspaceId'>): Promise<ScheduleView> => {
    const st = await loadUpcoming(tx, s.workspaceId, today(), { includeEnded: true });
    return toView(st, st.schedules.find((x) => x.id === s.id)!);
  };
  const record = (
    ctx: UowCtx,
    s: Pick<Schedule, 'id' | 'workspaceId' | 'accountId'>,
    entry: Pick<AuditRecordInput, 'action' | 'message' | 'params' | 'changes'>,
  ) =>
    ctx.audit.record(ctx.tx, {
      workspaceId: s.workspaceId,
      entityType: 'schedule',
      entityId: s.id,
      accountId: s.accountId,
      batchId: null,
      ...entry,
    });

  /** pause, resume y end: una marca, su acción y lo que haga falta de paso. Si ya está así, no hace nada. */
  async function mark(
    id: Id,
    verb: 'pause' | 'resume' | 'end' | 'reopen',
    apply: (ctx: UowCtx, s: Schedule, now: string) => Promise<{ column: 'paused_at' | 'ended_at'; value: string | null; params: Record<string, unknown>; lines?: AuditRecordInput['changes'] } | null>,
  ): Promise<Mutation<ScheduleView>> {
    const workspaceId = await workspaceOf(id);
    return mutate(deps, workspaceId, `schedules.${verb}`, async (ctx) => {
      const s = await requireSchedule(ctx.tx, id);
      const now = ctx.clock.now().toISOString();
      const change = await apply(ctx, s, now);
      if (change !== null) {
        const old = change.column === 'paused_at' ? s.pausedAt : s.endedAt;
        await ctx.tx.run(`UPDATE schedules SET ${change.column} = ?, updated_at = ? WHERE id = ?`, [change.value, now, id]);
        ctx.touch('schedules');
        const message = { pause: 'audit.schedule.pause', resume: 'audit.schedule.resume', end: 'audit.schedule.end', reopen: 'audit.schedule.reopen' }[verb];
        await record(ctx, s, {
          action: verb === 'reopen' ? 'resume' : verb,
          message,
          params: { ...which(s), ...change.params },
          changes: [{ entityId: id, path: change.column, old, new: change.value }, ...(change.lines ?? [])],
        });
      }
      return viewOf(ctx.tx, s);
    });
  }

  /** Deja el fijo como estaba antes de la acción, si desde entonces nadie lo pausó ni lo terminó. */
  async function undoWhole(ctx: UowCtx, past: PastAction, say: { action: 'end' | 'pause'; message: string }): Promise<BulkResult<OccurrenceRef>> {
    const s = await requireSchedule(ctx.tx, past.entityId as Id);
    const now = ctx.clock.now().toISOString();
    const created = say.message === 'audit.schedule.undo_create';
    const pausedAt = past.lines.find((l) => l.path === 'paused_at')?.old as string | undefined;
    const rows = rowsOf(await loadOccurrences(ctx.tx, { scheduleId: s.id }), s.id);
    // Recién creado y sin nada anotado queda como si no hubiera existido; con algo anotado, existió y solo termina.
    const unused = ![...rows.values()].some((r) => r.status === 'posted');
    const endedAt = created ? (unused ? endedBeforeStart(s) : undefined) : (past.lines.find((l) => l.path === 'ended_at')?.old as string | undefined);
    if (s.endedAt !== null || (pausedAt !== undefined && s.pausedAt !== null)) return { done: [], failed: [] };
    const [column, old, value] = pausedAt === undefined ? (['ended_at', s.endedAt, endedAt ?? now] as const) : (['paused_at', s.pausedAt, pausedAt] as const);
    await ctx.tx.run(`UPDATE schedules SET ${column} = ?, updated_at = ? WHERE id = ?`, [value, now, s.id]);
    ctx.touch('schedules');
    const changes: AuditRecordInput['changes'] = [{ entityId: s.id, path: column, old, new: value }];
    if (past.message.startsWith('audit.subscription.')) {
      const cancelledOn = (past.lines.find((l) => l.path === 'cancelled_on')?.old ?? null) as IsoDate | null;
      await ctx.tx.run(`UPDATE subscriptions SET ${created ? 'unmarked_at' : 'cancelled_on'} = ?, updated_at = ? WHERE schedule_id = ?`, [created ? now : cancelledOn, now, s.id]);
      ctx.touch('subscriptions');
      changes.push({ entityId: s.id, ...(created ? { path: 'subscription', old: true, new: false } : { path: 'cancelled_on', old: null, new: cancelledOn }) });
    }
    const done = past.lines
      .filter((l) => l.path.startsWith('occurrence:') && l.new === 'skipped')
      .map((l) => ({ scheduleId: s.id, dueDate: l.path.slice('occurrence:'.length) }))
      .filter((o) => rows.get(o.dueDate)?.status === 'skipped');
    await writeOccurrences(ctx, done.map((o) => ({ ...o, status: 'pending' })));
    await record(ctx, s, { ...say, params: { description: s.description }, changes: [...changes, ...done.map((o) => occurrenceLine(o, 'skipped', 'pending'))] });
    return { done, failed: [] };
  }

  async function postOne(ref: OccurrenceRef & PostOverrides, workspaceId: Id): Promise<Mutation<PostedOccurrence>> {
    return mutate(deps, workspaceId, 'schedules.post', async (ctx) => {
      const st = await loadUpcoming(ctx.tx, workspaceId, today(), { includeEnded: true });
      return postPlanned(ctx, st, await planPost(ctx.tx, st, ref), 'audit.schedule.post');
    });
  }
  async function postPlanned(ctx: UowCtx, st: UpcomingState, plan: PostPlan, message: 'audit.schedule.post' | 'audit.schedule.auto'): Promise<PostedOccurrence> {
    const { posted, changes } = await writePosts(ctx, st, [plan]);
    const t = posted[0]!.transaction;
    await record(ctx, { ...plan.schedule, accountId: t.accountId }, {
      action: 'post',
      message,
      params: { seq: t.seq, kind: t.kind, amountMinor: t.amountMinor, description: t.description, date: t.date, dueDate: plan.dueDate },
      changes,
    });
    return posted[0]!;
  }

  /** Un automático vencido. null si ya no toca: otra pestaña lo registró, o algo cambió desde que se miró. */
  async function postAuto(ref: OccurrenceRef, workspaceId: Id): Promise<PostedOccurrence | null> {
    const m = await mutate(deps, workspaceId, 'schedules.runDue', async (ctx) => {
      const st = await loadUpcoming(ctx.tx, workspaceId, today());
      const s = st.schedules.find((x) => x.id === ref.scheduleId);
      if (!s) return null;
      const rows = rowsOf(st.rows, s.id);
      const o = openOccurrences(s, rows, st.today).find((x) => x.dueDate === ref.dueDate);
      if (!o || rows.has(ref.dueDate) || reasonOf(st, s, o, undefined) !== null) return null;
      return postPlanned(ctx, st, await planPost(ctx.tx, st, ref), 'audit.schedule.auto');
    });
    return m.value;
  }

  /** Retiene fechas automáticas: a partir de aquí las decide la persona. */
  async function hold(workspaceId: Id, refs: readonly OccurrenceRef[]): Promise<void> {
    if (refs.length === 0) return;
    await mutate(deps, workspaceId, 'schedules.hold', async (ctx) => {
      const rows = await loadOccurrences(ctx.tx, { workspaceId });
      const free = refs.filter((r) => !rowsOf(rows, r.scheduleId).has(r.dueDate));
      await writeOccurrences(ctx, free.map((r) => ({ ...pick(r), status: 'pending' })));
    });
  }

  const dueItems = (tx: SqlExecutor, workspaceId: Id): Promise<{ st: UpcomingState; items: ScheduleAgendaItem[] }> =>
    loadUpcoming(tx, workspaceId, today()).then((st) => ({ st, items: scheduleItems(st, st.today) }));

  const isHeld = (st: UpcomingState, it: ScheduleAgendaItem): boolean => rowsOf(st.rows, it.scheduleId as Id).has(it.dueDate);

  return {
    async list(workspaceId, opts = {}) {
      return readTx(deps, async (tx) => {
        const st = await loadUpcoming(tx, workspaceId, today(), { includeEnded: opts.includeEnded ?? false });
        return st.schedules.filter((s) => !neverWas(s)).map((s) => toView(st, s));
      });
    },

    async get(id) {
      return readTx(deps, async (tx) => {
        const s = await requireSchedule(tx, id);
        const rows = await tx.all<{ due_date: string; status: string; transaction_id: string | null; amount_minor: number | null; date: string | null; tx_status: string | null }>(
          `SELECT o.due_date, o.status, o.transaction_id, t.amount_minor, t.date, t.status AS tx_status
           FROM schedule_occurrences o LEFT JOIN transactions t ON t.id = o.transaction_id
           WHERE o.schedule_id = ? AND o.status <> 'pending' ORDER BY o.due_date DESC`,
          [id],
        );
        return {
          ...(await viewOf(tx, s)),
          occurrences: rows.map((r) => ({
            scheduleId: id,
            dueDate: r.due_date,
            date: r.date ?? occurrenceOn(s.rule, r.due_date)?.date ?? r.due_date,
            status: r.status as Occurrence['status'],
            transactionId: r.transaction_id,
            amountMinor: r.amount_minor === null ? null : Number(r.amount_minor),
            voided: r.tx_status === 'voided',
          })),
        };
      });
    },

    async create(input) {
      return mutate(deps, input.workspaceId, 'schedules.create', async (ctx) => {
        const { schedule, changes } = await insertSchedule(ctx, await loadWorkspaceContext(ctx.tx, input.workspaceId), input);
        await record(ctx, schedule, {
          action: 'create',
          message: 'audit.schedule.create',
          params: { description: schedule.description, kind: schedule.kind, amountMinor: schedule.amountMinor },
          changes,
        });
        return viewOf(ctx.tx, schedule);
      });
    },

    async update(id, patch) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'schedules.update', async (ctx) => {
        const prev = await requireSchedule(ctx.tx, id);
        if (prev.endedAt !== null) throw new DomainError('schedule_ended', { scheduleId: id });
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        const rows = rowsOf(await loadOccurrences(ctx.tx, { scheduleId: id }), id);
        const kind = patch.kind ?? prev.kind;
        const estimate = patch.amountIsEstimate ?? prev.amountIsEstimate;
        const values = { ...prev.values } as Record<Id, FieldValue | null>;
        for (const [f, v] of Object.entries(normalizeValues(patch.values))) values[f] = v;
        let covered: IsoDate[] = [];
        let rule = prev.rule;
        if (patch.rule !== undefined) ({ rule, covered } = patchRule(prev.rule, patch.rule, rows, today()));
        const next: Schedule = {
          ...prev,
          kind,
          accountId: patch.accountId ?? prev.accountId,
          toAccountId: kind === 'transfer' ? (patch.toAccountId ?? prev.toAccountId) : null,
          amountMinor: patch.amountMinor ?? prev.amountMinor,
          amountIsEstimate: estimate,
          description: patch.description === undefined ? prev.description : text(patch.description),
          notes: patch.notes === undefined ? prev.notes : text(patch.notes),
          values: presentValues(values),
          debtId: patch.debtId === undefined ? prev.debtId : patch.debtId,
          rule,
          mode: estimate ? 'confirm' : (patch.mode ?? prev.mode),
        };
        await assertSchedule(ctx.tx, ws, next, prev);
        if (next.kind !== 'expense' && (await ctx.tx.get('SELECT 1 FROM subscriptions WHERE schedule_id = ? AND unmarked_at IS NULL', [id])) !== undefined) {
          throw new DomainError('schedule_invalid', { field: 'kind' });
        }
        const changes = diffSchedule(prev, next);
        if (changes.length === 0) return viewOf(ctx.tx, prev);
        const ruleChanged = changes.some((c) => c.path === 'rule');
        if (ruleChanged) assertBacklog(next, today());
        next.updatedAt = ctx.clock.now().toISOString();
        const r = scheduleToRecord(next);
        await ctx.tx.run(
          `UPDATE schedules SET kind = ?, account_id = ?, to_account_id = ?, amount_minor = ?, amount_is_estimate = ?, description = ?,
             notes = ?, debt_id = ?, freq = ?, every = ?, days = ?, weekend = ?, start_date = ?, end_date = ?, max_times = ?,
             mode = ?, updated_at = ? WHERE id = ?`,
          [
            r.kind, r.account_id, r.to_account_id, r.amount_minor, r.amount_is_estimate, r.description, r.notes, r.debt_id, r.freq, r.every,
            r.days, r.weekend, r.start_date, r.end_date, r.max_times, r.mode, r.updated_at, id,
          ],
        );
        ctx.touch('schedules');
        await writeValues(ctx, id, prev.values, next.values);
        await writeOccurrences(ctx, covered.map((dueDate) => ({ scheduleId: id, dueDate, status: 'skipped' })));
        changes.push(...covered.map((dueDate) => occurrenceLine({ scheduleId: id, dueDate }, rows.get(dueDate)?.status ?? null, 'skipped')));
        // Pasar a automático (o mover sus fechas) no registra de golpe lo que ya estaba atrasado: eso se pregunta.
        if (next.mode === 'auto' && (prev.mode !== 'auto' || ruleChanged)) {
          const known = rowsOf(await loadOccurrences(ctx.tx, { scheduleId: id }), id);
          const late = openOccurrences(next, known, addDays(today(), -1)).filter((o) => !known.has(o.dueDate));
          await writeOccurrences(ctx, late.map((o) => ({ scheduleId: id, dueDate: o.dueDate, status: 'pending' })));
        }
        await record(ctx, next, { action: 'edit', message: 'audit.schedule.edit', params: { description: next.description }, changes });
        return viewOf(ctx.tx, next);
      });
    },

    pause: (id) =>
      mark(id, 'pause', async (_ctx, s, now) => {
        if (s.endedAt !== null) throw new DomainError('schedule_ended', { scheduleId: id });
        return s.pausedAt !== null ? null : { column: 'paused_at', value: now, params: {} };
      }),

    resume: (id) =>
      mark(id, 'resume', async (ctx, s) => {
        if (s.endedAt !== null) throw new DomainError('schedule_ended', { scheduleId: id });
        if (s.pausedAt === null) return null;
        const lines = await skipIdleDates(ctx, s, localDay(s.pausedAt), today());
        return { column: 'paused_at', value: null, params: { skipped: lines.length }, lines };
      }),

    end: (id) =>
      mark(id, 'end', async (ctx, s, now) => {
        if (s.endedAt !== null) return null;
        const pending = openOccurrences(s, rowsOf(await loadOccurrences(ctx.tx, { scheduleId: id }), id), today()).length;
        return { column: 'ended_at', value: now, params: { pending } };
      }),

    reopen: (id) =>
      mark(id, 'reopen', async (ctx, s) => {
        if (s.endedAt === null) return null;
        const lines = await skipIdleDates(ctx, s, localDay(s.endedAt), today());
        return { column: 'ended_at', value: null, params: { skipped: lines.length }, lines };
      }),

    async agenda(workspaceId, range) {
      assertDate(range.from, { field: 'from' });
      assertDate(range.to, { field: 'to' });
      if (diffDays(range.from, range.to) > MAX_AGENDA_DAYS) throw new DomainError('invalid_date', { field: 'to', maxDays: MAX_AGENDA_DAYS });
      return readTx(deps, async (tx) => agendaItems(tx, await loadUpcoming(tx, workspaceId, today()), range));
    },

    async settled(workspaceId, range) {
      assertDate(range.from, { field: 'from' });
      assertDate(range.to, { field: 'to' });
      return readTx(deps, (tx) => settledItems(tx, workspaceId, range));
    },

    async post(scheduleId, dueDate, overrides = {}) {
      return postOne({ ...overrides, scheduleId, dueDate }, await workspaceOf(scheduleId));
    },

    async link(scheduleId, dueDate, transactionId, opts = {}) {
      const workspaceId = await workspaceOf(scheduleId);
      return mutate(deps, workspaceId, 'schedules.link', async (ctx) => {
        const st = await loadUpcoming(ctx.tx, workspaceId, today(), { includeEnded: true });
        const done = await linkOne(ctx, st, { scheduleId, dueDate }, transactionId, opts.principalMinor);
        if (!('head' in done)) return { scheduleId, dueDate, transaction: done }; // ya estaba
        const { schedule, head: t, changes } = done;
        await record(ctx, { ...schedule, accountId: t.accountId }, {
          action: 'edit',
          message: 'audit.schedule.link',
          params: { seq: t.seq, kind: t.kind, amountMinor: t.amountMinor, description: schedule.description, rule: schedule.rule, date: t.date, dueDate },
          changes,
        });
        return { scheduleId, dueDate, transaction: t };
      });
    },

    async linkCandidates(transactionId) {
      return readTx(deps, async (tx) => {
        const workspaceId = await workspaceOfTransaction(tx, transactionId);
        const loaded = await loadOne(tx, transactionId);
        const { head, movement } = asMatchable(loaded);
        if (head.status !== 'active' || head.kind === 'opening' || isDivided(loaded) || (await linkedDate(tx, head.id)) !== null) return [];
        const items = scheduleItems(await loadUpcoming(tx, workspaceId, today()), addDays(head.date, LINK_DAYS));
        return matchSchedules(movement, items as LinkableItem[]);
      });
    },

    async postMany(workspaceId, items) {
      return mutate(deps, workspaceId, 'schedules.postMany', async (ctx) => {
        const st = await loadUpcoming(ctx.tx, workspaceId, today(), { includeEnded: true });
        const plans: PostPlan[] = [];
        const failed: BulkResult<never>['failed'] = [];
        const seen = new Set<string>();
        for (const item of items) {
          try {
            const key = `${item.scheduleId}:${item.dueDate}`;
            if (seen.has(key)) throw new DomainError('occurrence_resolved', pick(item));
            plans.push(await planPost(ctx.tx, st, item));
            seen.add(key);
          } catch (error) {
            if (!isDomainError(error)) throw error;
            failed.push({ ...pick(item), reason: error.code });
          }
        }
        if (plans.length === 0) return { done: [], failed };
        const { posted, changes } = await writePosts(ctx, st, plans);
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'post',
          entityType: 'schedule',
          entityId: null,
          accountId: null,
          batchId: null,
          message: 'audit.schedule.post_many',
          params: { count: posted.length, sumMinor: posted.reduce((sum, p) => sum + p.transaction.amountMinor, 0) },
          changes,
        });
        return { done: posted, failed };
      });
    },

    async skip(scheduleId, dueDate) {
      const workspaceId = await workspaceOf(scheduleId);
      return mutate(deps, workspaceId, 'schedules.skip', async (ctx) => {
        const st = await loadUpcoming(ctx.tx, workspaceId, today(), { includeEnded: true });
        const { schedule, occurrence, row } = requireOccurrence(st, { scheduleId, dueDate });
        if (row?.status !== 'skipped') {
          await writeOccurrences(ctx, [{ scheduleId, dueDate, status: 'skipped' }]);
          await record(ctx, schedule, {
            action: 'skip',
            message: 'audit.schedule.skip',
            params: { ...which(schedule), dueDate },
            changes: [occurrenceLine({ scheduleId, dueDate }, row?.status ?? null, 'skipped')],
          });
        }
        return { scheduleId, ...occurrence, status: 'skipped', transactionId: null };
      });
    },

    async skipMany(workspaceId, items) {
      return mutate(deps, workspaceId, 'schedules.skipMany', async (ctx) => {
        const st = await loadUpcoming(ctx.tx, workspaceId, today(), { includeEnded: true });
        const done = new Map<string, OccurrenceRef>();
        const failed: BulkResult<never>['failed'] = [];
        const changes: AuditRecordInput['changes'] = [];
        for (const item of items) {
          try {
            const key = `${item.scheduleId}:${item.dueDate}`;
            const { row } = requireOccurrence(st, item);
            if (row?.status === 'skipped' || done.has(key)) continue;
            done.set(key, pick(item));
            changes.push(occurrenceLine(item, row?.status ?? null, 'skipped'));
          } catch (error) {
            if (!isDomainError(error)) throw error;
            failed.push({ ...pick(item), reason: error.code });
          }
        }
        if (done.size > 0) {
          await writeOccurrences(ctx, [...done.values()].map((r) => ({ ...r, status: 'skipped' })));
          await ctx.audit.record(ctx.tx, {
            workspaceId,
            action: 'skip',
            entityType: 'schedule',
            entityId: null,
            accountId: null,
            batchId: null,
            message: 'audit.schedule.skip_many',
            params: { count: done.size },
            changes,
          });
        }
        return { done: [...done.values()], failed };
      });
    },

    async unskip(scheduleId, dueDate) {
      const workspaceId = await workspaceOf(scheduleId);
      return mutate(deps, workspaceId, 'schedules.unskip', async (ctx) => {
        const st = await loadUpcoming(ctx.tx, workspaceId, today(), { includeEnded: true });
        const { schedule, occurrence, row } = requireOccurrence(st, { scheduleId, dueDate });
        if (row?.status === 'skipped') {
          await writeOccurrences(ctx, [{ scheduleId, dueDate, status: 'pending' }]);
          await record(ctx, schedule, {
            action: 'restore',
            message: 'audit.schedule.unskip',
            params: { ...which(schedule), dueDate },
            changes: [occurrenceLine({ scheduleId, dueDate }, 'skipped', 'pending')],
          });
        }
        return { scheduleId, ...occurrence, status: 'pending', transactionId: null };
      });
    },

    async undo(actionId, opts = {}) {
      const past = await pastAction(deps.driver, actionId, [...UNDOABLE, ...Object.keys(UNDO_WHOLE)]);
      const whole = UNDO_WHOLE[past.message];
      if (whole !== undefined) return mutate(deps, past.workspaceId, 'schedules.undo', (ctx) => undoWhole(ctx, past, whole));
      return mutate(deps, past.workspaceId, 'schedules.undo', async (ctx) => {
        const st = await loadUpcoming(ctx.tx, past.workspaceId, today(), { includeEnded: true });
        const linked = past.message === 'audit.schedule.link';
        const since = await sinceAction(ctx.tx, past.workspaceId, actionId);
        const open: Array<OccurrenceRef & { row: OccurrenceRow }> = [];
        const failed: BulkResult<OccurrenceRef>['failed'] = [];
        for (const l of past.lines) {
          if (l.entityId === null || !l.path.startsWith('occurrence:')) continue;
          const ref = { scheduleId: l.entityId, dueDate: l.path.slice('occurrence:'.length) };
          let current = l.new;
          let changed = false;
          let undone = false;
          for (const x of since.get(`${ref.scheduleId}/${ref.dueDate}`) ?? []) {
            if (x.reverts === actionId) undone = true;
            else if (!linked && x.old === current && (ACCOUNT_MOVES.includes(x.message) || x.message.endsWith('.restore'))) current = x.new;
            else changed = opts.checked !== true;
          }
          if (undone) continue;
          const row = rowsOf(st.rows, ref.scheduleId).get(ref.dueDate);
          // Un paso de después del mismo grupo ya la dejó por pedir: no queda nada que quitar.
          if (opts.checked === true && (row === undefined || row.status === 'pending')) continue;
          // Si desde entonces pasó otra cosa con ella, ya no es esto lo que hay que deshacer.
          const same = !changed && row !== undefined && (current === 'skipped' ? row.status === 'skipped' : row.status === 'posted' && row.transactionId === current);
          if (same) open.push({ ...ref, row });
          else failed.push({ ...ref, reason: 'occurrence_resolved' });
        }
        if (open.length === 0) return { done: [], failed };
        const changes: AuditRecordInput['changes'] = [];
        let voided = false;
        if (linked) {
          // El movimiento ya estaba: solo se quita el abono que añadió enlazarlo.
          const entries = past.lines.filter((l) => l.path.startsWith('entry:'));
          for (const l of entries) {
            const debt = await requireDebt(ctx.tx, l.entityId as Id);
            if (debt.settledAt !== null) throw new DomainError('debt_settled', { debtId: debt.id });
            assertOpenDates(st.closed, [(l.new as { date: IsoDate }).date]);
            await ctx.tx.run('UPDATE debt_entries SET voided_at = ? WHERE id = ? AND voided_at IS NULL', [ctx.clock.now().toISOString(), l.path.slice('entry:'.length)]);
            ctx.touch('debt_entries');
            changes.push({ entityId: debt.id, path: l.path, old: 'active', new: 'voided' });
          }
        } else {
          changes.push(...(await voidMovements(ctx, st.closed, open.flatMap((o) => o.row.transactionId ?? []))));
          voided = changes.length > 0;
        }
        await writeOccurrences(ctx, open.map((o) => ({ ...pick(o), status: 'pending' })));
        changes.unshift(...open.map((o) => occurrenceLine(o, o.row.transactionId ?? o.row.status, 'pending')));
        const one = open.length === 1 ? st.schedules.find((s) => s.id === open[0]!.scheduleId)! : null;
        await ctx.audit.record(ctx.tx, {
          workspaceId: past.workspaceId,
          // Si anula movimientos, es una anulación: así sale en «Anulado» y en lo cambiado después de un conteo.
          action: voided ? 'void' : 'restore',
          entityType: 'schedule',
          entityId: one?.id ?? null,
          accountId: one?.accountId ?? null,
          batchId: null,
          message: 'audit.schedule.undo',
          params: { count: open.length, reverts: actionId, ...(failed.length > 0 ? { left: failed.length } : {}), ...(one === null ? {} : { description: one.description, dueDate: open[0]!.dueDate }) },
          changes,
        });
        return { done: open.map(pick), failed };
      });
    },

    async runDue(workspaceId) {
      const first = await readTx(deps, async (tx) => {
        const ws = await requireWorkspace(tx, workspaceId);
        return ws.archived_at === null ? dueItems(tx, workspaceId) : null;
      });
      if (first === null) return { posted: [], toConfirm: [], deferred: [] };

      const auto = first.items.filter((it) => it.mode === 'auto' && !isHeld(first.st, it));
      const ready = auto.filter((it) => it.reason === null);
      const tooMany = ready.length > MAX_AUTO_POSTS;
      // Lo que algo impide queda retenido desde ya: reabrir un periodo no debe registrar cosas por sorpresa.
      const blocked = auto.filter((it) => it.reason !== null && it.reason !== 'paused');
      const toHold: OccurrenceRef[] = [...blocked, ...(tooMany ? ready : [])].map((it) => ({ scheduleId: it.scheduleId as Id, dueDate: it.dueDate }));

      const posted: PostedOccurrence[] = [];
      const errors = new Map<string, ErrorCode>();
      for (const it of tooMany ? [] : ready) {
        const ref: OccurrenceRef = { scheduleId: it.scheduleId as Id, dueDate: it.dueDate };
        try {
          const done = await postAuto(ref, workspaceId);
          if (done) posted.push(done);
        } catch (error) {
          if (!isDomainError(error)) throw error;
          errors.set(it.key, error.code);
          toHold.push(ref);
        }
      }
      await hold(workspaceId, toHold);

      const { st, items } = posted.length === 0 && toHold.length === 0 ? first : await readTx(deps, (tx) => dueItems(tx, workspaceId));
      // Un automático que quedó libre entre tanto (otra pestaña, otro cambio) saldrá en la próxima pasada.
      const waiting = items.filter((it) => it.reason !== null || isHeld(st, it)).map((it) => ({ ...it, reason: errors.get(it.key) ?? it.reason }));
      return { posted, toConfirm: waiting.filter((it) => it.reason !== 'held'), deferred: waiting.filter((it) => it.reason === 'held') };
    },

    async suggest(workspaceId) {
      return readTx(deps, async (tx) =>
        suggestSchedules(tx, await loadWorkspaceContext(tx, workspaceId), today(), { except: await readWsSetting(tx, workspaceId, 'schedules.dismissed') }),
      );
    },

    async dismiss(workspaceId, key, on = true) {
      await mutate(deps, workspaceId, 'schedules.dismiss', async (ctx) => {
        await requireWorkspace(ctx.tx, workspaceId);
        const others = (await readWsSetting(ctx.tx, workspaceId, 'schedules.dismissed')).filter((k) => k !== key);
        await writeWsSetting(ctx, workspaceId, 'schedules.dismissed', on ? [...others, key].slice(-MAX_DISMISSED) : others);
      });
    },

    async noted(workspaceId) {
      return readTx(deps, async (tx) => {
        const st = await loadUpcoming(tx, workspaceId, today());
        const from = addDays(st.today, -NOTED_DAYS);
        const pending = scheduleItems(st, addDays(st.today, LINK_DAYS)).filter((it) => it.reason !== 'paused' && it.date >= from) as LinkableItem[];
        if (pending.length === 0) return [];
        const rows = await tx.all<{ id: Id; kind: ScheduleKind; account_id: Id; to_account_id: Id | null; amount_minor: number; date: IsoDate; description: string }>(
          `SELECT t.id, t.kind, t.account_id, t2.account_id AS to_account_id, t.amount_minor, t.date, t.description
           FROM transactions t LEFT JOIN transactions t2 ON t2.transfer_group_id = t.transfer_group_id AND t2.id <> t.id
           WHERE t.workspace_id = ? AND t.date BETWEEN ? AND ? AND t.status = 'active' AND t.kind <> 'opening'
             AND NOT (t.kind = 'transfer' AND t.direction = 'in')
             AND NOT EXISTS (SELECT 1 FROM schedule_occurrences o WHERE o.transaction_id = t.id)
             AND NOT EXISTS (SELECT 1 FROM transaction_groups g WHERE g.transaction_id = t.id)
           ORDER BY t.date, t.id`,
          [workspaceId, addDays(pending.reduce((min, it) => (it.date < min ? it.date : min), st.today), -LINK_DAYS), st.today],
        );
        const out = new Map<string, NotedDate>();
        for (const r of rows) {
          const amountMinor = Number(r.amount_minor);
          const [best] = matchSchedules({ kind: r.kind, accountId: r.account_id, toAccountId: r.to_account_id, amountMinor, date: r.date, description: r.description }, pending);
          if (best === undefined || !best.clear || out.has(best.item.key)) continue;
          out.set(best.item.key, { scheduleId: best.item.scheduleId, dueDate: best.item.dueDate, transaction: { id: r.id, date: r.date, amountMinor, description: r.description } });
        }
        return pending.flatMap((it) => out.get(it.key) ?? []);
      });
    },
  };
}

function assertBacklog(s: Schedule, today: IsoDate): void {
  // Con tope de veces la cuenta para en cuanto se pasa: una regla diaria desde el año 1026 no recorre mil años.
  const capped = { ...s.rule, maxTimes: Math.min(s.rule.maxTimes ?? Infinity, MAX_BACKLOG + 1) };
  if (occurrencesBetween(capped, addDays(s.rule.startDate, -2), today).length > MAX_BACKLOG) {
    throw new DomainError('schedule_invalid', { field: 'startDate', max: MAX_BACKLOG });
  }
}
