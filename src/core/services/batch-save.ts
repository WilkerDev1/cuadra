// Ensayar y guardar un lote (ARCHITECTURE.md 3.5): el único camino para filas de clases y cuentas mezcladas; la captura
// de una sola clase (batches.capture) es un caso suyo. Guardar a medias no pierde nada: lo que está bien entra en un lote,
// en una transacción y con una acción de historial; lo demás vuelve con su fila y su motivo, incluido lo que solo se sabe
// al escribir (mes cerrado, cuenta archivada entre tanto). Completar añade al mismo lote, porque el total es del papel.
import { DomainError, type ErrorCode } from '../errors';
import { batchBalanced } from '../facts';
import { transferTax as transferTaxOn } from '../fiscal/do/rates';
import { MAX_MINOR, Money, type MoneyParseError } from '../money';
import { paperHint, paperSum, type PaperHint, type PaperItem, type PaperMode, type PaperRule, type PaperSum } from '../paper-sum';
import type { SqlExecutor } from '../ports';
import { requiredFields } from '../required';
import type { TaxInput } from '../tax-math';
import type { BatchPaper, FieldType, FieldValues, Id, IsoDate, Minor, Mutation, Warning } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { controlMeta, metaWithControl, papersOf, type ControlMeta } from './batch-paper';
import { readWsSetting, writeWsSetting, type CaptureDrafts } from './settings';
import type { AuditRecordInput } from './audit';
import { appendToBatch, draftProblem, insertBatch, type CreateManyDraft, type CreateManyInput, type TransferDraft, type TxDraft } from './transactions';
import { assertAccount, assertAmount, computeWarnings, draftLegs, isStorableDate, loadWorkspaceContext, normalizeValues, resolveForeignAccounts, type WorkspaceContext } from './validation';

export interface BatchRow {
  /** Sin decirlo, la del lote. */
  kind?: 'income' | 'expense' | 'transfer';
  /** En unidad menor, o como se escribió («1,250.50», «150+75»). */
  amount?: string | Minor | null;
  /** La cuenta de la fila; sin ella, la de arriba. En una transferencia, de dónde sale. */
  accountId?: Id | null;
  toAccountId?: Id | null;
  date?: IsoDate;
  description?: string;
  notes?: string;
  values?: FieldValues;
  taxes?: readonly TaxInput[];
  /** El monto es una propuesta (el de siempre, el del lote que se repite): ni suma ni se guarda hasta confirmarlo. */
  proposed?: boolean;
  /** El 0.15 % de esta fila; sin decirlo, lo que la persona tenga puesto. */
  transferTax?: boolean;
}

export interface BatchInput {
  workspaceId: Id;
  /** Completar este lote: las filas se le añaden y el total y el modo son los suyos. */
  batchId?: Id;
  /** La cuenta que se dice arriba; `null`: cada fila dice la suya. */
  accountId: Id | null;
  /** La clase de las filas que no la dicen. */
  kind?: 'income' | 'expense';
  /** La fecha de las filas que no la dicen. */
  date: IsoDate;
  label?: string;
  /** El total del papel. Negativo solo con `mode: 'net'`: una mezcla en la que salió más de lo que entró. */
  controlTotalMinor?: Minor | null;
  /** Se vio que no cuadra y se guarda así. */
  acceptControlMismatch?: boolean;
  mode?: PaperMode;
  rows: readonly BatchRow[];
  /** Campos que no pueden faltar; sin decirlos, los de `capture.required`. */
  required?: readonly Id[];
  /** Cómo se llama la línea del 0.15 %, con «{rate}» donde va la tasa. Sin esto no se añade ninguna. */
  transferTax?: { label: string };
  /** Cuántas filas se queda la pantalla sin mandar: con alguna, un descuadre no se da por aceptado. */
  leftOut?: number;
  /**
   * El borrador de donde salen las filas. Lo guardado se quita de él en la misma transacción: si la app se cierra justo
   * después, al volver no está dos veces. `rows[i]` es la posición en el borrador de la fila `i` de aquí.
   */
  draft?: { slot: keyof CaptureDrafts; rows: readonly number[] };
}

/** Lo que le falta a una fila: el nombre del dato, o el campo que este espacio exige. */
export type BatchMissing = 'amount' | 'kind' | 'account' | 'to' | 'description' | `field:${Id}`;
export type BatchRowState = 'blank' | 'ready' | 'incomplete' | 'error' | 'proposed';
export type BatchRowProblem = ErrorCode | MoneyParseError;

export interface BatchRowCheck {
  index: number;
  state: BatchRowState;
  /** El monto leído; `null` si no hay o no se entiende. */
  amountMinor: Minor | null;
  missing?: BatchMissing[];
  /** Por qué no se puede guardar. En una propuesta, por qué no se podrá al confirmarla. */
  error?: BatchRowProblem;
  /** El 0.15 % que se anotará con ella, aparte del papel. */
  transferTax?: { amountMinor: Minor; rateBp: number };
}

export interface BatchCounts {
  /** Las que cuentan: entran en la suma y se guardarían. */
  ready: number;
  /** Con monto, pero les falta algo. */
  incomplete: number;
  /** Con algo escrito y sin monto todavía. */
  noAmount: number;
  error: number;
  /** Propuestas sin confirmar. */
  proposed: number;
}

export interface BatchPreview {
  /** Lo que sumará el papel: lo ya guardado del lote más las filas listas. */
  paper: PaperSum;
  controlMinor: Minor | null;
  /** suma − total; `null` sin total. */
  differenceMinor: Minor | null;
  counts: BatchCounts;
  /** «Cuadra», y es verdad: hay total, la suma es esa y no queda ninguna fila a medias, sin monto, con error, propuesta ni retenida (`leftOut`). */
  squared: boolean;
  /** La única explicación de que no cuadre, si la hay. */
  hint: PaperHint | null;
  /** Una por fila mandada, en su orden. */
  rows: BatchRowCheck[];
}

export type BatchRowError = { index: number; error: BatchRowProblem };

export type BatchSaveResult =
  | {
      status: 'saved';
      batchId: Id;
      /** Se añadió a un lote que ya estaba. */
      appended: boolean;
      savedRowIndexes: number[];
      /** Un id por fila guardada, en el orden de `savedRowIndexes` (transferencia: su lado de salida). */
      ids: Id[];
      /** Todo lo que se anotó, también el otro lado de una transferencia y el 0.15 %: lo que «Deshacer» anula. */
      movementIds: Id[];
      /** Las filas que no se guardaron, con lo que les pasa. */
      rows: BatchRowCheck[];
      rowErrors: BatchRowError[];
      warnings: Array<{ index: number; warnings: Warning[] }>;
    }
  /** Nada guardado: ni contando lo que hay que arreglar suma lo que dice el papel, y no se ha aceptado. */
  | { status: 'control_mismatch'; sumMinor: Minor; controlTotalMinor: Minor; differenceMinor: Minor; rows: BatchRowCheck[]; rowErrors: BatchRowError[] }
  | { status: 'nothing_to_save'; rows: BatchRowCheck[]; rowErrors: BatchRowError[] };

// ── Leer las filas ───────────────────────────────────────────────────────────────────

const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const isEmptyRow = (row: BatchRow) =>
  isBlank(row.amount) && isBlank(row.description) && isBlank(row.notes) && row.proposed !== true && Object.values(normalizeValues(row.values)).every((v) => v === null);

interface ReadyRow {
  index: number;
  draft: CreateManyDraft;
  tax: CreateManyDraft | null;
}

/** El lote que se completa, como está. */
interface Existing {
  id: Id;
  accountId: Id | null;
  label: string;
  column: number | null;
  meta: string | null;
  paper: BatchPaper;
  /** Cuántos movimientos vivos tiene. Sin ninguno (se deshizo o se anuló) no se le añade: nace otro como él. */
  live: number;
}

async function loadExisting(tx: SqlExecutor, workspaceId: Id, batchId: Id): Promise<Existing> {
  const r = await tx.get<{ workspace_id: Id; account_id: Id | null; source: string; label: string; control_total_minor: number | null; control_mismatch_accepted: number; meta: string | null; live: number }>(
    `SELECT b.workspace_id, b.account_id, b.source, b.label, b.control_total_minor, b.control_mismatch_accepted, b.meta,
       (SELECT COUNT(*) FROM transactions t WHERE t.batch_id = b.id AND t.status = 'active') AS live
     FROM batches b WHERE b.id = ?`,
    [batchId],
  );
  if (r === undefined || r.source !== 'capture') throw new DomainError('not_found', { entity: 'batch', id: batchId });
  if (r.workspace_id !== workspaceId) throw new DomainError('workspace_mismatch', { batchId });
  const papers = await papersOf(tx, workspaceId, [{ id: batchId, accountId: r.account_id, control: r.control_total_minor, accepted: Number(r.control_mismatch_accepted) === 1, meta: r.meta }]);
  return { id: batchId, accountId: r.account_id, label: r.label, column: r.control_total_minor, meta: r.meta, paper: papers.get(batchId)!, live: Number(r.live) };
}

/** El 0.15 % de un pago por transferencia desde el banco: las mismas condiciones que al anotar uno solo. */
function taxOf(ws: WorkspaceContext, draft: CreateManyDraft): { amountMinor: Minor; rateBp: number } | null {
  if (draft.kind !== 'expense' || ws.workspace.currency_code !== 'DOP') return null;
  const type = ws.accounts.get(draft.accountId)?.type;
  if (type !== 'bank' && type !== 'savings') return null;
  for (const field of ws.fields.values()) {
    if (field.role !== 'payment_method' || field.deactivated_at !== null) continue;
    const value = draft.values?.[field.id];
    if (value?.type !== 'list' || ws.options.get(value.optionId)?.key !== 'transferencia') return null;
    const tax = transferTaxOn({ kind: 'third_party', amountMinor: draft.amountMinor, date: draft.date });
    return tax.amountMinor > 0 ? { amountMinor: tax.amountMinor, rateBp: tax.rateBp } : null;
  }
  return null;
}

/** La línea del papel que es (o habría sido) una fila, con lo que se entienda de ella. */
const itemOf = (kind: 'income' | 'expense' | 'transfer', accountId: Id, to: Id | null, amountMinor: Minor): PaperItem | null =>
  kind !== 'transfer' ? { kind, accountId, amountMinor } : to === null ? null : { kind, fromAccountId: accountId, toAccountId: to, amountMinor };

interface Reading {
  ws: WorkspaceContext;
  batch: Existing | null;
  /** Se añade a `batch`; si no, nace un lote (quizá como `batch`, que se quedó sin movimientos). */
  appending: boolean;
  accountId: Id | null;
  label: string;
  mode: PaperMode;
  rule: PaperRule;
  control: Minor | null;
  checks: BatchRowCheck[];
  ready: ReadyRow[];
  /** Las líneas de todo lo que se quiere guardar, también lo que hoy no entra. */
  intended: PaperItem[];
}

async function readRows(tx: SqlExecutor, deps: Pick<CoreDeps, 'locale'>, input: BatchInput, opts: { withVolume?: boolean } = {}): Promise<Reading> {
  const ws = await loadWorkspaceContext(tx, input.workspaceId, opts);
  const batch = input.batchId === undefined ? null : await loadExisting(tx, input.workspaceId, input.batchId);
  const accountId = batch === null ? input.accountId : batch.accountId;
  await resolveForeignAccounts(tx, ws, [accountId, ...input.rows.flatMap((r) => [r.accountId, r.toAccountId])].filter((id): id is Id => typeof id === 'string'));
  const required = input.required ?? (await readWsSetting(tx, input.workspaceId, 'capture.required'));
  const taxUsual = input.transferTax !== undefined && (await readWsSetting(tx, input.workspaceId, 'capture.transferTax')) === 'on';
  return checkRows(ws, deps.locale, input, { batch, required, taxUsual });
}

/** Las reglas de cada fila sobre lo ya leído: no toca la base. */
function checkRows(ws: WorkspaceContext, locale: string, input: BatchInput, known: { batch: Existing | null; required: readonly Id[]; taxUsual: boolean }): Reading {
  const { batch, required, taxUsual } = known;
  const appending = batch !== null && batch.live > 0;
  const accountId = batch === null ? input.accountId : batch.accountId;
  if (accountId !== null) assertAccount(ws, accountId, { isNew: false });

  const mode: PaperMode = batch === null ? (input.mode ?? 'net') : batch.paper.rule === 'unsigned' ? 'net' : batch.paper.rule;
  const control = batch === null ? (input.controlTotalMinor ?? null) : batch.paper.controlMinor;
  if (control !== null) {
    assertAmount(Math.abs(control), { field: 'controlTotalMinor' });
    if (control < 0 && mode !== 'net') throw new DomainError('invalid_amount', { field: 'controlTotalMinor' });
  }

  const currency = {
    code: ws.workspace.currency_code,
    minorDigits: (ws.workspace.minor_digits === 0 || ws.workspace.minor_digits === 3 ? ws.workspace.minor_digits : 2) as 0 | 2 | 3,
    ...(ws.workspace.currency_symbol ? { symbol: ws.workspace.currency_symbol } : {}),
  };
  const fields = [...ws.fields.values()].map((f) => ({ id: f.id, type: f.type as FieldType, active: f.deactivated_at === null, applies: f.applies_to }));
  const must = requiredFields(fields, required);

  const checks: BatchRowCheck[] = [];
  const ready: ReadyRow[] = [];
  const intended: PaperItem[] = [];
  let running = 0n;
  input.rows.forEach((row, index) => {
    const check: BatchRowCheck = { index, state: 'blank', amountMinor: null };
    checks.push(check);
    if (isEmptyRow(row)) return;
    const proposed = row.proposed === true;
    const fail = (error: BatchRowProblem) => {
      check.state = proposed ? 'proposed' : 'error';
      check.error = error;
    };

    const missing: BatchMissing[] = [];
    let amountError: BatchRowProblem | null = null;
    if (typeof row.amount === 'number') {
      if (Money.isValidAmount(row.amount)) check.amountMinor = row.amount;
      else amountError = 'invalid_amount';
    } else if (typeof row.amount === 'string' && row.amount.trim() !== '') {
      const parsed = Money.parseExpression(row.amount, { locale, currency });
      if (parsed.ok) check.amountMinor = parsed.value;
      else amountError = parsed.error;
    } else missing.push('amount');

    const kind = row.kind ?? input.kind;
    const account = row.accountId ?? accountId;
    const to = row.toAccountId ?? null;
    const description = (row.description ?? '').trim();
    if (kind === undefined) missing.push('kind');
    if (account === null) missing.push('account');
    if (kind === 'transfer' && to === null) missing.push('to');
    if (description === '') missing.push('description');
    if (kind === 'income' || kind === 'expense') {
      const side = kind === 'income' ? 'in' : 'out';
      const values = normalizeValues(row.values);
      for (const f of must) if ((f.applies === 'both' || f.applies === side) && (values[f.id] ?? null) === null) missing.push(`field:${f.id}`);
    }
    // Lo que la fila quiere poner en el papel, aunque hoy no entre: decide si el papel entero cuadra.
    const item = proposed || check.amountMinor === null || kind === undefined || account === null || (kind !== 'income' && kind !== 'expense' && kind !== 'transfer') ? null : itemOf(kind, account, to, check.amountMinor);
    if (item !== null) intended.push(item);

    if (amountError !== null) return fail(amountError);
    if (missing.length > 0) {
      check.state = proposed ? 'proposed' : 'incomplete';
      check.missing = missing;
      return;
    }
    const date = row.date ?? input.date;
    if (!isStorableDate(date)) return fail('invalid_date');
    if (kind !== 'income' && kind !== 'expense' && kind !== 'transfer') return fail('kind_change_forbidden');
    const common = { amountMinor: check.amountMinor!, date, description, notes: (row.notes ?? '').trim(), ...(row.values ? { values: row.values } : {}) };
    const draft: CreateManyDraft =
      kind === 'transfer'
        ? { kind, fromAccountId: account!, toAccountId: to!, ...common }
        : { kind, accountId: account!, ...common, ...(row.taxes === undefined ? {} : { taxes: row.taxes }) };
    const problem = draftProblem(ws, draft);
    if (problem !== null) return fail(problem);

    const tax = input.transferTax !== undefined && (row.transferTax ?? taxUsual) ? taxOf(ws, draft) : null;
    if (tax !== null) check.transferTax = tax;
    if (proposed) {
      check.state = 'proposed';
      return;
    }
    const moved = BigInt(common.amountMinor) * (kind === 'transfer' ? 2n : 1n) + BigInt(tax?.amountMinor ?? 0);
    if (running + moved > BigInt(MAX_MINOR)) return fail('too_large');
    running += moved;
    check.state = 'ready';
    ready.push({
      index,
      draft,
      tax:
        tax === null
          ? null
          : { kind: 'expense', accountId: account!, amountMinor: tax.amountMinor, date, description: input.transferTax!.label.replace('{rate}', (tax.rateBp / 100).toFixed(2)) },
    });
  });

  return { ws, batch, appending, accountId, label: batch?.label ?? (input.label ?? '').trim(), mode, rule: appending ? batch.paper.rule : mode, control, checks, ready, intended };
}

/** Las filas listas como líneas del papel. */
const readyItems = (reading: Reading, input: BatchInput): PaperItem[] =>
  reading.ready.map(({ index }) => {
    const row = input.rows[index]!;
    const kind = (row.kind ?? input.kind)!;
    return itemOf(kind, (row.accountId ?? reading.accountId)!, row.toAccountId ?? null, reading.checks[index]!.amountMinor!)!;
  });

const savedItems = (reading: Reading): readonly PaperItem[] => (reading.appending ? reading.batch!.paper.items : []);

const countsOf = (checks: readonly BatchRowCheck[]): BatchCounts => {
  const counts: BatchCounts = { ready: 0, incomplete: 0, noAmount: 0, error: 0, proposed: 0 };
  for (const c of checks) if (c.state !== 'blank') counts[c.state === 'incomplete' && c.amountMinor === null ? 'noAmount' : c.state] += 1;
  return counts;
};

/** El código de una fila que no se guardó. Lo que le falta y no tiene código propio se lee en `missing`. */
const problemOf = (c: BatchRowCheck): BatchRowProblem | null =>
  c.state === 'error' ? c.error! : c.state !== 'incomplete' ? null : c.missing![0] === 'amount' ? 'empty' : c.missing!.includes('description') ? 'description_required' : null;
const rowErrorsOf = (checks: readonly BatchRowCheck[]): BatchRowError[] =>
  checks.flatMap((c) => {
    const error = problemOf(c);
    return error === null ? [] : [{ index: c.index, error }];
  });
const unsaved = (checks: readonly BatchRowCheck[]) => checks.filter((c) => c.state !== 'blank' && c.state !== 'ready');

export async function previewBatch(deps: CoreDeps, input: BatchInput): Promise<BatchPreview> {
  return readTx(deps, async (tx) => {
    const reading = await readRows(tx, deps, input);
    const added = readyItems(reading, input);
    const paper = paperSum([...savedItems(reading), ...added], reading.accountId, reading.rule);
    const { control, checks } = reading;
    const counts = countsOf(checks);
    const difference = control === null ? null : paper.sumMinor - control;
    const settled = counts.incomplete + counts.noAmount + counts.error + counts.proposed + (input.leftOut ?? 0) === 0;
    const written = counts.ready > 0 || reading.appending;
    const hint =
      control === null || difference === 0 || !settled || counts.ready === 0
        ? null
        : paperHint(
            added.map((item, i) => {
              const index = reading.ready[i]!.index;
              const row = input.rows[index]!;
              return { item, index, key: `${(row.description ?? '').trim()} ${row.date ?? input.date}` };
            }),
            reading.accountId,
            reading.rule,
            control,
            savedItems(reading),
          );
    return { paper, controlMinor: control, differenceMinor: difference, counts, squared: difference === 0 && settled && written, hint, rows: checks };
  });
}

// ── Guardar ──────────────────────────────────────────────────────────────────────────

/** Quita del borrador lo que se acaba de guardar; lo que queda recuerda a qué lote va. */
async function pruneDraft(ctx: UowCtx, input: BatchInput, batchId: Id, saved: readonly number[]): Promise<void> {
  if (input.draft === undefined) return;
  const drafts = await readWsSetting(ctx.tx, input.workspaceId, 'capture.draft');
  const { slot } = input.draft;
  const current = drafts[slot];
  if (current === undefined) return;
  const gone = new Set(saved.flatMap((i) => input.draft!.rows[i] ?? []));
  const kept = <T>(list: readonly T[]) => list.filter((_, i) => !gone.has(i));
  const left = 'lines' in current ? { ...current, lines: kept(current.lines), batchId } : { ...current, rows: kept<unknown>(current.rows) as typeof current.rows, batchId };
  const next: CaptureDrafts = { ...drafts, [slot]: left };
  if (('lines' in left ? left.lines : left.rows).length === 0) delete next[slot];
  await writeWsSetting(ctx, input.workspaceId, 'capture.draft', next);
}

/** Los borradores de las filas listas, cada una seguida de su 0.15 %, que se anota y no está en el papel. */
function draftsOf(ready: readonly ReadyRow[]): { drafts: CreateManyDraft[]; aside: number[]; at: number[] } {
  const drafts: CreateManyDraft[] = [];
  const aside: number[] = [];
  const at = ready.map((r) => {
    const own = drafts.push(r.draft) - 1;
    if (r.tax !== null) aside.push(drafts.push(r.tax) - 1);
    return own;
  });
  return { drafts, aside, at };
}

/** Un lote nuevo que no cuadra ni con lo que falta por arreglar no se guarda sin que se diga que sí: cuánto suma, o `null` si entra. */
function refusedSum(reading: Reading, input: BatchInput): Minor | null {
  const { appending, control, intended, accountId, rule } = reading;
  if (appending || control === null || input.acceptControlMismatch === true) return null;
  const whole = paperSum(intended, accountId, rule).sumMinor;
  return whole === control ? null : whole;
}

/** Con filas fuera, un descuadre no queda aceptado. */
const accepts = (input: BatchInput, reading: Reading): boolean => input.acceptControlMismatch === true && unsaved(reading.checks).length === 0 && (input.leftOut ?? 0) === 0;

/** El lote nuevo que se crea con las filas listas. */
function newBatch(reading: Reading, input: BatchInput): Omit<CreateManyInput, 'audit'> {
  const { drafts, aside } = draftsOf(reading.ready);
  const { accountId, label, control, mode } = reading;
  return {
    workspaceId: input.workspaceId,
    batch: { source: 'capture', accountId, label, controlTotalMinor: control, controlMismatchAccepted: accepts(input, reading), keepMismatch: true, mode },
    drafts,
    aside,
  };
}

/** La entrada de historial de lo guardado: un lote nuevo o lo que se le añade a uno. */
function savedEntry(reading: Reading, input: BatchInput, saved: { batchId: Id; added: Minor; changes: AuditRecordInput['changes'] }): AuditRecordInput {
  const { drafts, aside } = draftsOf(reading.ready);
  const kinds = new Set(drafts.filter((_, i) => !aside.includes(i)).map((d) => d.kind));
  const only = kinds.size === 1 ? [...kinds][0] : undefined;
  const { appending, accountId, control, label } = reading;
  return {
    workspaceId: input.workspaceId,
    action: 'batch_create',
    entityType: 'batch',
    entityId: saved.batchId,
    accountId,
    batchId: saved.batchId,
    message: appending ? 'audit.batch.append' : 'audit.batch.capture',
    params: {
      count: drafts.length,
      sumMinor: saved.added,
      ...(only === 'income' || only === 'expense' ? { kind: only } : {}),
      source: 'capture',
      label,
      ...(appending ? {} : { controlTotalMinor: control, controlMismatchAccepted: accepts(input, reading) && control !== null && control !== saved.added }),
    },
    changes: saved.changes,
  };
}

/**
 * Lo que `saveBatch` guardaría con un lote nuevo y todas sus filas, sin escribir: la carga en bloque del ejemplo
 * (demo-bulk.ts) junta muchos y los guarda de una vez. Lanza si alguna fila no entra o si no cuadra sin decirlo.
 */
export function planCapture(ws: WorkspaceContext, locale: string, input: BatchInput): { batch: Omit<CreateManyInput, 'audit'>; entry: (batchId: Id, sumMinor: Minor) => AuditRecordInput } {
  const reading = checkRows(ws, locale, input, { batch: null, required: input.required ?? [], taxUsual: false });
  const left = unsaved(reading.checks);
  if (reading.ready.length === 0 || left.length > 0) throw new DomainError('batch_empty', { left: left.length });
  const whole = refusedSum(reading, input);
  if (whole !== null) throw new DomainError('control_total_mismatch', { sumMinor: whole, controlTotalMinor: reading.control, differenceMinor: whole - reading.control! });
  return { batch: newBatch(reading, input), entry: (batchId, added) => savedEntry(reading, input, { batchId, added, changes: [] }) };
}

export async function saveBatch(deps: CoreDeps, input: BatchInput, as: 'capture' | 'save' = 'save'): Promise<Mutation<BatchSaveResult>> {
  // Cada camino sale con su motivo: quien mira el evento distingue la captura de siempre.
  return mutate(deps, input.workspaceId, as === 'capture' ? 'batches.capture' : 'batches.save', async (ctx): Promise<BatchSaveResult> => {
    const reading = await readRows(ctx.tx, deps, input, { withVolume: true });
    const { batch, appending, accountId, mode, rule, control, checks, ready } = reading;
    const rows = unsaved(checks);
    const rowErrors = rowErrorsOf(checks);
    if (ready.length === 0) return { status: 'nothing_to_save', rows, rowErrors };

    const whole = refusedSum(reading, input);
    if (whole !== null) return { status: 'control_mismatch', sumMinor: whole, controlTotalMinor: control!, differenceMinor: whole - control!, rows, rowErrors };
    const accept = accepts(input, reading);

    // Los avisos, con el saldo corriendo en el orden de las filas y antes de escribir.
    const legsOf = (d: CreateManyDraft) => draftLegs(d as TxDraft | TransferDraft);
    const legs = ready.map((r) => ({ legs: [...legsOf(r.draft), ...(r.tax === null ? [] : legsOf(r.tax))] }));
    const perRow = await computeWarnings(ctx.tx, legs, { today: ctx.clock.today() });

    const { drafts, aside, at } = draftsOf(ready);
    const quiet = { ...ctx, warn: () => undefined }; // los avisos van por fila, no en la mutación

    let batchId: Id;
    let changes: Awaited<ReturnType<typeof appendToBatch>>['changes'] = [];
    let added: Minor;
    let written: Pick<Awaited<ReturnType<typeof appendToBatch>>, 'ids' | 'transactions'>;
    if (appending) {
      const before = batch!.paper;
      batchId = batch!.id;
      const appended = await appendToBatch(quiet, input.workspaceId, batchId, drafts);
      written = appended;
      changes = appended.changes;
      const asideIds = aside.map((i) => appended.ids[i]!);
      const addedItems = readyItems(reading, input);
      added = paperSum(addedItems, accountId, rule).sumMinor;
      const sum = paperSum([...before.items, ...addedItems], accountId, rule).sumMinor;
      const mismatch = control !== null && control !== sum;
      const old = controlMeta(batch!.meta);
      const acceptedSums = old?.accepted ?? (before.accepted ? [before.sumMinor] : []);
      const accepted = mismatch && accept ? [...acceptedSums, sum] : acceptedSums;
      // Un lote de antes del modo lo sigue siendo: solo si hay algo que recordar.
      if (old !== null || accepted.length > 0 || asideIds.length > 0) {
        const next: ControlMeta = {
          ...old,
          mode,
          ...(control !== null && control < 0 ? { negative: true } : {}),
          ...(accepted.length > 0 ? { accepted } : {}),
          ...(asideIds.length > 0 ? { aside: [...(old?.aside ?? []), ...asideIds] } : {}),
        };
        await ctx.tx.run('UPDATE batches SET meta = ?, control_mismatch_accepted = ? WHERE id = ?', [metaWithControl(batch!.meta, next), mismatch && accepted.includes(sum) ? 1 : 0, batchId]);
      }
      ctx.touch('batches');
      ctx.fact(batchBalanced(batchId, sum, control));
    } else {
      const result = await insertBatch(quiet, newBatch(reading, input), undefined, { ws: reading.ws, rowWarnings: true });
      written = result;
      batchId = result.batchId;
      added = result.sumMinor;
    }

    const saved = ready.map((r) => r.index);
    await ctx.audit.record(ctx.tx, savedEntry(reading, input, { batchId, added, changes }));
    await pruneDraft(ctx, input, batchId, saved);
    return {
      status: 'saved',
      batchId,
      appended: appending,
      savedRowIndexes: saved,
      ids: at.map((i) => written.ids[i]!),
      movementIds: written.transactions.map((t) => t.id),
      rows,
      rowErrors,
      warnings: ready.map((r, i) => ({ index: r.index, warnings: perRow[i] ?? [] })).filter((w) => w.warnings.length > 0),
    };
  });
}
