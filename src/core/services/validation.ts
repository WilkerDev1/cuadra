// Validaciones duras y suaves de movimientos (ARCHITECTURE.md 3.5, pruebas 83–85). Interno: lo usan
// transactions, batches e importCsv dentro de su transacción.
//
// - Duras: lanzan DomainError antes de escribir (invalid_amount, invalid_date, description_required,
//   account_archived, workspace_archived, workspace_mismatch, field_inactive, option_inactive…). Las del
//   esquema (UNIQUE, CHECK, GLOB de fechas) se adelantan aquí para que nunca lleguen como SqlError.
// - Suaves: avisos que no bloquean (zero_amount, far_date, possible_duplicate, before_opening,
//   negative_balance). Se calculan por lotes: pocas consultas aunque haya miles de filas.
import { addDays, diffDays, isIsoDate } from '../dates';
import { DomainError } from '../errors';
import { looksLikeVoucher, parseVoucher } from '../fiscal/voucher';
import { assertOpenDates } from '../integrity/period';
import { MAX_MINOR, Money } from '../money';
import type { SqlExecutor, SqlValue } from '../ports';
import {
  groupFieldValues,
  jsonObjectSql,
  selectColumns,
  type AccountRecord,
  type FieldValueRecord,
  type FieldOptionRecord,
  type FieldRecord,
  type TaxRecord,
  toTax,
  type WorkspaceRecord,
} from '../sql/rows';
import type { Direction, FieldValue, FieldValues, Id, IsoDate, Minor, Tax, TxKind, Warning } from '../types';
import type { CoreDeps } from '../uow';
import { accountMoneyJsonSql, parseAccountMoneyJson, type AccountMoney } from './balances';
import { DUPLICATE_DAYS, matchExisting, nearChargesJsonSql, type ExistingCharge } from './duplicates';
import type { TransferDraft, TxDraft } from './transactions';

/** Aviso far_date: fecha a más de estos días de hoy (prueba 84). */
export const FAR_DATE_DAYS = 90;

export interface ValidationService {
  /** Validaciones duras: lanza DomainError (invalid_amount, invalid_date, description_required, account_archived…). */
  assertDraft(tx: SqlExecutor, workspaceId: Id, draft: TxDraft | TransferDraft, opts?: { editingId?: Id }): Promise<void>;
  /** Avisos suaves que no bloquean (zero_amount, far_date, possible_duplicate, before_opening, negative_balance…). */
  warnings(tx: SqlExecutor, workspaceId: Id, draft: TxDraft | TransferDraft, opts?: { editingId?: Id }): Promise<Warning[]>;
}

// ── Contexto del espacio ─────────────────────────────────────────────────────────────

/** Lo que hace falta para validar en memoria: espacio, sus cuentas y sus campos/opciones. */
export interface WorkspaceContext {
  workspace: WorkspaceRecord;
  accounts: Map<Id, AccountRecord>;
  fields: Map<Id, FieldRecord>;
  options: Map<Id, FieldOptionRecord>;
  taxes: Map<Id, Tax>;
  /** Cuentas pedidas que existen pero son de otro espacio. */
  foreignAccounts: Set<Id>;
  /** Última fecha cerrada, o null. */
  closedThrough: IsoDate | null;
  /** Suma exacta de amount_minor del espacio (si se pidió con `withVolume`), para evitar otra ida en assertWorkspaceCapacity. */
  volume?: bigint;
}

export type WorkspaceContextRow = {
  workspace: string | null;
  accounts: string;
  fields: string;
  options: string;
  taxes: string;
  closed: string | null;
  volume?: string | null;
};

/** Fragmento SELECT del contexto del espacio `wsExpr` (p. ej. `:ws` o `(SELECT id FROM ws)`). */
export function workspaceContextColumnsSql(wsExpr: string, withVolume = false): string {
  return `(SELECT ${jsonObjectSql('workspaces', 'w')} FROM workspaces w WHERE w.id = ${wsExpr}) AS workspace,
       (SELECT json_group_array(${jsonObjectSql('accounts', 'a')}) FROM accounts a WHERE a.workspace_id = ${wsExpr}) AS accounts,
       (SELECT json_group_array(${jsonObjectSql('fields', 'f')}) FROM fields f WHERE f.workspace_id = ${wsExpr}) AS fields,
       (SELECT json_group_array(${jsonObjectSql('field_options', 'o')})
          FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ${wsExpr}) AS options,
       (SELECT json_group_array(${jsonObjectSql('taxes', 'x')}) FROM taxes x WHERE x.workspace_id = ${wsExpr}) AS taxes,
       (SELECT MAX(c.through_date) FROM period_closings c WHERE c.workspace_id = ${wsExpr} AND c.reopened_at IS NULL) AS closed${
         withVolume
           ? `, CAST(COALESCE((SELECT SUM(amount_minor) FROM transactions WHERE workspace_id = ${wsExpr}), 0) AS TEXT) AS volume`
           : ''
       }`;
}

export function parseWorkspaceContext(row: WorkspaceContextRow): WorkspaceContext {
  const workspace = JSON.parse(row.workspace!) as WorkspaceRecord;
  const accounts = JSON.parse(row.accounts) as AccountRecord[];
  const fields = JSON.parse(row.fields) as FieldRecord[];
  const options = JSON.parse(row.options) as FieldOptionRecord[];
  const taxes = JSON.parse(row.taxes) as TaxRecord[];
  return {
    workspace,
    accounts: new Map(accounts.map((a) => [a.id, a])),
    fields: new Map(fields.map((f) => [f.id, f])),
    options: new Map(options.map((o) => [o.id, o])),
    taxes: new Map(taxes.map((x) => [x.id, toTax(x)])),
    foreignAccounts: new Set(),
    closedThrough: row.closed,
    ...(row.volume !== undefined && row.volume !== null ? { volume: BigInt(row.volume) } : {}),
  };
}

/**
 * UNA consulta (una ida al worker), sea cual sea el tamaño del lote: espacio, cuentas, campos, opciones e impuestos
 * como JSON. Toda escritura empieza por aquí, así que leerlas por separado eran cuatro viajes por guardado.
 * `not_found` si el espacio no existe. Las columnas son TEXT/INTEGER (sin BLOB ni REAL): JSON las conserva.
 */
export async function loadWorkspaceContext(
  tx: SqlExecutor,
  workspaceId: Id,
  opts: { withVolume?: boolean } = {},
): Promise<WorkspaceContext> {
  const row = await tx.get<WorkspaceContextRow>(
    `SELECT ${workspaceContextColumnsSql(':ws', opts.withVolume === true)}`,
    // Sin id se busca NULL y responde «no encontrado»: con parámetros con nombre, `undefined` es un error de SQL.
    { ws: workspaceId ?? null },
  );
  if (!row || row.workspace === null) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
  return parseWorkspaceContext(row);
}

/** Igual que `loadWorkspaceContext`, resolviendo el espacio a partir de una cuenta en la misma consulta. */
export async function loadWorkspaceContextByAccount(
  tx: SqlExecutor,
  accountId: Id,
  opts: { withVolume?: boolean } = {},
): Promise<WorkspaceContext> {
  const row = await tx.get<WorkspaceContextRow>(
    `WITH ws AS (SELECT workspace_id AS id FROM accounts WHERE id = :acc)
     SELECT ${workspaceContextColumnsSql('(SELECT id FROM ws)', opts.withVolume === true)}`,
    { acc: accountId ?? null },
  );
  if (!row || row.workspace === null) throw new DomainError('not_found', { entity: 'account', id: accountId });
  return parseWorkspaceContext(row);
}

/** Marca en el contexto qué cuentas desconocidas existen en otro espacio (una consulta). */
export async function resolveForeignAccounts(tx: SqlExecutor, ctx: WorkspaceContext, accountIds: Iterable<Id>): Promise<void> {
  const unknown = [...new Set(accountIds)].filter((id) => !ctx.accounts.has(id) && !ctx.foreignAccounts.has(id));
  if (unknown.length === 0) return;
  const rows = await tx.all<{ id: string }>(
    `SELECT id FROM accounts WHERE id IN (${unknown.map(() => '?').join(', ')})`,
    unknown,
  );
  for (const r of rows) ctx.foreignAccounts.add(r.id);
}

/** Espacio de una cuenta (inmutable), o `not_found`. */
export async function workspaceOfAccount(ex: Pick<SqlExecutor, 'get'>, accountId: Id): Promise<Id> {
  const row = await ex.get<{ workspace_id: string }>('SELECT workspace_id FROM accounts WHERE id = ?', [accountId]);
  if (!row) throw new DomainError('not_found', { entity: 'account', id: accountId });
  return row.workspace_id;
}

// ── Filas normalizadas ───────────────────────────────────────────────────────────────

/** Un lado de movimiento tal como se va a guardar (una fila de `transactions`). */
export interface Leg {
  accountId: Id;
  kind: TxKind;
  direction: Direction;
  amountMinor: Minor;
  date: IsoDate;
  description: string;
  notes: string;
  values: FieldValues;
}

/** Texto vacío = sin valor. Devuelve una copia con las claves en el orden recibido. */
export function normalizeValues(values: Readonly<Record<Id, FieldValue | null>> | undefined): Record<Id, FieldValue | null> {
  const out: Record<Id, FieldValue | null> = {};
  if (!values) return out;
  for (const [fieldId, v] of Object.entries(values)) {
    if (v === null || v === undefined) {
      out[fieldId] = null;
    } else if (v.type === 'text' && typeof v.value === 'string' && v.value.trim() === '') {
      out[fieldId] = null;
    } else {
      out[fieldId] = v;
    }
  }
  return out;
}

/** Quita los null (para un alta). */
export function presentValues(values: Readonly<Record<Id, FieldValue | null>>): FieldValues {
  const out: FieldValues = {};
  for (const [k, v] of Object.entries(values)) if (v !== null) out[k] = v;
  return out;
}

export function fieldValueEquals(a: FieldValue | null | undefined, b: FieldValue | null | undefined): boolean {
  if (a === undefined || a === null || b === undefined || b === null) return (a ?? null) === (b ?? null);
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'list':
      return a.optionId === (b as typeof a).optionId;
    default:
      return Object.is(a.value, (b as typeof a).value);
  }
}

// ── Validaciones duras (en memoria, con el contexto ya cargado) ───────────────────────

/** Fecha real del calendario y dentro del rango que admite el esquema (años 1000–2999). */
export function isStorableDate(value: unknown): value is IsoDate {
  return isIsoDate(value) && (value.startsWith('1') || value.startsWith('2'));
}

export function assertAmount(amount: unknown, details?: Record<string, unknown>): asserts amount is Minor {
  if (!Money.isValidAmount(amount)) throw new DomainError('invalid_amount', { ...details, amount });
}

export function assertDate(date: unknown, details?: Record<string, unknown>): asserts date is IsoDate {
  if (!isStorableDate(date)) throw new DomainError('invalid_date', { ...details, date });
}

/** Máximos de texto (en caracteres, tras recortar espacios). La UI los usa como maxLength. */
export const MAX_DESCRIPTION_LENGTH = 200;
export const MAX_NOTES_LENGTH = 2_000;
export const MAX_LABEL_LENGTH = 80;

/** Longitud en caracteres (puntos de código), no en unidades UTF-16: un emoji cuenta uno. */
export const charLength = (s: string): number => {
  let n = 0;
  for (const _ of s) n += 1;
  return n;
};

/** text_too_long si `text` pasa de `max` caracteres; `reason` dice cuál ('description' | 'notes' | 'label'). */
export function assertMaxLength(text: string, max: number, reason: 'description' | 'notes' | 'label'): void {
  if (text.length > max && charLength(text) > max) throw new DomainError('text_too_long', { reason, max });
}

export function assertDescription(description: unknown, details?: Record<string, unknown>): void {
  if (typeof description !== 'string' || description.trim() === '') {
    throw new DomainError('description_required', details);
  }
}

/** La cuenta es del espacio; si `isNew`, ni ella ni el espacio están archivados. */
export function assertAccount(ctx: WorkspaceContext, accountId: Id, opts: { isNew: boolean }): AccountRecord {
  const account = ctx.accounts.get(accountId);
  if (!account) {
    if (ctx.foreignAccounts.has(accountId)) throw new DomainError('workspace_mismatch', { accountId });
    throw new DomainError('not_found', { entity: 'account', id: accountId });
  }
  if (opts.isNew) {
    if (ctx.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId: ctx.workspace.id });
    if (account.archived_at !== null) throw new DomainError('account_archived', { accountId });
  }
  return account;
}

function valueShapeOk(field: FieldRecord, v: FieldValue, ctx: WorkspaceContext): boolean {
  if (v.type !== field.type) return false;
  switch (v.type) {
    case 'text':
      return typeof v.value === 'string';
    case 'number':
      return typeof v.value === 'number' && Number.isFinite(v.value);
    case 'date':
      return isStorableDate(v.value);
    case 'bool':
      return typeof v.value === 'boolean';
    case 'list':
      return ctx.options.get(v.optionId)?.field_id === field.id;
  }
}

/**
 * Valores de campos: el campo es del espacio, el valor usa su tipo, la opción es del campo.
 * Un valor NUEVO (distinto del que ya tenía el movimiento) no puede usar un campo ni una opción
 * inactivos; uno que no cambia se conserva (F-56: editar un movimiento viejo).
 */
export function assertValues(
  ctx: WorkspaceContext,
  values: Readonly<Record<Id, FieldValue | null>>,
  previous: FieldValues = {},
): void {
  for (const [fieldId, v] of Object.entries(values)) {
    const field = ctx.fields.get(fieldId);
    if (!field) throw new DomainError('not_found', { entity: 'field', id: fieldId });
    if (v === null) continue; // vaciar siempre se puede
    if (!valueShapeOk(field, v, ctx)) throw new DomainError('field_value_type_mismatch', { fieldId });
    if (fieldValueEquals(previous[fieldId], v)) continue;
    if (field.deactivated_at !== null) throw new DomainError('field_inactive', { fieldId });
    if (v.type === 'list' && ctx.options.get(v.optionId)?.deactivated_at !== null) {
      throw new DomainError('option_inactive', { fieldId, optionId: v.optionId });
    }
  }
}

/**
 * Techo de volumen del espacio: la suma de los montos de TODOS sus movimientos (activos y anulados, que se
 * pueden restaurar; una transferencia cuenta sus dos lados) no pasa de MAX_MINOR. Así cualquier saldo, total o
 * grupo —que es una suma con signo de un subconjunto de esas filas— cabe en un entero seguro y nunca rompe
 * Money.add ni la lectura de SUM(). 2^53 en unidad menor son unos 90 billones de pesos: no limita a nadie.
 * La comparación se hace dentro de SQLite (enteros de 64 bits exactos), no en JS.
 */
export async function assertWorkspaceCapacity(
  tx: Pick<SqlExecutor, 'get'>,
  workspaceId: Id,
  addedMinor: number,
  knownVolume?: bigint,
): Promise<void> {
  if (!(addedMinor > 0)) return;
  if (!Number.isSafeInteger(addedMinor)) throw new DomainError('invalid_amount', { reason: 'workspace_total_too_large' });
  if (knownVolume !== undefined) {
    if (knownVolume + BigInt(addedMinor) > BigInt(MAX_MINOR)) {
      throw new DomainError('invalid_amount', { reason: 'workspace_total_too_large', max: MAX_MINOR });
    }
    return;
  }
  const row = await tx.get<{ over: number }>(
    'SELECT (COALESCE(SUM(amount_minor), 0) + ?) > ? AS over FROM transactions WHERE workspace_id = ?',
    [addedMinor, MAX_MINOR, workspaceId],
  );
  if (Number(row?.over ?? 0) !== 0) {
    throw new DomainError('invalid_amount', { reason: 'workspace_total_too_large', max: MAX_MINOR });
  }
}

/** Suma exacta de montos que ya son enteros seguros válidos; si se pasa de MAX_MINOR, invalid_amount. */
export function sumAmountsOrThrow(amounts: Iterable<number>): Minor {
  let total = 0n;
  for (const a of amounts) total += BigInt(a);
  if (total > BigInt(MAX_MINOR)) throw new DomainError('invalid_amount', { reason: 'workspace_total_too_large', max: MAX_MINOR });
  return Number(total);
}

/** Todas las comprobaciones duras de un lado. */
export function assertLeg(
  ctx: WorkspaceContext,
  leg: Leg,
  opts: { isNew: boolean; previousValues?: FieldValues; rawValues?: Readonly<Record<Id, FieldValue | null>> },
): void {
  assertAccount(ctx, leg.accountId, { isNew: opts.isNew });
  assertAmount(leg.amountMinor);
  assertDate(leg.date);
  // Al editar manda transactions.change, que mira la fecha de antes y la de después (y deja guardar sin cambios).
  if (opts.isNew) assertOpenDates(ctx.closedThrough, [leg.date]);
  assertDescription(leg.description);
  assertMaxLength(leg.description, MAX_DESCRIPTION_LENGTH, 'description');
  assertMaxLength(leg.notes, MAX_NOTES_LENGTH, 'notes');
  if (leg.kind === 'income' && leg.direction !== 'in') throw new DomainError('kind_change_forbidden', { kind: leg.kind });
  if (leg.kind === 'expense' && leg.direction !== 'out') throw new DomainError('kind_change_forbidden', { kind: leg.kind });
  assertValues(ctx, opts.rawValues ?? leg.values, opts.previousValues);
}

// ── Avisos suaves ────────────────────────────────────────────────────────────────────

/** Contribución con signo de un lado al saldo de su cuenta. La fecha dice si ya cuenta en el de hoy. */
export interface Contribution {
  accountId: Id;
  date: IsoDate;
  signedMinor: Minor;
}

/** Un guardado sobre el que calcular avisos. */
export interface WarnItem {
  /** Lados que quedan activos tras el guardado (lo nuevo). */
  legs: readonly Leg[];
  /** Lo que deja de contar en el saldo (estado activo anterior de lo que se edita o anula). */
  previous?: readonly Contribution[];
  /** Movimientos que no cuentan como duplicado ni como saldo inicial previo (los que se editan). */
  excludeIds?: readonly Id[];
}

export interface WarnOptions {
  today: IsoDate;
  /** zero_amount, far_date, before_opening. Por defecto true. */
  basic?: boolean;
  /** possible_duplicate (una consulta por lote; alguna más solo si algo se parece). Por defecto true. */
  duplicates?: boolean;
  /** negative_balance: el saldo de hoy (balances.ts), corrido en el orden de los items. Por defecto true. */
  negative?: boolean;
}

/** Valores que podrían ser un número de factura: cuáles lo son lo dice el papel del campo. */
export const referencesOf = (values: FieldValues): Record<Id, string> =>
  Object.fromEntries(Object.entries(values).flatMap(([id, v]) => (v.type === 'text' || v.type === 'number' ? [[id, String(v.value)]] : [])));

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** Lo que se avisa de una cuenta que acaba de bajar: en negativo o, si no, por debajo de lo apartado. En una tarjeta, nada. */
export function lowBalance(m: Pick<AccountMoney, 'accountId' | 'reservedMinor' | 'availableMinor'>, balanceAfterMinor: Minor): Warning[] {
  if (m.availableMinor === null) return [];
  if (balanceAfterMinor < 0) return [{ code: 'negative_balance', accountId: m.accountId, balanceAfterMinor }];
  return balanceAfterMinor < m.reservedMinor ? [{ code: 'reserved_over_balance', accountId: m.accountId, availableMinor: balanceAfterMinor - m.reservedMinor }] : [];
}

/**
 * Avisos de varios guardados en orden (captura en tabla: el saldo corre fila a fila). Tolera borradores a
 * medio escribir: lo que no es válido simplemente no avisa. Tres consultas, salvo que algo se parezca a lo ya anotado.
 */
export async function computeWarnings(tx: SqlExecutor, items: readonly WarnItem[], opts: WarnOptions): Promise<Warning[][]> {
  const basic = opts.basic ?? true;
  const duplicates = opts.duplicates ?? true;
  const negative = opts.negative ?? true;
  const accountIds = [
    ...new Set(items.flatMap((it) => [...it.legs.map((l) => l.accountId), ...(it.previous ?? []).map((p) => p.accountId)])),
  ];
  const out: Warning[][] = items.map(() => []);
  if (accountIds.length === 0) return out;
  const excluded = new Set(items.flatMap((it) => it.excludeIds ?? []));
  const countsToday = (date: string) => !isStorableDate(date) || date <= opts.today;

  const drafts = items.flatMap((it, index) =>
    it.legs.flatMap((leg) => {
      const oneSide = leg.kind !== 'opening' && !(leg.kind === 'transfer' && leg.direction === 'in');
      if (!duplicates || !oneSide || !isStorableDate(leg.date) || !Money.isValidAmount(leg.amountMinor)) return [];
      return [{ index, draft: { ...leg, references: referencesOf(leg.values), editing: it.excludeIds ?? [] } }];
    }),
  );
  const wantedDups = drafts.filter((d) => d.draft.amountMinor > 0);

  // Saldos, saldos iniciales y candidatos a duplicado salen en UNA sola consulta al driver.
  const selectParts: string[] = [];
  // Solo lo que la consulta nombra: hay motores (node:sqlite) que rechazan un parámetro de más.
  const params: Record<string, SqlValue> = negative || basic ? { accounts: JSON.stringify(accountIds) } : {};
  if (negative) {
    params['today'] = opts.today;
    selectParts.push(`${accountMoneyJsonSql(':accounts')} AS money`);
  }
  if (basic) {
    selectParts.push(
      `(SELECT json_group_array(json_object('id', t.id, 'account_id', t.account_id, 'date', t.date))
          FROM transactions t WHERE t.kind = 'opening' AND t.status = 'active'
          AND t.account_id IN (SELECT value FROM json_each(:accounts))) AS openings`,
    );
  }
  if (wantedDups.length > 0) {
    const dates = wantedDups.map((d) => d.draft.date).sort();
    params['dupAccounts'] = JSON.stringify([...new Set(wantedDups.map((d) => d.draft.accountId))]);
    params['dupFrom'] = addDays(dates[0]!, -DUPLICATE_DAYS);
    params['dupTo'] = addDays(dates.at(-1)!, DUPLICATE_DAYS);
    selectParts.push(`${nearChargesJsonSql(':dupAccounts', ':dupFrom', ':dupTo')} AS near`);
  }
  const bundle =
    selectParts.length > 0
      ? await tx.get<{ money?: string; openings?: string; near?: string }>(`SELECT ${selectParts.join(', ')}`, params)
      : undefined;

  // Lo que hay hoy. Lo fechado para después no lo mueve: de eso avisa la proyección.
  const money = negative && bundle?.money !== undefined ? parseAccountMoneyJson(bundle.money) : new Map<Id, AccountMoney>();

  // Saldos iniciales activos (los del propio lote mandan sobre los guardados).
  const openings = new Map<Id, IsoDate>();
  if (basic) {
    const rows = bundle?.openings ? (JSON.parse(bundle.openings) as Array<{ id: string; account_id: string; date: string }>) : [];
    for (const r of rows) if (!excluded.has(r.id)) openings.set(r.account_id, r.date);
    for (const it of items) {
      for (const l of it.legs) if (l.kind === 'opening' && isStorableDate(l.date)) openings.set(l.accountId, l.date);
    }
  }

  // Posibles duplicados: la regla y sus excepciones están en core/duplicates.ts.
  const repeated = new Map<number, ExistingCharge[]>();
  if (wantedDups.length > 0) {
    const near: ExistingCharge[] = bundle?.near ? (JSON.parse(bundle.near) as ExistingCharge[]) : [];
    (await matchExisting(tx, drafts.map((d) => d.draft), { excludeIds: excluded, candidates: near })).forEach((match, i) => {
      if (match !== null) repeated.set(drafts[i]!.index, [...(repeated.get(drafts[i]!.index) ?? []), match]);
    });
  }

  const running = new Map([...money].map(([id, m]) => [id, m.balanceMinor]));
  items.forEach((it, index) => {
    const warnings = out[index]!;
    const seen = new Set<string>();
    const push = (w: Warning) => {
      const key = JSON.stringify(w);
      if (!seen.has(key)) {
        seen.add(key);
        warnings.push(w);
      }
    };

    if (basic) {
      for (const leg of it.legs) {
        if (leg.amountMinor === 0) push({ code: 'zero_amount' });
        if (!isStorableDate(leg.date)) continue;
        const days = diffDays(opts.today, leg.date);
        if (Math.abs(days) > FAR_DATE_DAYS) push({ code: 'far_date', days });
        const openingDate = openings.get(leg.accountId);
        if (leg.kind !== 'opening' && openingDate !== undefined && leg.date < openingDate) {
          push({ code: 'before_opening', openingDate });
        }
      }
    }

    for (const match of repeated.get(index) ?? []) push({ code: 'possible_duplicate', transactionId: match.id, seq: match.seq });

    if (negative) {
      const delta = new Map<Id, Minor>();
      for (const leg of it.legs) {
        if (!Money.isValidAmount(leg.amountMinor) || !countsToday(leg.date)) continue;
        delta.set(leg.accountId, Money.add(delta.get(leg.accountId) ?? 0, Money.signed(leg.amountMinor, leg.direction)));
      }
      for (const p of it.previous ?? []) {
        if (!countsToday(p.date)) continue;
        delta.set(p.accountId, Money.sub(delta.get(p.accountId) ?? 0, p.signedMinor));
      }
      for (const [accountId, d] of delta) {
        const now = running.get(accountId);
        if (now === undefined) continue;
        const after = Money.add(now, d);
        running.set(accountId, after);
        const low = money.get(accountId);
        if (d < 0 && low !== undefined) for (const w of lowBalance(low, after)) push(w);
      }
    }
  });
  return out;
}

/**
 * Comprobantes mal escritos o que ya están en otro movimiento. Va a la base (una consulta) solo si algún lado trae
 * algo que parece un NCF. Un número que recibo se repite solo si es del mismo contacto: dos proveedores pueden tener el
 * mismo; los que doy yo, no.
 */
export async function voucherWarnings(
  tx: Pick<SqlExecutor, 'all'>,
  workspaceId: Id,
  legs: ReadonlyArray<Pick<Leg, 'values' | 'direction'>>,
  excludeIds: readonly Id[] = [],
): Promise<Warning[]> {
  const found = legs.flatMap((leg) =>
    Object.entries(leg.values).flatMap(([fieldId, v]) => (v.type === 'text' && looksLikeVoucher(v.value) ? [{ leg, fieldId, parsed: parseVoucher(v.value) }] : [])),
  );
  if (found.length === 0) return [];
  const told = new Set<string>(); // las partes de un recibo traen el mismo papel: se avisa una vez
  const numbers = [...new Set(found.flatMap((f) => (f.parsed.ok ? [f.parsed.value.value] : [])))];
  const rows = await tx.all<{ field_id: Id; contact_field: Id | null; id: Id | null; seq: number; direction: string; value: string; contact: Id | null }>(
    `SELECT f.id AS field_id, cf.id AS contact_field, t.id, t.seq, t.direction, v.value_text AS value,
       (SELECT c.value_option_id FROM transaction_field_values c WHERE c.transaction_id = t.id AND c.field_id = cf.id) AS contact
     FROM fields f
     LEFT JOIN fields cf ON cf.workspace_id = f.workspace_id AND cf.role = 'contact'
     LEFT JOIN transaction_field_values v ON v.field_id = f.id AND v.value_text IN (${placeholders(numbers.length)})
     LEFT JOIN transactions t ON t.id = v.transaction_id AND t.status = 'active'
     WHERE f.workspace_id = ? AND f.role = 'reference'`,
    [...numbers, workspaceId],
  );
  const excluded = new Set(excludeIds);
  const out: Warning[] = [];
  for (const { leg, fieldId, parsed } of found) {
    if (!rows.some((r) => r.field_id === fieldId)) continue; // un texto cualquiera, no el campo del comprobante
    const text = parsed.ok ? parsed.value.value : JSON.stringify(leg.values[fieldId]);
    if (told.has(text)) continue;
    told.add(text);
    if (!parsed.ok) {
      out.push({ code: 'voucher_invalid', reason: parsed.error.reason, suggestion: parsed.error.suggestion });
      continue;
    }
    const contactOf = (r: { contact_field: Id | null }) => {
      const v = r.contact_field === null ? undefined : leg.values[r.contact_field];
      return v?.type === 'list' ? v.optionId : null;
    };
    const twin = rows.find(
      (r) =>
        r.id !== null &&
        !excluded.has(r.id) &&
        r.value === parsed.value.value &&
        r.direction === leg.direction &&
        (leg.direction === 'in' || r.contact === null || contactOf(r) === null || r.contact === contactOf(r)),
    );
    if (twin) out.push({ code: 'voucher_repeated', transactionId: twin.id!, seq: Number(twin.seq) });
  }
  return out;
}

// ── Borrador → lados (para assertDraft/warnings y para el servicio de movimientos) ───────

/** Lados de un borrador de entrada/salida o de transferencia (sin validar). */
export function draftLegs(draft: TxDraft | TransferDraft): Leg[] {
  const notes = (draft.notes ?? '').trim();
  const values = presentValues(normalizeValues(draft.values));
  const description = typeof draft.description === 'string' ? draft.description.trim() : '';
  if ('fromAccountId' in draft) {
    const common = { kind: 'transfer' as const, amountMinor: draft.amountMinor, date: draft.date, description, notes, values };
    return [
      { ...common, accountId: draft.fromAccountId, direction: 'out' },
      { ...common, accountId: draft.toAccountId, direction: 'in' },
    ];
  }
  return [
    {
      accountId: draft.accountId,
      kind: draft.kind,
      direction: draft.kind === 'income' ? 'in' : 'out',
      amountMinor: draft.amountMinor,
      date: draft.date,
      description,
      notes,
      values,
    },
  ];
}

type EditingState = {
  ids: Id[];
  /** Lo que suman las demás partes de su recibo: la compra que se compara es la entera. */
  siblingsMinor: Minor;
  previous: Contribution[];
  values: FieldValues;
};

async function loadEditing(tx: SqlExecutor, editingId: Id | undefined): Promise<EditingState | null> {
  if (editingId === undefined) return null;
  const rows = await tx.all<{ id: string; account_id: string; direction: string; amount_minor: number; status: string; date: string }>(
    `SELECT id, account_id, direction, amount_minor, status, date FROM transactions
     WHERE id = :id OR (transfer_group_id IS NOT NULL
       AND transfer_group_id = (SELECT transfer_group_id FROM transactions WHERE id = :id))
       OR id IN (SELECT m.transaction_id FROM transaction_groups g JOIN transaction_groups m ON m.group_id = g.group_id WHERE g.transaction_id = :id)`,
    { id: editingId },
  );
  const self = rows.find((r) => r.id === editingId);
  const siblings = rows.filter((r) => r.id !== editingId && r.account_id === self?.account_id);
  if (rows.length === 0) return null;
  const valueRows = await tx.all<FieldValueRecord>(
    `SELECT ${selectColumns('transaction_field_values')} FROM transaction_field_values WHERE transaction_id = ?`,
    [editingId],
  );
  const values = groupFieldValues(valueRows).get(editingId) ?? {};
  return {
    ids: rows.map((r) => r.id),
    siblingsMinor: siblings.reduce((sum, r) => Money.add(sum, Number(r.amount_minor)), 0),
    previous: rows
      .filter((r) => r.status === 'active')
      .map((r) => ({ accountId: r.account_id, date: r.date, signedMinor: Money.signed(Number(r.amount_minor), r.direction as Direction) })),
    values,
  };
}

export function createValidationService(deps: Pick<CoreDeps, 'clock'>): ValidationService {
  return {
    async assertDraft(tx, workspaceId, draft, opts = {}) {
      const ctx = await loadWorkspaceContext(tx, workspaceId);
      const legs = draftLegs(draft);
      if ('fromAccountId' in draft && draft.fromAccountId === draft.toAccountId) {
        throw new DomainError('transfer_same_account', { accountId: draft.fromAccountId });
      }
      await resolveForeignAccounts(tx, ctx, legs.map((l) => l.accountId));
      const editing = await loadEditing(tx, opts.editingId);
      const rawValues = normalizeValues(draft.values);
      for (const leg of legs) {
        assertLeg(ctx, leg, {
          isNew: editing === null,
          rawValues,
          ...(editing ? { previousValues: editing.values } : {}),
        });
      }
    },

    async warnings(tx, workspaceId, draft, opts = {}) {
      let legs = draftLegs(draft);
      // Cuentas de otro espacio: el guardado las rechazaría; aquí no se avisa de nada.
      const owned = await tx.all<{ id: string }>(
        `SELECT id FROM accounts WHERE workspace_id = ? AND id IN (${placeholders(legs.length)})`,
        [workspaceId, ...legs.map((l) => l.accountId)],
      );
      const ownedIds = new Set(owned.map((r) => r.id));
      if (!legs.every((l) => ownedIds.has(l.accountId))) return [];
      const editing = await loadEditing(tx, opts.editingId);
      const siblingsMinor = editing?.siblingsMinor ?? 0;
      if (siblingsMinor > 0) legs = legs.map((l) => (Money.isValidAmount(l.amountMinor) ? { ...l, amountMinor: Money.add(l.amountMinor, siblingsMinor) } : l));
      const [warnings] = await computeWarnings(
        tx,
        [{ legs, previous: editing?.previous ?? [], excludeIds: editing?.ids ?? [] }],
        { today: deps.clock.today() },
      );
      return [...(warnings ?? []), ...(await voucherWarnings(tx, workspaceId, legs, editing?.ids))];
    },
  };
}
