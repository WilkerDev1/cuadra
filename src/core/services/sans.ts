// San sobre el libro (docs/PLAN-0.2.md §9.4; las cuentas, en core/san.ts).
//
// - El dinero del san vive en una cuenta propia (`accounts.held_for = 'san'`): poner es una transferencia hacia ella y
//   cobrar la mano, una desde ella. Por eso nunca es gasto ni ingreso, y su saldo ES la posición: a favor me deben, en
//   contra debo. Se anula, se restaura, se sella y se cierra como cualquier movimiento.
// - Cada cuota y cada mano son fechas de un fijo: salen en la agenda, en los pendientes y en la proyección sin más.
// - El trato (cuota, números, fechas) no cambia. Si cambia de verdad, se cierra este y se empieza otro.
import { DomainError } from '../errors';
import { assertOpenDates } from '../integrity/period';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { invalidSanField, sanBoard, sanOpening, sanPot, sanRule, sanShare, sanState, sanTurns, type SanBoard, type SanState, type SanTerms, type SanTurn } from '../san';
import type { RuleOccurrence } from '../schedule-rule';
import { insertSql, recordValues, selectColumns, type SanMemberRecord, type SanPaymentRecord, type SanRecord } from '../sql/rows';
import type { Id, IsoDate, Minor, Mutation, Schedule, Timestamp } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { cleanName, insertAccountTx, insertOpeningTx, requireAccount } from './accounts';
import type { AuditRecordInput } from './audit';
import { loadOccurrences, loadSchedules, openOccurrences, rowsOf, writeOccurrences } from './schedule-store';
import { insertSchedule } from './schedules';
import { insertMovements, legsOf, loadOne } from './transactions';
import { voidMovements } from './undo';
import { assertDate, assertMaxLength, loadWorkspaceContext, MAX_LABEL_LENGTH, MAX_NOTES_LENGTH, type WorkspaceContext } from './validation';
import { settleTargets } from './voucher-store';

export interface SanMove {
  transactionId: Id;
  date: IsoDate;
  /** put: puse una cuota. hand: cobré la mano. */
  kind: 'put' | 'hand';
  amountMinor: Minor;
  /** De dónde salió o a dónde entró. */
  accountId: Id;
}
export interface SanView {
  id: Id;
  workspaceId: Id;
  name: string;
  /** La cuenta que guarda su dinero. null si no tengo número. */
  accountId: Id | null;
  /** Quién lo lleva, si no soy yo. */
  holderId: Id | null;
  organizer: boolean;
  notes: string;
  terms: SanTerms;
  closedAt: Timestamp | null;
  /** Mi posición. null si no tengo número. */
  state: SanState | null;
  turns: Array<SanTurn & { name: string | null }>;
  /** Mi próxima cuota. null si no tengo número o ya puse todas. */
  contribution: { scheduleId: Id; accountId: Id; amountMinor: Minor; next: RuleOccurrence | null; overdue: number } | null;
  /** Lo puesto y lo cobrado aquí, de lo más nuevo a lo más viejo. Lo de antes de llevarlo va en `terms.priorRounds`. */
  moves: SanMove[];
  /** Quién ha puesto en cada ronda. Solo si lo organizo. */
  board: SanBoard | null;
}

export interface CreateSanInput extends Omit<SanTerms, 'priorRounds' | 'every' | 'days'> {
  workspaceId: Id;
  name: string;
  every?: number;
  days?: number[] | null;
  priorRounds?: number;
  /** De qué cuenta mía sale la cuota y a cuál entra la mano. Hace falta con número propio. */
  accountId?: Id | undefined;
  holderId?: Id | null;
  organizer?: boolean;
  notes?: string;
  members?: ReadonlyArray<{ number: number; name: string }>;
}

export interface SansService {
  list(workspaceId: Id, opts?: { includeClosed?: boolean }): Promise<SanView[]>;
  get(id: Id): Promise<SanView>;
  /** Lo que me deben y lo que debo en sanes abiertos: va junto a las deudas. */
  totals(workspaceId: Id): Promise<{ owedMinor: Minor; owingMinor: Minor }>;
  create(input: CreateSanInput): Promise<Mutation<SanView>>;
  update(id: Id, patch: { name?: string; holderId?: Id | null; notes?: string; accountId?: Id }): Promise<Mutation<SanView>>;
  setMember(id: Id, input: { number: number; name: string }): Promise<Mutation<SanView>>;
  setPaid(id: Id, input: { round: number; number: number; paid: boolean; on?: IsoDate }): Promise<Mutation<SanView>>;
  /** Pone la cuota más vieja que falte. */
  put(id: Id, opts?: { accountId?: Id; date?: IsoDate }): Promise<Mutation<SanView>>;
  /** Cobra la mano que toca. */
  receive(id: Id, opts?: { accountId?: Id; date?: IsoDate }): Promise<Mutation<SanView>>;
  /** Deshace un poner o un cobrar: anula la transferencia y su fecha vuelve a estar pendiente. Anular el movimiento a mano no la reabre. */
  undoMove(id: Id, transactionId: Id): Promise<Mutation<SanView>>;
  /**
   * Con dinero pendiente exige `writeOff`: se da por perdido (o por perdonado) y entonces sí es un gasto o un ingreso.
   * `undoCreate`: es la vuelta atrás de crearlo; si aquí no quedó nada puesto ni cobrado, lo de antes no se da por
   * perdido, se anula su saldo de partida. Abrirlo lo devuelve.
   */
  close(id: Id, opts?: { writeOff?: boolean; undoCreate?: boolean }): Promise<Mutation<SanView>>;
  reopen(id: Id): Promise<Mutation<SanView>>;
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

const termsOf = (r: SanRecord): SanTerms => ({
  quotaMinor: Number(r.quota_minor),
  numbers: Number(r.numbers),
  mine: JSON.parse(r.mine) as number[],
  freq: r.freq as SanTerms['freq'],
  every: Number(r.every),
  days: r.days === null ? null : (JSON.parse(r.days) as number[]),
  startDate: r.start_date,
  priorRounds: Number(r.prior_rounds),
});

type MoveRow = { id: string; account_id: string; date: string; direction: string; amount: number; other: string };

/** Los fijos de un san: el que pone cuotas y uno por cada mano. */
const partsOf = (schedules: readonly Schedule[], accountId: Id | null) => ({
  put: schedules.find((s) => accountId !== null && s.toAccountId === accountId) ?? null,
  hands: schedules.filter((s) => accountId !== null && s.accountId === accountId),
});

async function loadSans(tx: SqlExecutor, where: { id: Id } | { workspaceId: Id; includeClosed: boolean }, today: IsoDate): Promise<SanView[]> {
  const records = await tx.all<SanRecord>(
    `SELECT ${selectColumns('sans')} FROM sans WHERE ${'id' in where ? 'id = ?' : `workspace_id = ?${where.includeClosed ? '' : ' AND closed_at IS NULL'}`} ORDER BY closed_at IS NOT NULL, start_date DESC, created_at DESC, id`,
    ['id' in where ? where.id : where.workspaceId],
  );
  if (records.length === 0) return [];
  const ids = JSON.stringify(records.map((r) => r.id));
  const accounts = JSON.stringify(records.flatMap((r) => (r.account_id === null ? [] : [r.account_id])));
  const workspaceId = records[0]!.workspace_id;
  const members = await tx.all<SanMemberRecord>(`SELECT ${selectColumns('san_members')} FROM san_members WHERE san_id IN (SELECT value FROM json_each(?)) AND name <> ''`, [ids]);
  const paid = await tx.all<SanPaymentRecord>(`SELECT ${selectColumns('san_payments')} FROM san_payments WHERE san_id IN (SELECT value FROM json_each(?)) AND paid_on IS NOT NULL`, [ids]);
  const moves = await tx.all<MoveRow>(
    `SELECT t.id, t.account_id, t.date, t.direction, t.amount_minor AS amount, o.account_id AS other
     FROM transactions t JOIN transactions o ON o.transfer_group_id = t.transfer_group_id AND o.id <> t.id
     WHERE t.account_id IN (SELECT value FROM json_each(?)) AND t.status = 'active' AND t.date <= ? ORDER BY t.date DESC, t.seq DESC`,
    [accounts, today],
  );
  const schedules = await loadSchedules(tx, workspaceId, { includeEnded: true });
  const occurrences = await loadOccurrences(tx, { workspaceId });
  return records.map((r): SanView => {
    const terms = termsOf(r);
    const own = moves.filter((m) => m.account_id === r.account_id).map((m): SanMove => ({ transactionId: m.id, date: m.date, kind: m.direction === 'in' ? 'put' : 'hand', amountMinor: Number(m.amount), accountId: m.other }));
    const opening = sanOpening(terms);
    const sum = (kind: SanMove['kind']) => Money.sum(own.filter((m) => m.kind === kind).map((m) => m.amountMinor));
    const names = new Map(members.filter((m) => m.san_id === r.id).map((m) => [Number(m.number), m.name]));
    const { put } = partsOf(schedules, r.account_id);
    const open = put === null ? [] : openOccurrences(put, rowsOf(occurrences, put.id), '2999-12-31');
    const putMinor = opening.putMinor + sum('put');
    return {
      id: r.id,
      workspaceId: r.workspace_id,
      name: r.name,
      accountId: r.account_id,
      holderId: r.holder_option_id,
      organizer: Number(r.organizer) === 1,
      notes: r.notes,
      terms,
      closedAt: r.closed_at,
      state: r.account_id === null ? null : sanState(terms, { putMinor, receivedMinor: opening.receivedMinor + sum('hand') }, today),
      turns: sanTurns(terms).map((t) => ({ ...t, name: names.get(t.number) ?? null })),
      contribution: put === null || put.endedAt !== null ? null : { scheduleId: put.id, accountId: put.accountId, amountMinor: put.amountMinor, next: open[0] ?? null, overdue: open.filter((o) => o.date < today).length },
      moves: own,
      board: Number(r.organizer) === 1 ? sanBoard(terms, paid.filter((p) => p.san_id === r.id).map((p) => ({ round: Number(p.round), number: Number(p.number) })), today, putMinor) : null,
    };
  });
}

async function requireSan(tx: SqlExecutor, id: Id): Promise<SanRecord> {
  const r = await tx.get<SanRecord>(`SELECT ${selectColumns('sans')} FROM sans WHERE id = ?`, [id]);
  if (r === undefined) throw new DomainError('not_found', { entity: 'san', id });
  return r;
}

// ── Escritura ────────────────────────────────────────────────────────────────────────

/** El nombre del san para su cuenta, sin chocar con otra activa del espacio. */
function freeAccountName(ws: WorkspaceContext, name: string, exceptId: Id | null): string {
  const taken = new Set([...ws.accounts.values()].filter((a) => a.archived_at === null && a.id !== exceptId).map((a) => a.name.toLocaleLowerCase('es')));
  let free = name;
  for (let n = 2; taken.has(free.toLocaleLowerCase('es')); n += 1) free = `${name} (${n})`;
  return free;
}

const cleanSanName = (name: unknown): string => {
  const text = cleanName(name, 'name');
  assertMaxLength(text, MAX_LABEL_LENGTH - 20, 'label'); // deja sitio a «, número 100»
  return text;
};
const handName = (name: string, number: number): string => `${name}, número ${number}`;

function assertHolder(ws: WorkspaceContext, holderId: Id | null): void {
  if (holderId === null) return;
  const option = ws.options.get(holderId);
  if (option === undefined || ws.fields.get(option.field_id)?.role !== 'contact') throw new DomainError('not_found', { entity: 'contact', id: holderId });
}

export function createSansService(deps: CoreDeps): SansService {
  const today = () => deps.clock.today();
  const viewOf = async (tx: SqlExecutor, id: Id): Promise<SanView> => {
    const [view] = await loadSans(tx, { id }, today());
    if (view === undefined) throw new DomainError('not_found', { entity: 'san', id });
    return view;
  };
  const record = (ctx: UowCtx, san: Pick<SanRecord, 'id' | 'workspace_id' | 'name' | 'account_id'>, entry: Pick<AuditRecordInput, 'action' | 'message' | 'changes'> & { params?: Record<string, unknown> }) =>
    ctx.audit.record(ctx.tx, {
      workspaceId: san.workspace_id, entityType: 'san', entityId: san.id, accountId: san.account_id, batchId: null, ...entry, params: { name: san.name, ...entry.params },
    });

  /** Una escritura sobre un san abierto. */
  async function change(id: Id, reason: string, fn: (ctx: UowCtx, san: SanRecord, ws: WorkspaceContext) => Promise<void>, opts: { closed?: boolean } = {}): Promise<Mutation<SanView>> {
    const { workspace_id: workspaceId } = await readTx(deps, (tx) => requireSan(tx, id));
    return mutate(deps, workspaceId, `sans.${reason}`, async (ctx) => {
      const san = await requireSan(ctx.tx, id);
      if (san.closed_at !== null && opts.closed !== true) throw new DomainError('san_closed', { id });
      const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
      if (ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
      await fn(ctx, san, ws);
      return viewOf(ctx.tx, id);
    });
  }

  /** Pone o cobra: la transferencia y, si había una fecha pendiente, queda registrada en ella. */
  const moveMoney = (id: Id, kind: SanMove['kind'], opts: { accountId?: Id; date?: IsoDate }) =>
    change(id, kind === 'put' ? 'put' : 'receive', async (ctx, san, ws) => {
      const view = await viewOf(ctx.tx, id);
      const terms = termsOf(san);
      const due = kind === 'put' ? view.state?.toPutMinor : view.state?.toReceiveMinor;
      if (san.account_id === null || due === undefined || due === 0) throw new DomainError('san_invalid', { field: 'mine', reason: kind === 'put' ? 'nothing_to_put' : 'nothing_to_receive' });
      const schedules = await loadSchedules(ctx.tx, san.workspace_id, { includeEnded: true });
      const { put, hands } = partsOf(schedules, san.account_id);
      const rows = await loadOccurrences(ctx.tx, { workspaceId: san.workspace_id });
      const open = (kind === 'put' ? (put === null ? [] : [put]) : hands)
        .flatMap((s) => openOccurrences(s, rowsOf(rows, s.id), '2999-12-31').map((o) => ({ s, o })))
        .sort((a, b) => (a.o.dueDate < b.o.dueDate ? -1 : 1))[0];
      const mine = opts.accountId ?? open?.s[kind === 'put' ? 'accountId' : 'toAccountId'] ?? put?.accountId ?? hands[0]?.toAccountId;
      if (mine === undefined || mine === null) throw new DomainError('not_found', { entity: 'account', field: 'accountId' });
      const amountMinor = Math.min(due, kind === 'put' ? sanShare(terms) : sanPot(terms));
      const { items, changes } = await insertMovements(ctx, ws, [
        {
          fromAccountId: kind === 'put' ? mine : san.account_id,
          toAccountId: kind === 'put' ? san.account_id : mine,
          amountMinor,
          date: opts.date ?? ctx.clock.today(),
          description: open?.s.description ?? (kind === 'put' ? san.name : handName(san.name, view.state!.nextMine?.number ?? terms.mine[0]!)),
        },
      ]);
      const out = items[0]![0]!;
      if (open !== undefined) {
        await writeOccurrences(ctx, [{ scheduleId: open.s.id, dueDate: open.o.dueDate, status: 'posted', transactionId: out.id }]);
        changes.push({ entityId: open.s.id, path: `occurrence:${open.o.dueDate}`, old: rowsOf(rows, open.s.id).get(open.o.dueDate)?.status ?? null, new: out.id });
      }
      await record(ctx, san, { action: 'post', message: kind === 'put' ? 'audit.san.put' : 'audit.san.receive', params: { amountMinor, date: out.date }, changes });
    });

  return {
    list: (workspaceId, opts = {}) => readTx(deps, (tx) => loadSans(tx, { workspaceId, includeClosed: opts.includeClosed ?? false }, today())),
    get: (id) => readTx(deps, (tx) => viewOf(tx, id)),
    async totals(workspaceId) {
      const open = await readTx(deps, (tx) => loadSans(tx, { workspaceId, includeClosed: false }, today()));
      return { owedMinor: Money.sum(open.map((s) => s.state?.owedMinor ?? 0)), owingMinor: Money.sum(open.map((s) => s.state?.owingMinor ?? 0)) };
    },

    async create(input) {
      const organizer = input.organizer ?? false;
      const terms: SanTerms = {
        quotaMinor: input.quotaMinor, numbers: input.numbers, mine: [...input.mine].sort((a, b) => a - b), freq: input.freq, every: input.every ?? 1, days: input.days ?? null,
        startDate: input.startDate, priorRounds: input.priorRounds ?? 0,
      };
      assertDate(terms.startDate, { field: 'startDate' });
      const field = invalidSanField(terms, { organizer });
      if (field !== null) throw new DomainError('san_invalid', { field });
      const name = cleanSanName(input.name);
      const notes = (input.notes ?? '').trim();
      assertMaxLength(notes, MAX_NOTES_LENGTH, 'notes');
      return mutate(deps, input.workspaceId, 'sans.create', async (ctx) => {
        const ws = await loadWorkspaceContext(ctx.tx, input.workspaceId);
        if (ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId: input.workspaceId });
        assertHolder(ws, input.holderId ?? null);
        const changes: AuditRecordInput['changes'] = [];
        let accountId: Id | null = null;
        if (terms.mine.length > 0) {
          const from = await requireAccount(ctx.tx, input.accountId ?? '');
          if (from.held_for !== null || from.type === 'card') throw new DomainError('san_invalid', { field: 'accountId' });
          accountId = (await insertAccountTx(ctx, { workspaceId: input.workspaceId, name: freeAccountName(ws, name, null), type: 'other', color: null, icon: null, heldFor: 'san' })).id;
          ctx.touch('accounts');
          const { putMinor, receivedMinor } = sanOpening(terms);
          if (putMinor !== receivedMinor) {
            await insertOpeningTx(ctx, { workspaceId: input.workspaceId, accountId, opening: { amountMinor: Math.abs(putMinor - receivedMinor), direction: putMinor > receivedMinor ? 'in' : 'out', date: ctx.clock.today() } });
            ctx.touch('transactions');
          }
          // Con la cuenta recién creada: insertSchedule la busca en el contexto.
          const fresh = await loadWorkspaceContext(ctx.tx, input.workspaceId);
          const turns = sanTurns(terms);
          const common = { workspaceId: input.workspaceId, kind: 'transfer' as const, mode: 'confirm' as const };
          const next = turns[terms.priorRounds];
          if (next !== undefined) {
            const made = await insertSchedule(ctx, fresh, {
              ...common, accountId: from.id, toAccountId: accountId, amountMinor: sanShare(terms), description: name,
              rule: { ...sanRule(terms), startDate: next.date, maxTimes: terms.numbers - terms.priorRounds },
            });
            changes.push(...made.changes);
          }
          for (const t of turns.filter((x) => x.mine && x.number > terms.priorRounds)) {
            const made = await insertSchedule(ctx, fresh, {
              ...common, accountId, toAccountId: from.id, amountMinor: sanPot(terms), description: handName(name, t.number),
              rule: { freq: 'day', startDate: t.date, maxTimes: 1 },
            });
            changes.push(...made.changes);
          }
        }
        const at = ctx.clock.now().toISOString();
        const san: SanRecord = {
          id: ctx.ids.next(), workspace_id: input.workspaceId, account_id: accountId, name, holder_option_id: input.holderId ?? null, organizer: organizer ? 1 : 0,
          quota_minor: terms.quotaMinor, numbers: terms.numbers, mine: JSON.stringify(terms.mine), freq: terms.freq, every: terms.every, days: terms.days === null ? null : JSON.stringify(terms.days),
          start_date: terms.startDate, prior_rounds: terms.priorRounds, notes, closed_at: null, created_at: at, updated_at: at,
        };
        await ctx.tx.run(insertSql('sans'), recordValues('sans', san));
        ctx.touch('sans');
        for (const m of input.members ?? []) await writeMember(ctx, san, m);
        await record(ctx, san, {
          action: 'create',
          message: 'audit.san.create',
          params: { quotaMinor: terms.quotaMinor, numbers: terms.numbers },
          changes: [{ entityId: san.id, path: '*', new: { name, organizer, holderId: san.holder_option_id, accountId, ...terms, members: input.members ?? [] } }, ...changes],
        });
        return viewOf(ctx.tx, san.id);
      });
    },

    update: (id, patch) =>
      change(id, 'update', async (ctx, san, ws) => {
        const name = patch.name === undefined ? san.name : cleanSanName(patch.name);
        const holderId = patch.holderId === undefined ? san.holder_option_id : patch.holderId;
        const notes = patch.notes === undefined ? san.notes : patch.notes.trim();
        assertMaxLength(notes, MAX_NOTES_LENGTH, 'notes');
        assertHolder(ws, holderId);
        const changes: AuditRecordInput['changes'] = [];
        const push = (entityId: Id, path: string, old: unknown, next: unknown) => old !== next && changes.push({ entityId, path, old, new: next });
        push(id, 'name', san.name, name);
        push(id, 'holder_option_id', san.holder_option_id, holderId);
        push(id, 'notes', san.notes, notes);
        const at = ctx.clock.now().toISOString();
        const { put, hands } = partsOf(await loadSchedules(ctx.tx, san.workspace_id, { includeEnded: true }), san.account_id);
        if (patch.accountId !== undefined && san.account_id !== null) {
          const mine = await requireAccount(ctx.tx, patch.accountId);
          if (mine.workspace_id !== san.workspace_id) throw new DomainError('workspace_mismatch', { accountId: mine.id });
          if (mine.held_for !== null || mine.type === 'card') throw new DomainError('san_invalid', { field: 'accountId' });
          if (mine.archived_at !== null) throw new DomainError('account_archived', { accountId: mine.id });
          if (put !== null) push(put.id, 'account_id', put.accountId, mine.id);
          for (const h of hands) push(h.id, 'to_account_id', h.toAccountId, mine.id);
        }
        if (changes.length === 0) return;
        await ctx.tx.run('UPDATE sans SET name = ?, holder_option_id = ?, notes = ?, updated_at = ? WHERE id = ?', [name, holderId, notes, at, id]);
        ctx.touch('sans');
        if (san.account_id !== null) {
          const own = [...(put === null ? [] : [{ s: put, column: 'account_id', name, now: patch.accountId ?? put.accountId }]), ...hands.map((s) => ({ s, column: 'to_account_id', name: s.description.replace(san.name, name), now: patch.accountId ?? s.toAccountId }))];
          for (const o of own) await ctx.tx.run(`UPDATE schedules SET description = ?, ${o.column} = ?, updated_at = ? WHERE id = ?`, [o.name, o.now, at, o.s.id]);
          await ctx.tx.run('UPDATE accounts SET name = ?, updated_at = ? WHERE id = ?', [freeAccountName(ws, name, san.account_id), at, san.account_id]);
          ctx.touch('schedules', 'accounts');
        }
        await record(ctx, { ...san, name }, { action: 'edit', message: 'audit.san.edit', changes });
      }),

    setMember: (id, input) =>
      change(id, 'setMember', async (ctx, san) => {
        const before = await writeMember(ctx, san, input);
        if (before === null) return;
        await record(ctx, san, { action: 'edit', message: 'audit.san.member', params: { number: input.number, member: input.name.trim() }, changes: [{ entityId: id, path: `member:${input.number}`, old: before, new: input.name.trim() }] });
      }),

    setPaid: (id, { round, number, paid, on }) =>
      change(id, 'setPaid', async (ctx, san) => {
        if (Number(san.organizer) !== 1) throw new DomainError('san_invalid', { field: 'organizer' });
        const inRange = (n: number) => Number.isInteger(n) && n >= 1 && n <= Number(san.numbers);
        if (!inRange(round) || !inRange(number)) throw new DomainError('san_invalid', { field: 'numbers' });
        // Lo mío lo dice el dinero (`put`), no una marca.
        if (termsOf(san).mine.includes(number)) throw new DomainError('san_invalid', { field: 'number', reason: 'mine' });
        const date = paid ? (on ?? ctx.clock.today()) : null;
        if (date !== null) assertDate(date, { field: 'on' });
        const before = await ctx.tx.get<{ paid_on: string | null }>('SELECT paid_on FROM san_payments WHERE san_id = ? AND round = ? AND number = ?', [id, round, number]);
        if ((before?.paid_on ?? null) === date) return;
        await ctx.tx.run(
          `${insertSql('san_payments')} ON CONFLICT (san_id, round, number) DO UPDATE SET paid_on = excluded.paid_on, updated_at = excluded.updated_at`,
          recordValues('san_payments', { san_id: id, round, number, paid_on: date, updated_at: ctx.clock.now().toISOString() }),
        );
        ctx.touch('san_payments');
        await record(ctx, san, { action: 'edit', message: paid ? 'audit.san.paid' : 'audit.san.unpaid', params: { round, number }, changes: [{ entityId: id, path: `paid:${round}:${number}`, old: before?.paid_on ?? null, new: date }] });
      }),

    put: (id, opts = {}) => moveMoney(id, 'put', opts),
    receive: (id, opts = {}) => moveMoney(id, 'hand', opts),

    undoMove: (id, transactionId) =>
      change(id, 'undoMove', async (ctx, san, ws) => {
        const legs = legsOf(await loadOne(ctx.tx, transactionId));
        const own = legs.find((l) => l.accountId === san.account_id);
        if (own === undefined) throw new DomainError('not_found', { entity: 'transaction', id: transactionId });
        const ids = new Set(legs.map((l) => l.id));
        const rows = await loadOccurrences(ctx.tx, { workspaceId: san.workspace_id });
        const dates = [...rows].flatMap(([scheduleId, byDate]) =>
          [...byDate].flatMap(([dueDate, r]) => (r.status === 'posted' && r.transactionId !== null && ids.has(r.transactionId) ? [{ scheduleId, dueDate, transactionId: r.transactionId }] : [])),
        );
        const changes = await voidMovements(ctx, ws.closedThrough, [transactionId]);
        if (changes.length === 0 && dates.length === 0) return;
        await writeOccurrences(ctx, dates.map(({ scheduleId, dueDate }) => ({ scheduleId, dueDate, status: 'pending' })));
        changes.unshift(...dates.map((d) => ({ entityId: d.scheduleId, path: `occurrence:${d.dueDate}`, old: d.transactionId, new: 'pending' })));
        await record(ctx, san, { action: 'void', message: own.direction === 'in' ? 'audit.san.put_undo' : 'audit.san.receive_undo', params: { amountMinor: own.amountMinor, date: own.date }, changes });
      }),

    close: (id, opts = {}) =>
      change(id, 'close', async (ctx, san, ws) => {
        const { state } = await viewOf(ctx.tx, id);
        const position = state === null ? 0 : state.owedMinor - state.owingMinor;
        const changes: AuditRecordInput['changes'] = [];
        const untouched = opts.undoCreate === true && (await ctx.tx.get("SELECT id FROM transactions WHERE account_id = ? AND status = 'active' AND kind <> 'opening'", [san.account_id])) === undefined;
        if (untouched) {
          const opening = await ctx.tx.get<{ id: Id }>("SELECT id FROM transactions WHERE account_id = ? AND status = 'active' AND kind = 'opening'", [san.account_id]);
          if (opening !== undefined) changes.push(...(await voidMovements(ctx, ws.closedThrough, [opening.id])));
        }
        const lost = position !== 0 && !untouched;
        if (lost) {
          if (opts.writeOff !== true) throw new DomainError('san_open_position', { positionMinor: position });
          const made = await insertMovements(ctx, ws, [{ accountId: san.account_id!, kind: position > 0 ? 'expense' : 'income', amountMinor: Math.abs(position), date: ctx.clock.today(), description: san.name }]);
          changes.push(...made.changes);
        }
        const at = ctx.clock.now().toISOString();
        await ctx.tx.run('UPDATE sans SET closed_at = ?, updated_at = ? WHERE id = ?', [at, at, id]);
        ctx.touch('sans');
        if (san.account_id !== null) {
          const { put, hands } = partsOf(await loadSchedules(ctx.tx, san.workspace_id, { includeEnded: false }), san.account_id);
          for (const s of [...(put === null ? [] : [put]), ...hands]) {
            await ctx.tx.run('UPDATE schedules SET ended_at = ?, updated_at = ? WHERE id = ?', [at, at, s.id]);
            changes.push({ entityId: s.id, path: 'ended_at', old: null, new: at });
          }
          await ctx.tx.run('UPDATE accounts SET archived_at = ?, updated_at = ? WHERE id = ?', [at, at, san.account_id]);
          ctx.touch('schedules', 'accounts');
        }
        await record(ctx, san, { action: 'end', message: lost ? 'audit.san.write_off' : 'audit.san.close', params: { amountMinor: lost ? Math.abs(position) : 0 }, changes: [{ entityId: id, path: 'closed_at', old: null, new: at }, ...changes] });
      }),

    reopen: (id) =>
      change(
        id,
        'reopen',
        async (ctx, san, ws) => {
          if (san.closed_at === null) return;
          const at = ctx.clock.now().toISOString();
          const changes: AuditRecordInput['changes'] = [{ entityId: id, path: 'closed_at', old: san.closed_at, new: null }];
          await ctx.tx.run('UPDATE sans SET closed_at = NULL, updated_at = ? WHERE id = ?', [at, id]);
          ctx.touch('sans');
          if (san.account_id !== null) {
            const { put, hands } = partsOf(await loadSchedules(ctx.tx, san.workspace_id, { includeEnded: true }), san.account_id);
            for (const s of [...(put === null ? [] : [put]), ...hands].filter((x) => x.endedAt !== null)) {
              await ctx.tx.run('UPDATE schedules SET ended_at = NULL, updated_at = ? WHERE id = ?', [at, s.id]);
              changes.push({ entityId: s.id, path: 'ended_at', old: s.endedAt, new: null });
            }
            await ctx.tx.run('UPDATE accounts SET archived_at = NULL, name = ?, updated_at = ? WHERE id = ?', [freeAccountName(ws, san.name, san.account_id), at, san.account_id]);
            ctx.touch('schedules', 'accounts');
            changes.push(...(await undoWriteOff(ctx, san, at)), ...(await restoreOpening(ctx, ws, san, at)));
          }
          await record(ctx, san, { action: 'reopen', message: 'audit.san.reopen', changes });
        },
        { closed: true },
      ),
  };
}

/** Escribe el nombre de un número. Devuelve el que había, o null si no cambia nada. */
async function writeMember(ctx: UowCtx, san: Pick<SanRecord, 'id' | 'numbers'>, input: { number: number; name: string }): Promise<string | null> {
  if (!Number.isInteger(input.number) || input.number < 1 || input.number > Number(san.numbers)) throw new DomainError('san_invalid', { field: 'numbers' });
  const name = input.name.trim();
  assertMaxLength(name, MAX_LABEL_LENGTH, 'label');
  const before = (await ctx.tx.get<{ name: string }>('SELECT name FROM san_members WHERE san_id = ? AND number = ?', [san.id, input.number]))?.name ?? '';
  if (before === name) return null;
  await ctx.tx.run(
    `${insertSql('san_members')} ON CONFLICT (san_id, number) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
    recordValues('san_members', { san_id: san.id, number: input.number, name, updated_at: ctx.clock.now().toISOString() }),
  );
  ctx.touch('san_members');
  return before;
}

/** Quitarlo recién creado le anuló su saldo de partida: al abrirlo vuelve con él. */
async function restoreOpening(ctx: UowCtx, ws: WorkspaceContext, san: SanRecord, at: Timestamp): Promise<AuditRecordInput['changes']> {
  const opening = await ctx.tx.get<{ id: string; date: string }>("SELECT id, date FROM transactions WHERE account_id = ? AND status = 'voided' AND kind = 'opening'", [san.account_id]);
  if (opening === undefined) return [];
  assertOpenDates(ws.closedThrough, [opening.date]);
  await ctx.tx.run("UPDATE transactions SET status = 'active', void_reason = NULL, voided_at = NULL, updated_at = ? WHERE id = ?", [at, opening.id]);
  ctx.touch('transactions');
  return [{ entityId: opening.id, path: 'status', old: 'voided', new: 'active' }];
}

/** Lo que se dio por perdido al cerrar deja de estarlo: es el único gasto o ingreso que puede haber en la cuenta de un san. */
async function undoWriteOff(ctx: UowCtx, san: SanRecord, at: Timestamp): Promise<AuditRecordInput['changes']> {
  const lost = await ctx.tx.all<{ id: string }>("SELECT id FROM transactions WHERE account_id = ? AND status = 'active' AND kind IN ('income', 'expense')", [san.account_id]);
  for (const { id } of lost) {
    await ctx.tx.run("UPDATE transactions SET status = 'voided', void_reason = ?, voided_at = ?, updated_at = ? WHERE id = ?", [san.name, at, at, id]);
  }
  if (lost.length > 0) ctx.touch('transactions');
  const papers = await settleTargets(ctx, lost.map((x) => x.id));
  return [...lost.map(({ id }) => ({ entityId: id, path: 'status', old: 'active', new: 'voided' })), ...papers];
}
