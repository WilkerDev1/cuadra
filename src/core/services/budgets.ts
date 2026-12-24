// Presupuesto (docs/ARCHITECTURE.md 3.13): un tope al mes por categoría que rige hasta que se cambie, y una meta en
// las de ingreso. Base de efectivo: cuenta lo que se movió, no lo que se debe.
//
// - queda = tope − gastado − lo que ya tiene dueño (fijos sin registrar y lo anotado con fecha por venir).
// - Una devolución resta: en una categoría de gasto entra dinero, y el gasto baja. Cada categoría cuenta por su neto,
//   salvo la que tiene tope y meta a la vez, donde cada uno cuenta su lado.
// - Transferencias, saldos iniciales y anulados no cuentan. Un tope tampoco entra en la proyección: ya están los fijos.
// - Una categoría fusionada suma sus topes a los del destino, mes a mes, igual que sus movimientos. Se resuelve al
//   leer: no hay que mover líneas al fusionar.
import { addDays, diffDays, monthKey, monthRange, shiftMonth } from '../dates';
import { DomainError } from '../errors';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, type BudgetLineRecord, type FieldOptionRecord, type FieldRecord } from '../sql/rows';
import type { AgendaItem, Direction, Id, IsoDate, Minor, Mutation } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import type { AuditRecordInput } from './audit';
import { agendaItems, loadUpcoming } from './schedules';
import { spaceClock } from './space-clock';
import { loadWorkspaceContext, type WorkspaceContext } from './validation';

/**
 * Tope: over, ya se pasó. committed_over, con lo comprometido se pasa. at_risk, a este ritmo se pasa. on_track, bien.
 * Meta: reached, se llegó. behind, a este ritmo no se llega (o el mes acabó sin llegar). on_track, bien.
 */
export type BudgetState = 'over' | 'committed_over' | 'at_risk' | 'on_track' | 'reached' | 'behind';

export interface BudgetPace {
  state: BudgetState;
  /** Cómo acabaría el mes a este ritmo. null si aún no hay con qué decirlo, o no es el mes en curso. */
  projectedMinor: Minor | null;
  /** Lo que se puede gastar al día en lo que resta, contando hoy. null fuera del mes en curso y en las metas. */
  perDayMinor: Minor | null;
  /**
   * Lo que se llevaría gastado hoy yendo justo al tope, para compararlo con lo gastado. Lo fijo cuenta cuando sale y no se
   * reparte por días: el alquiler del día 1 no es ir deprisa. null fuera del mes en curso, en las metas y donde todo es fijo.
   */
  evenMinor: Minor | null;
}

export interface BudgetRow extends BudgetPace {
  optionId: Id;
  label: string;
  color: string | null;
  /** false: categoría desactivada. Conserva su tope hasta que se quite. */
  active: boolean;
  direction: Direction;
  amountMinor: Minor;
  /** Mes desde el que rige. */
  fromMonth: string;
  /** Gastado (o entrado) hasta hoy, con las devoluciones descontadas. */
  usedMinor: Minor;
  /** Lo que ya tiene dueño en lo que resta del mes. */
  committedMinor: Minor;
  /** amountMinor − usedMinor − committedMinor. Negativo: no alcanza (o, en una meta, se pasó). */
  remainingMinor: Minor;
}

/** Una categoría sin tope en la que se movió dinero. optionId null: sin categoría. */
export interface UnbudgetedRow {
  optionId: Id | null;
  label: string | null;
  color: string | null;
  active: boolean;
  usedMinor: Minor;
  committedMinor: Minor;
}

/** Una partida de lo comprometido: un fijo sin registrar o un movimiento ya anotado con fecha por venir. */
export interface BudgetDue
  extends Pick<AgendaItem, 'key' | 'description' | 'amountMinor' | 'amountIsEstimate' | 'accountId' | 'toAccountId' | 'debtId' | 'contactId' | 'san' | 'scheduleId' | 'transactionId'> {
  optionId: Id;
  /** La del movimiento, o la que tocaba el fijo. */
  date: IsoDate;
  /** En el sentido contrario al de su lado, resta. */
  kind: 'income' | 'expense';
}

export interface BudgetSide {
  /** Suma de los topes, y lo usado, comprometido y restante de esas categorías. */
  amountMinor: Minor;
  usedMinor: Minor;
  committedMinor: Minor;
  /** Las partidas que suman `committedMinor`, de más a menos. */
  due: BudgetDue[];
  remainingMinor: Minor;
  /** Cómo acabaría el mes, sumando el de cada una; null si aún no lo dice ninguna. */
  projectedMinor: Minor | null;
  /** Lo que se puede gastar al día entre todas. Lo que le sobra a una no paga lo que se pasó otra. */
  perDayMinor: Minor | null;
  /** Lo que se llevaría gastado hoy a buen paso. */
  evenMinor: Minor | null;
  rows: BudgetRow[];
  /** Lo que se movió fuera del presupuesto, de mayor a menor. */
  unbudgetedMinor: Minor;
  unbudgeted: UnbudgetedRow[];
}

export interface BudgetMonth {
  month: string;
  today: IsoDate;
  /** Días que quedan contando hoy; 0 si el mes ya pasó, todos si no ha empezado. */
  daysLeft: number;
  daysInMonth: number;
  /** Campo del que salen las categorías. null: el espacio no tiene. */
  field: { id: Id; label: string } | null;
  out: BudgetSide;
  in: BudgetSide;
}

export interface BudgetItemInput {
  optionId: Id;
  /** Por defecto, el sentido de la categoría: meta en las que solo son de entrada, tope en las demás. */
  direction?: Direction;
  /** 0: sin tope desde ese mes. */
  amountMinor: Minor;
}
/** last_month: sus topes. last_month_used: lo que se gastó. median: lo de un mes normal. */
export type BudgetSource = 'last_month' | 'last_month_used' | 'median';
export interface BudgetProposal {
  month: string;
  from: BudgetSource;
  /** De cuántos meses completos sale la mediana. */
  monthsUsed: number;
  /** Solo lo que cambiaría. Va directo a setMany. */
  items: Array<{ optionId: Id; label: string; direction: Direction; amountMinor: Minor; currentMinor: Minor }>;
}

export interface BudgetsService {
  /** El mes entero ya calculado. Por defecto, el actual. */
  month(workspaceId: Id, month?: string): Promise<BudgetMonth>;
  /** Pone, cambia o quita (0) un tope desde un mes. Rige hasta el siguiente cambio que ya hubiera. */
  set(workspaceId: Id, input: BudgetItemInput & { fromMonth?: string }): Promise<Mutation<void>>;
  /** Varios a la vez, con una sola acción: todo o nada. `once`: solo ese mes, y al siguiente vuelve lo de antes. */
  setMany(workspaceId: Id, input: { fromMonth?: string; once?: boolean; items: readonly BudgetItemInput[] }): Promise<Mutation<void>>;
  /** Topes de partida para un mes. No guarda nada. */
  propose(workspaceId: Id, opts: { from: BudgetSource; month?: string; direction?: Direction }): Promise<BudgetProposal>;
}

// ── Ritmo ────────────────────────────────────────────────────────────────────────────

/** Antes de una semana o con menos de tres compras, multiplicar lo gastado es adivinar. */
export const PACE_MIN_DAYS = 7;
export const PACE_MIN_COUNT = 3;
/** Meses completos que mira la mediana. */
export const PROPOSE_MONTHS = 6;
/** Hasta dónde se puede mirar un mes por venir. */
const MAX_MONTHS_AHEAD = 24;

/**
 * La regla entera: lo suelto que se lleva gastado, repetido al mismo paso los días que faltan, más lo ya gastado y lo
 * comprometido. Lo que registró un fijo no se repite: el alquiler se paga una vez.
 */
export function paceOf(p: {
  direction: Direction;
  amountMinor: Minor;
  usedMinor: Minor;
  committedMinor: Minor;
  /** De lo usado, lo que no salió de un fijo, y en cuántos movimientos. */
  looseMinor: Minor;
  looseCount: number;
  /** Día del mes en curso; null si es otro mes. */
  dayOfMonth: number | null;
  daysInMonth: number;
  /** El mes ya pasó. */
  ended?: boolean;
}): BudgetPace {
  const sure = p.usedMinor + p.committedMinor;
  const day = p.dayOfMonth;
  const projectedMinor =
    day === null || day < PACE_MIN_DAYS || p.looseCount < PACE_MIN_COUNT
      ? null
      : sure + Math.round((Math.max(0, p.looseMinor) * (p.daysInMonth - day)) / day);
  if (p.direction === 'in') {
    const late = p.ended === true || (projectedMinor !== null && projectedMinor < p.amountMinor);
    return { state: p.usedMinor >= p.amountMinor ? 'reached' : sure < p.amountMinor && late ? 'behind' : 'on_track', projectedMinor, perDayMinor: null, evenMinor: null };
  }
  const state: BudgetState =
    p.usedMinor > p.amountMinor ? 'over'
    : sure > p.amountMinor ? 'committed_over'
    : projectedMinor !== null && projectedMinor > p.amountMinor ? 'at_risk'
    : 'on_track';
  const fixedMinor = p.usedMinor - p.looseMinor;
  const free = p.amountMinor - fixedMinor - p.committedMinor;
  return {
    state,
    projectedMinor,
    perDayMinor: day === null ? null : Math.floor(Math.max(0, p.amountMinor - sure) / (p.daysInMonth - day + 1)),
    evenMinor: day === null || free <= 0 ? null : fixedMinor + Math.round((free * day) / p.daysInMonth),
  };
}

/** El mes entero a partir de sus categorías: cada una pone lo que se sabe de ella. */
function sidePace(rows: readonly BudgetRow[]): Pick<BudgetSide, 'projectedMinor' | 'perDayMinor' | 'evenMinor'> {
  const sum = (pick: (r: BudgetRow) => Minor) => rows.reduce((n, r) => Money.add(n, pick(r)), 0);
  const some = (key: 'projectedMinor' | 'perDayMinor' | 'evenMinor') => rows.some((r) => r[key] !== null);
  return {
    projectedMinor: some('projectedMinor') ? sum((r) => r.projectedMinor ?? r.usedMinor + r.committedMinor) : null,
    perDayMinor: some('perDayMinor') ? sum((r) => r.perDayMinor ?? 0) : null,
    evenMinor: some('evenMinor') ? sum((r) => r.evenMinor ?? r.usedMinor) : null,
  };
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

const MONTH = /^[12]\d{3}-(0[1-9]|1[0-2])$/;
function assertMonth(month: unknown): asserts month is string {
  if (typeof month !== 'string' || !MONTH.test(month)) throw new DomainError('budget_invalid', { reason: 'month', month });
}

/** El campo de las categorías: el primero activo de lista con ese papel. */
function categoryField(ws: WorkspaceContext): FieldRecord | null {
  return [...ws.fields.values()]
    .filter((f) => f.role === 'category' && f.type === 'list' && f.deactivated_at === null)
    .sort((a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1))[0] ?? null;
}

/** Adónde fue a parar una opción: ella misma o la que la absorbió (al fusionar no quedan cadenas). */
const canonical = (ws: WorkspaceContext, optionId: Id): Id => ws.options.get(optionId)?.merged_into_id ?? optionId;

const loadLines = (tx: SqlExecutor, workspaceId: Id): Promise<BudgetLineRecord[]> =>
  tx.all<BudgetLineRecord>(`SELECT ${selectColumns('budget_lines')} FROM budget_lines WHERE workspace_id = ? ORDER BY from_month, id`, [workspaceId]);

interface Cap {
  amountMinor: Minor;
  fromMonth: string;
}
type CapKey = `${Direction}:${Id}`;

/** Línea vigente en un mes de cada opción tal como se guardó, sin resolver fusiones. */
function linesInForce(lines: readonly BudgetLineRecord[], month: string): Map<CapKey, Cap> {
  const out = new Map<CapKey, Cap>();
  for (const l of lines) if (l.from_month <= month) out.set(`${l.direction as Direction}:${l.option_id}`, { amountMinor: Number(l.amount_minor), fromMonth: l.from_month });
  return out;
}

/** Topes de un mes por categoría de destino. Sin los que están en cero. */
function capsOf(ws: WorkspaceContext, lines: readonly BudgetLineRecord[], month: string): Map<CapKey, Cap> {
  const out = new Map<CapKey, Cap>();
  for (const [key, cap] of linesInForce(lines, month)) {
    if (cap.amountMinor === 0) continue;
    const direction = key.startsWith('in:') ? 'in' : 'out';
    const target: CapKey = `${direction}:${canonical(ws, key.slice(direction.length + 1))}`;
    const prev = out.get(target);
    out.set(target, {
      amountMinor: Money.add(prev?.amountMinor ?? 0, cap.amountMinor),
      fromMonth: prev !== undefined && prev.fromMonth > cap.fromMonth ? prev.fromMonth : cap.fromMonth,
    });
  }
  return out;
}

interface Flow {
  used: Minor;
  committed: Minor;
  loose: Minor;
  looseCount: number;
}
const noFlow = (): Flow => ({ used: 0, committed: 0, loose: 0, looseCount: 0 });
/** Por categoría de destino (null: sin categoría), lo que salió y lo que entró. */
type Flows = Map<Id | null, Record<Direction, Flow>>;

function flowOf(flows: Flows, optionId: Id | null, direction: Direction): Flow {
  let both = flows.get(optionId);
  if (both === undefined) flows.set(optionId, (both = { in: noFlow(), out: noFlow() }));
  return both[direction];
}

/** Lo que aún no ha pasado, partida a partida, con el lado en que se movería. optionId null: sin categoría. */
type Pending = Omit<BudgetDue, 'optionId' | 'kind'> & { optionId: Id | null; direction: Direction };

/** El único sitio donde crece lo comprometido: así la cifra y su lista salen de las mismas partidas. */
function commit(flows: Flows, pending: Pending[], item: Pending): void {
  const flow = flowOf(flows, item.optionId, item.direction);
  flow.committed = Money.add(flow.committed, item.amountMinor);
  pending.push(item);
}

/** Lo que se movió en un rango. Hasta hoy va sumado en una sentencia; lo fechado después, uno a uno a comprometido. */
async function loadFlows(tx: SqlExecutor, ws: WorkspaceContext, fieldId: Id | null, range: { from: IsoDate; to: IsoDate }, today: IsoDate): Promise<{ flows: Flows; pending: Pending[] }> {
  const from = `FROM transactions t LEFT JOIN transaction_field_values v ON v.transaction_id = t.id AND v.field_id = ?
     WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind IN ('income', 'expense') AND t.date BETWEEN ? AND ?`;
  const params = [fieldId ?? '', ws.workspace.id, range.from, range.to, today];
  const past = await tx.all<{ option_id: string | null; direction: Direction; fixed: number; minor: number; n: number }>(
    `SELECT v.value_option_id AS option_id, t.direction,
       EXISTS (SELECT 1 FROM schedule_occurrences s WHERE s.transaction_id = t.id) AS fixed, SUM(t.amount_minor) AS minor, COUNT(*) AS n
     ${from} AND t.date <= ?
     GROUP BY 1, 2, 3`,
    params,
  );
  const flows: Flows = new Map();
  for (const r of past) {
    const flow = flowOf(flows, r.option_id === null ? null : canonical(ws, r.option_id), r.direction);
    const minor = Number(r.minor);
    flow.used = Money.add(flow.used, minor);
    if (Number(r.fixed) === 0) {
      flow.loose = Money.add(flow.loose, minor);
      flow.looseCount += Number(r.n);
    }
  }
  const ahead = await tx.all<{ id: string; option_id: string | null; direction: Direction; account_id: string; minor: number; date: string; description: string }>(
    `SELECT t.id, v.value_option_id AS option_id, t.direction, t.account_id, t.amount_minor AS minor, t.date, t.description ${from} AND t.date > ?`,
    params,
  );
  const pending: Pending[] = [];
  for (const r of ahead) {
    commit(flows, pending, {
      key: `t:${r.id}`, optionId: r.option_id === null ? null : canonical(ws, r.option_id), direction: r.direction, date: r.date, description: r.description,
      amountMinor: Number(r.minor), amountIsEstimate: false, accountId: r.account_id, toAccountId: null, debtId: null, scheduleId: null, transactionId: r.id,
    });
  }
  return { flows, pending };
}

const minus = (a: Flow, b: Flow): Flow => ({
  used: Money.sub(a.used, b.used),
  committed: Money.sub(a.committed, b.committed),
  loose: Money.sub(a.loose, b.loose),
  looseCount: a.looseCount,
});

/** Reparte cada categoría en su lado: con tope, con meta, o fuera del presupuesto por su neto. */
function sidesOf(flows: Flows, caps: ReadonlyMap<CapKey, Cap>): Array<{ optionId: Id | null; direction: Direction; cap: Cap | null; flow: Flow }> {
  const ids = new Set<Id | null>([...flows.keys(), ...[...caps.keys()].map((k) => k.slice(k.indexOf(':') + 1))]);
  return [...ids].flatMap((optionId) => {
    const { in: income, out } = flows.get(optionId) ?? { in: noFlow(), out: noFlow() };
    const top = optionId === null ? undefined : caps.get(`out:${optionId}`);
    const goal = optionId === null ? undefined : caps.get(`in:${optionId}`);
    // Sin categoría, una entrada no es la devolución de una salida: no se compensan.
    if (optionId === null || (top !== undefined && goal !== undefined)) {
      return [{ optionId, direction: 'out' as const, cap: top ?? null, flow: out }, { optionId, direction: 'in' as const, cap: goal ?? null, flow: income }];
    }
    const net = minus(out, income);
    const direction: Direction = top !== undefined ? 'out' : goal !== undefined || net.used < 0 || (net.used === 0 && net.committed < 0) ? 'in' : 'out';
    return [{ optionId, direction, cap: top ?? goal ?? null, flow: direction === 'out' ? net : minus(income, out) }];
  });
}

export function createBudgetsService(deps: CoreDeps): BudgetsService {
  async function month(workspaceId: Id, wanted?: string): Promise<BudgetMonth> {
    const today = deps.clock.today();
    if (wanted !== undefined) assertMonth(wanted);
    return readTx(deps, async (tx) => {
      const { rules } = await spaceClock(tx, deps.clock, workspaceId);
      const key = wanted ?? monthKey(today, rules);
      if (key > shiftMonth(monthKey(today, rules), MAX_MONTHS_AHEAD)) throw new DomainError('budget_invalid', { reason: 'month', month: key });
      const { from, to } = monthRange(key, rules);
      const past = to < today;
      const st = past ? null : await loadUpcoming(tx, workspaceId, today);
      const ws = st?.ws ?? (await loadWorkspaceContext(tx, workspaceId));
      const field = categoryField(ws);
      const caps = capsOf(ws, field === null ? [] : await loadLines(tx, workspaceId), key);
      const { flows, pending } = await loadFlows(tx, ws, field?.id ?? null, { from, to }, today);
      if (st !== null) {
        const schedules = new Map(st.schedules.map((s) => [s.id, s]));
        for (const it of await agendaItems(tx, st, { from, to })) {
          // Lo anotado con fecha por venir ya está arriba, y una deuda no tiene categoría hasta que se paga.
          if (it.source !== 'schedule' || it.kind === 'transfer' || it.reason === 'paused') continue;
          const value = field === null ? undefined : schedules.get(it.scheduleId!)?.values[field.id];
          commit(flows, pending, {
            key: it.key, optionId: value?.type === 'list' ? canonical(ws, value.optionId) : null, direction: it.kind === 'income' ? 'in' : 'out', date: it.dueDate, description: it.description,
            amountMinor: it.amountMinor, amountIsEstimate: it.amountIsEstimate, accountId: it.accountId, toAccountId: it.toAccountId, debtId: it.debtId,
            scheduleId: it.scheduleId, transactionId: null, ...(it.contactId === undefined ? {} : { contactId: it.contactId }), ...(it.san === undefined ? {} : { san: it.san }),
          });
        }
      }
      const current = from <= today && today <= to;
      const daysInMonth = diffDays(from, to) + 1;
      const sides: Record<Direction, BudgetSide> = { out: emptySide(), in: emptySide() };
      for (const { optionId, direction, cap, flow } of sidesOf(flows, caps)) {
        const option = optionId === null ? undefined : ws.options.get(optionId);
        if (cap !== null && option?.field_id !== field?.id) continue; // un tope de un campo que ya no es el de categorías
        const side = sides[direction];
        const base = {
          label: option?.label ?? null, color: option?.color ?? null, active: option === undefined || option.deactivated_at === null,
          usedMinor: flow.used, committedMinor: flow.committed,
        };
        if (cap === null) {
          if (flow.used === 0 && flow.committed === 0) continue;
          side.unbudgeted.push({ optionId, ...base });
          side.unbudgetedMinor = Money.add(side.unbudgetedMinor, flow.used);
          continue;
        }
        const row: BudgetRow = {
          ...base, optionId: optionId!, label: option!.label, direction, amountMinor: cap.amountMinor, fromMonth: cap.fromMonth,
          remainingMinor: cap.amountMinor - flow.used - flow.committed,
          ...paceOf({
            direction, amountMinor: cap.amountMinor, usedMinor: flow.used, committedMinor: flow.committed, looseMinor: flow.loose, looseCount: flow.looseCount,
            dayOfMonth: current ? diffDays(from, today) + 1 : null, daysInMonth, ended: past,
          }),
        };
        side.rows.push(row);
        side.amountMinor = Money.add(side.amountMinor, row.amountMinor);
        side.usedMinor = Money.add(side.usedMinor, row.usedMinor);
        side.committedMinor = Money.add(side.committedMinor, row.committedMinor);
        // Las de su categoría: las de su lado y, si el otro no tiene cifra propia, las que le restan.
        for (const { direction: way, optionId: of, ...item } of pending) {
          if (of === row.optionId && (way === direction || !caps.has(`${way}:${of}`))) side.due.push({ ...item, optionId: of, kind: way === 'in' ? 'income' : 'expense' });
        }
        side.remainingMinor = Money.add(side.remainingMinor, row.remainingMinor);
      }
      const order = (id: Id): number => ws.options.get(id)?.sort_order ?? 0;
      for (const side of Object.values(sides)) {
        Object.assign(side, sidePace(side.rows));
        side.due.sort((a, b) => b.amountMinor - a.amountMinor || (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : 1));
        side.rows.sort((a, b) => order(a.optionId) - order(b.optionId) || (a.optionId < b.optionId ? -1 : 1));
        side.unbudgeted.sort((a, b) => Number(a.optionId === null) - Number(b.optionId === null) || b.usedMinor - a.usedMinor || b.committedMinor - a.committedMinor);
      }
      return {
        month: key, today, daysLeft: past ? 0 : current ? diffDays(today, to) + 1 : daysInMonth, daysInMonth,
        field: field === null ? null : { id: field.id, label: field.label },
        out: sides.out, in: sides.in,
      };
    });
  }

  async function setMany(workspaceId: Id, input: { fromMonth?: string; once?: boolean; items: readonly BudgetItemInput[] }): Promise<Mutation<void>> {
    return mutate(deps, workspaceId, 'budgets.set', async (ctx) => {
      const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
      if (ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
      const { rules } = await spaceClock(ctx.tx, ctx.clock, workspaceId);
      const from = input.fromMonth ?? monthKey(ctx.clock.today(), rules);
      assertMonth(from);
      const days = monthRange(from, rules);
      if (ws.closedThrough !== null && days.to <= ws.closedThrough) throw new DomainError('period_closed', { throughDate: ws.closedThrough, date: days.from });
      const field = categoryField(ws);
      const lines = await loadLines(ctx.tx, workspaceId);
      const inForce = linesInForce(lines, from);
      const caps = capsOf(ws, lines, from);
      const now = ctx.clock.now().toISOString();

      const changes: NonNullable<AuditRecordInput['changes']> = [];
      const upserts: BudgetLineRecord[] = [];
      const touched: Array<{ option: FieldOptionRecord; direction: Direction; amountMinor: Minor }> = [];
      const put = (optionId: Id, direction: Direction, month: string, amount: Minor, old: Minor | null) => {
        upserts.push({ id: ctx.ids.next(), workspace_id: workspaceId, option_id: optionId, direction, from_month: month, amount_minor: amount, created_at: now, updated_at: now });
        changes.push({ entityId: optionId, path: `budget:${direction}:${month}`, old, new: amount });
      };
      const seen = new Set<CapKey>();
      for (const { optionId, direction: wanted, amountMinor } of input.items) {
        if (!Money.isValidAmount(amountMinor)) throw new DomainError('budget_invalid', { reason: 'amount', amountMinor });
        const option = ws.options.get(optionId);
        if (option === undefined) throw new DomainError('not_found', { entity: 'option', id: optionId });
        const direction: Direction = wanted ?? (option.applies_to === 'in' ? 'in' : 'out');
        const key: CapKey = `${direction}:${optionId}`;
        if (option.field_id !== field?.id || (option.applies_to !== 'both' && option.applies_to !== direction) || seen.has(key)) {
          throw new DomainError('budget_invalid', { reason: 'option', optionId, direction });
        }
        seen.add(key);
        // A una categoría desactivada solo se le quita el tope; a una fusionada, nada: manda el destino.
        if (option.deactivated_at !== null && (amountMinor !== 0 || option.merged_into_id !== null)) throw new DomainError('option_inactive', { fieldId: option.field_id, optionId });
        const before = caps.get(key)?.amountMinor ?? null;
        if (amountMinor === (before ?? 0)) continue;
        put(optionId, direction, from, amountMinor, before);
        if (input.once === true) {
          const next = shiftMonth(from, 1);
          // Si ese mes ya tenía el suyo, manda.
          if (!lines.some((l) => l.option_id === optionId && l.direction === direction && l.from_month === next)) put(optionId, direction, next, before ?? 0, amountMinor);
        }
        touched.push({ option, direction, amountMinor });
        // El monto nuevo es el de la categoría entera: lo que aportaban las que absorbió deja de sumar desde aquí.
        for (const other of ws.options.values()) {
          if (other.merged_into_id !== optionId) continue;
          const own = inForce.get(`${direction}:${other.id}`)?.amountMinor ?? 0;
          if (own !== 0) put(other.id, direction, from, 0, own);
          for (const l of lines) {
            if (l.option_id === other.id && l.direction === direction && l.from_month > from && Number(l.amount_minor) !== 0) put(other.id, direction, l.from_month, 0, Number(l.amount_minor));
          }
        }
      }
      if (touched.length === 0) return;
      await ctx.tx.runMany(
        `${insertSql('budget_lines')} ON CONFLICT (workspace_id, option_id, direction, from_month)
         DO UPDATE SET amount_minor = excluded.amount_minor, updated_at = excluded.updated_at`,
        upserts.map((r) => recordValues('budget_lines', r)),
      );
      ctx.touch('budget_lines');
      const [first] = touched;
      const single = touched.length === 1 ? first! : null;
      const verb = single === null ? null : single.direction === 'in' ? (single.amountMinor === 0 ? 'clear_goal' : 'set_goal') : single.amountMinor === 0 ? 'clear' : 'set';
      await ctx.audit.record(ctx.tx, {
        workspaceId,
        action: 'budget',
        entityType: 'budget',
        entityId: single?.option.id ?? null,
        accountId: null,
        batchId: null,
        message:
          verb === null ? 'audit.budget.set_many'
          : verb === 'set' ? 'audit.budget.set'
          : verb === 'clear' ? 'audit.budget.clear'
          : verb === 'set_goal' ? 'audit.budget.set_goal'
          : 'audit.budget.clear_goal',
        params: single === null
          ? { count: touched.length, month: from }
          : { label: single.option.label, amountMinor: single.amountMinor, direction: single.direction, month: from },
        changes,
      });
    });
  }

  async function propose(workspaceId: Id, opts: { from: BudgetSource; month?: string; direction?: Direction }): Promise<BudgetProposal> {
    const today = deps.clock.today();
    if (opts.month !== undefined) assertMonth(opts.month);
    const direction = opts.direction ?? 'out';
    return readTx(deps, async (tx) => {
      const ws = await loadWorkspaceContext(tx, workspaceId);
      const { rules } = await spaceClock(tx, deps.clock, workspaceId);
      const key = opts.month ?? monthKey(today, rules);
      const field = categoryField(ws);
      const proposal: BudgetProposal = { month: key, from: opts.from, monthsUsed: 0, items: [] };
      if (field === null) return proposal;
      const lines = await loadLines(tx, workspaceId);
      const current = capsOf(ws, lines, key);
      const amounts = new Map<Id, Minor>();
      if (opts.from === 'last_month') {
        for (const [k, cap] of capsOf(ws, lines, shiftMonth(key, -1))) if (k.startsWith(`${direction}:`)) amounts.set(k.slice(direction.length + 1), cap.amountMinor);
      } else {
        // Solo meses completos y desde que hay libro: un mes a medias o anterior a empezar bajaría la cifra.
        const lastWhole = shiftMonth(monthKey(today, rules), -1);
        const last = shiftMonth(key, -1) < lastWhole ? shiftMonth(key, -1) : lastWhole;
        const first = await tx.get<{ d: string | null }>("SELECT MIN(date) AS d FROM transactions WHERE workspace_id = ? AND status = 'active' AND kind IN ('income', 'expense')", [workspaceId]);
        const months: string[] = [];
        for (let i = opts.from === 'median' ? PROPOSE_MONTHS - 1 : 0; i >= 0; i -= 1) {
          const m = shiftMonth(last, -i);
          if (first?.d != null && m >= monthKey(first.d, rules)) months.push(m);
        }
        const used = new Map<Id, Minor[]>();
        for (const m of months) {
          const days = monthRange(m, rules);
          for (const s of sidesOf((await loadFlows(tx, ws, field.id, days, addDays(days.to, 1))).flows, capsOf(ws, lines, m))) {
            if (s.optionId === null || s.direction !== direction || s.flow.used <= 0) continue;
            used.set(s.optionId, [...(used.get(s.optionId) ?? []), s.flow.used]);
          }
        }
        for (const [id, values] of used) amounts.set(id, roundUp(median([...values, ...Array<Minor>(months.length - values.length).fill(0)])));
        proposal.monthsUsed = months.length;
      }
      const options = [...ws.options.values()].filter((x) => x.field_id === field.id && x.deactivated_at === null && (x.applies_to === 'both' || x.applies_to === direction));
      options.sort((a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1));
      for (const option of options) {
        const amountMinor = amounts.get(option.id) ?? 0;
        const currentMinor = current.get(`${direction}:${option.id}`)?.amountMinor ?? 0;
        if (amountMinor > 0 && amountMinor !== currentMinor) proposal.items.push({ optionId: option.id, label: option.label, direction, amountMinor, currentMinor });
      }
      return proposal;
    });
  }

  return {
    month,
    set: (workspaceId, { fromMonth, ...item }) => setMany(workspaceId, { ...(fromMonth === undefined ? {} : { fromMonth }), items: [item] }),
    setMany,
    propose,
  };
}

const emptySide = (): BudgetSide => ({ amountMinor: 0, usedMinor: 0, committedMinor: 0, due: [], remainingMinor: 0, projectedMinor: null, perDayMinor: null, evenMinor: null, rows: [], unbudgetedMinor: 0, unbudgeted: [] });

/** El valor de en medio, con los meses en cero incluidos: lo que solo pasó una vez no es de todos los meses. */
function median(values: Minor[]): Minor {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length === 0 ? 0 : s.length % 2 === 1 ? s[mid]! : s[mid - 1]! + Math.ceil((s[mid]! - s[mid - 1]!) / 2);
}

/** Hacia arriba y con tres cifras: 12 345 → 12 400. Un tope con céntimos sueltos no se recuerda. */
function roundUp(minor: Minor): Minor {
  const step = 10 ** Math.max(0, String(minor).length - 3);
  const up = Math.ceil(minor / step) * step;
  return Money.isValidAmount(up) ? up : minor;
}
