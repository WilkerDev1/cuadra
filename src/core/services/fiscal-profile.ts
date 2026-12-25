// El perfil fiscal de un espacio (ARCHITECTURE.md 3.16): quién declara y cómo. ÚNICA lectura de `fiscal_profiles`: la usan
// los plazos, el cierre, la cartera, las facturas y los libros.
//
// - Tiene vigencia: cambiar de régimen en julio no reescribe junio. Lo cerrado lo protege la base. Desde cuándo declara y el
//   saldo con el que empezó no son de una versión, son del principio: valen igual en todas.
// - «No sé» es una respuesta. Se guarda lo más probable para poder enseñar algo, y lo que dependa de ello sale sin confirmar.
import { addDays, isIsoDate, monthKey, monthRange } from '../dates';
import { DomainError } from '../errors';
import { closedThrough } from '../integrity/period';
import { checkTaxId, normalizeTaxId, type TaxIdValue } from '../fiscal/tax-id';
import { obligationsOfMonth, readAbroad, readWithheld } from '../clients/pending';
import { shiftMonth } from '../fiscal/do/holidays';
import { closingOf, exemptionsFor, type Exemption, type Obligation } from '../fiscal/do/obligations';
import type { FiscalProfile, FiscalYearEnd, ProfileQuestion } from '../fiscal/do/types';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, type FiscalProfileRecord } from '../sql/rows';
import type { Id, IsoDate, Minor } from '../types';
import type { UowCtx } from '../uow';
import { readWsSetting } from './settings';
import { assertMaxLength, MAX_LABEL_LENGTH } from './validation';

export interface StoredFiscalProfile extends FiscalProfile {
  /** Desde cuándo vale. null: desde siempre. */
  from: IsoDate | null;
}

type Unsure<T> = T | 'unknown';
/** Lo que se contesta. Lo que no se dé se queda como estaba; 'unknown' es «no sé», y null borra la respuesta. */
export interface FiscalProfileInput {
  legalName?: string;
  taxId?: TaxIdValue | null;
  person?: Unsure<FiscalProfile['person']> | null;
  regime?: Unsure<FiscalProfile['regime']> | null;
  size?: Unsure<NonNullable<FiscalProfile['size']>> | null;
  fiscalYearEnd?: Unsure<FiscalYearEnd> | null;
  billing?: Unsure<FiscalProfile['billing']> | null;
  hasEmployees?: Unsure<boolean> | null;
  soleProprietor?: Unsure<boolean> | null;
  vatPayer?: Unsure<boolean> | null;
  commercialActivity?: Unsure<boolean> | null;
  paysAbroad?: Unsure<boolean> | null;
  /** 'YYYY-MM': primer mes que declara. */
  since?: string | null;
  sells?: 'goods' | 'services' | 'both' | null;
  /** Saldo a favor del IT-1 con el que se empieza en `since`. */
  openingCreditMinor?: Minor | null;
}

/** Lo que se supone mientras no se sepa: lo que más obligaciones enseña, siempre sin confirmar. */
const ASSUMED: { readonly [K in ProfileQuestion]: NonNullable<FiscalProfile[K]> | null } = {
  person: 'natural', regime: 'ordinary', size: null, fiscalYearEnd: '12-31', billing: 'paper',
  hasEmployees: false, soleProprietor: false, vatPayer: true, commercialActivity: false, paysAbroad: false,
};
const QUESTIONS = Object.keys(ASSUMED) as ProfileQuestion[];
const CHOICES: Partial<Record<ProfileQuestion, readonly unknown[]>> = {
  person: ['natural', 'company'],
  regime: ['ordinary', 'rst_income', 'rst_purchases', 'none'],
  size: ['micro', 'small', 'medium', 'large'],
  fiscalYearEnd: ['12-31', '03-31', '06-30', '09-30'],
  billing: ['none', 'paper', 'electronic', 'mixed'],
};

const ALWAYS: IsoDate = '1000-01-01';
/** Los datos sin columna, dentro de `details`. */
const DETAILS = ['soleProprietor', 'vatPayer', 'commercialActivity', 'paysAbroad', 'since', 'sells', 'openingCreditMinor', 'unknown'] as const satisfies ReadonlyArray<keyof FiscalProfile>;
type Details = Partial<Pick<FiscalProfile, (typeof DETAILS)[number]>>;

function toProfile(r: FiscalProfileRecord): StoredFiscalProfile {
  return {
    from: r.from_date <= ALWAYS ? null : r.from_date,
    legalName: r.legal_name,
    taxId: r.tax_id === null ? null : { kind: r.tax_id_kind as TaxIdValue['kind'], value: r.tax_id },
    person: r.person as FiscalProfile['person'],
    regime: r.regime as FiscalProfile['regime'],
    size: r.size as FiscalProfile['size'],
    fiscalYearEnd: r.fiscal_year_end as FiscalYearEnd,
    billing: r.billing as FiscalProfile['billing'],
    hasEmployees: Number(r.has_employees) === 1,
    ...(JSON.parse(r.details) as Details),
  };
}

/** Lo que es del principio y no de una versión. */
const START = ['since', 'openingCreditMinor'] as const satisfies ReadonlyArray<keyof FiscalProfile>;
/** El perfil con el principio que diga `start`. */
function withStart<P extends FiscalProfile>(p: P, start: Pick<FiscalProfile, (typeof START)[number]>): P {
  const out = { ...p };
  for (const key of START) {
    if (start[key] === undefined) delete out[key];
    else Object.assign(out, { [key]: start[key] });
  }
  return out;
}

/** Todas las versiones de cada espacio, de la más vieja a la más nueva. */
export async function readHistories(tx: Pick<SqlExecutor, 'all'>, workspaceIds: readonly Id[]): Promise<Map<Id, StoredFiscalProfile[]>> {
  const rows = await tx.all<FiscalProfileRecord>(
    `SELECT ${selectColumns('fiscal_profiles', 'p')} FROM json_each(?) j CROSS JOIN fiscal_profiles p ON p.workspace_id = j.value ORDER BY p.workspace_id, p.from_date`,
    [JSON.stringify(workspaceIds)],
  );
  const out = new Map<Id, StoredFiscalProfile[]>();
  for (const r of rows) out.set(r.workspace_id, [...(out.get(r.workspace_id) ?? []), toProfile(r)]);
  // Hay libros donde el principio se guardó solo en la última versión: vale para todas.
  for (const [id, list] of out) out.set(id, list.map((p) => withStart(p, list.at(-1)!)));
  return out;
}
export const profileHistory = async (tx: Pick<SqlExecutor, 'all'>, workspaceId: Id): Promise<StoredFiscalProfile[]> => (await readHistories(tx, [workspaceId])).get(workspaceId) ?? [];

/** La versión que valía ese día. */
export const versionOn = (history: readonly StoredFiscalProfile[], date: IsoDate): StoredFiscalProfile | null => history.findLast((p) => p.from === null || p.from <= date) ?? null;
/** La de un mes ('AAAA-MM') es la que valía al terminar. */
export const versionOf = (history: readonly StoredFiscalProfile[], month: string): StoredFiscalProfile | null => versionOn(history, monthRange(month).to);

export const profileOn = async (tx: Pick<SqlExecutor, 'all'>, workspaceId: Id, date: IsoDate): Promise<StoredFiscalProfile | null> => versionOn(await profileHistory(tx, workspaceId), date);

const FAR: IsoDate = '9999-12-31';
/**
 * Mes en que empieza el año fiscal, si lo dice el perfil. null: no hay perfil o no se sabe, y manda el ajuste
 * `books.fiscalYearStart`. Con perfil el ajuste no se mira: no pueden decir dos cosas.
 */
export async function fiscalStartMonth(tx: Pick<SqlExecutor, 'all'>, workspaceId: Id): Promise<number | null> {
  const p = await profileOn(tx, workspaceId, FAR);
  if (p === null || p.unknown?.includes('fiscalYearEnd') === true) return null;
  return (Number(closingOf(p).slice(0, 2)) % 12) + 1;
}

/** Lo que propone el ajuste de los libros a quien todavía no tiene perfil. */
async function yearEndFromBooks(tx: Pick<SqlExecutor, 'get'>, workspaceId: Id): Promise<FiscalYearEnd> {
  const start = await readWsSetting(tx, workspaceId, 'books.fiscalYearStart');
  return ({ 4: '03-31', 7: '06-30', 10: '09-30' } as const)[start as 4 | 7 | 10] ?? '12-31';
}

/** `blank`: lo que hay mientras no se conteste nada, a lo que vuelve una respuesta que se borra. */
function apply(before: FiscalProfile, input: FiscalProfileInput, blank: FiscalProfile): FiscalProfile {
  const next = { ...before };
  const unknown = new Set(before.unknown ?? []);
  for (const key of QUESTIONS) {
    const v = input[key];
    if (v === undefined) continue;
    if (v === 'unknown') {
      unknown.add(key);
      Object.assign(next, { [key]: ASSUMED[key] });
      continue;
    }
    if (v === null) {
      if (blank[key] === undefined) delete next[key];
      else Object.assign(next, { [key]: blank[key] });
      if (blank.unknown?.includes(key) === true) unknown.add(key);
      else unknown.delete(key);
      continue;
    }
    if (!(CHOICES[key]?.includes(v) ?? typeof v === 'boolean')) throw new DomainError('fiscal_profile_invalid', { field: key, value: v });
    unknown.delete(key);
    Object.assign(next, { [key]: v });
  }
  if (input.legalName !== undefined) {
    next.legalName = input.legalName.trim();
    assertMaxLength(next.legalName, MAX_LABEL_LENGTH, 'label');
  }
  if (input.taxId !== undefined) {
    next.taxId = input.taxId === null ? null : { kind: input.taxId.kind, value: normalizeTaxId(input.taxId.kind, input.taxId.value) };
    if (next.taxId !== null) {
      const reason = next.taxId.kind === 'rnc' || next.taxId.kind === 'cedula' ? checkTaxId(next.taxId) : 'kind';
      // El dígito que no cuadra se admite: hay RNC antiguos así, y los archivos ya avisan de él.
      if (reason !== null && reason !== 'digit') throw new DomainError('tax_id_invalid', { reason, kind: next.taxId.kind });
    }
  }
  if (input.since !== undefined) {
    if (input.since !== null && (!isIsoDate(`${input.since}-01`))) throw new DomainError('invalid_date', { field: 'since' });
    if (input.since === null) delete next.since;
    else next.since = monthKey(`${input.since}-01`);
  }
  if (input.sells !== undefined) {
    if (input.sells === null) delete next.sells;
    else if (!['goods', 'services', 'both'].includes(input.sells)) throw new DomainError('fiscal_profile_invalid', { field: 'sells', value: input.sells });
    else next.sells = input.sells;
  }
  if (input.openingCreditMinor !== undefined) {
    if (input.openingCreditMinor === null) delete next.openingCreditMinor;
    else if (!Money.isValidAmount(input.openingCreditMinor)) throw new DomainError('invalid_amount', { field: 'openingCreditMinor', amount: input.openingCreditMinor });
    else next.openingCreditMinor = input.openingCreditMinor;
  }
  if (unknown.size === 0) delete next.unknown;
  else next.unknown = QUESTIONS.filter((q) => unknown.has(q));
  return next;
}

export interface FiscalOutlook {
  obligations: Obligation[];
  exemptions: Exemption[];
}
const NEW = (fiscalYearEnd: FiscalYearEnd): FiscalProfile => ({ legalName: '', taxId: null, person: 'natural', regime: 'ordinary', size: null, fiscalYearEnd, billing: 'none', hasEmployees: false, unknown: ['person', 'regime'] });

/** Lo que tocaría por ese mes si se guardara `input` sobre lo que valía en él: para enseñarlo mientras se contesta. */
export async function wouldFile(tx: SqlExecutor, workspaceId: Id, input: FiscalProfileInput, month: string): Promise<FiscalOutlook> {
  if (!isIsoDate(`${month}-01`)) throw new DomainError('invalid_date', { month });
  const history = await profileHistory(tx, workspaceId);
  const blank = NEW(await yearEndFromBooks(tx, workspaceId));
  const profile = apply(versionOf(history, month) ?? history[0] ?? blank, input, blank);
  const abroadMonths = (await readAbroad(tx, [workspaceId], month)).get(workspaceId)!;
  const withheldMonths = (await readWithheld(tx, [workspaceId], month, (_, m) => m === month)).get(workspaceId)!;
  return { obligations: obligationsOfMonth({ profileAt: () => ({ ...profile, abroadMonths, withheldMonths }) }, month), exemptions: exemptionsFor(profile, shiftMonth(month, 1)) };
}

/** Lo que se corrige aunque haya meses cerrados: no cambia lo que se declaró en ellos. */
const CORRECTABLE: ReadonlySet<string> = new Set(['legalName', 'taxId', 'hasEmployees']);

const detailsOf = (p: FiscalProfile): string => JSON.stringify(Object.fromEntries(DETAILS.flatMap((k) => (p[k] === undefined ? [] : [[k, p[k]]]))));

/**
 * Cambia el principio en todas las versiones. De ese mes en adelante todo sale de ahí: si ya está cerrado no se cambia, y
 * se dice cuál hay que reabrir. Abierto, no toca ninguna cifra de lo cerrado aunque la versión venga de antes, así que el
 * candado de las versiones, que solo mira su fecha, se aparta mientras se escribe.
 */
async function moveStart(ctx: UowCtx, workspaceId: Id, history: readonly StoredFiscalProfile[], next: FiscalProfile, now: string): Promise<void> {
  const closed = await closedThrough(ctx.tx, workspaceId);
  // El que había y el que se pone, el más viejo de los dos. Un saldo sin mes todavía no cuenta en ninguno.
  const month = [history.at(-1)!.since, next.since].filter((m) => m !== undefined).sort()[0];
  if (closed !== null && month !== undefined && `${month}-01` <= closed) throw new DomainError('period_closed', { reason: 'fiscal_start', month, throughDate: closed, date: `${month}-01` });
  await ctx.tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', ?, ?)", [JSON.stringify({ reason: 'fiscal_start', workspaceId }), now]);
  await ctx.tx.runMany('UPDATE fiscal_profiles SET details = ?, updated_at = ? WHERE workspace_id = ? AND from_date = ?', history.map((p) => [detailsOf(withStart(p, next)), now, workspaceId, p.from ?? ALWAYS]));
  await ctx.tx.run("DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'");
}

/**
 * Guarda el perfil. Sin `from`, corrige el que vale hoy; con `from`, empieza otro ese día y lo de antes se queda. Los
 * datos que cambian lo declarado no se tocan en un periodo cerrado (lo impide la base, `period_closed`): sin `from`, el
 * cambio vale desde el primer día abierto. El principio (`since` y su saldo) no tiene versiones: `moveStart`.
 */
export async function saveProfile(ctx: UowCtx, workspaceId: Id, input: FiscalProfileInput, from?: IsoDate): Promise<StoredFiscalProfile> {
  if (from !== undefined && !isIsoDate(from)) throw new DomainError('invalid_date', { field: 'from' });
  const now = ctx.clock.now().toISOString();
  const history = await profileHistory(ctx.tx, workspaceId);
  const date = from ?? ctx.clock.today();
  const before = versionOn(history, date) ?? history[0] ?? null;
  // El primero vale desde siempre: lo que ya había también es de esa persona.
  let target: IsoDate = before === null ? ALWAYS : (from ?? before.from ?? ALWAYS);
  let existing = history.find((p) => (p.from ?? ALWAYS) === target) ?? null;
  const blank = NEW(await yearEndFromBooks(ctx.tx, workspaceId));
  const { from: _from, ...base } = { from: null, ...(before ?? blank) };
  const next = apply(base, input, blank);
  const values = (p: FiscalProfile | null) => ({ ...(p ?? {}), from: undefined }) as Record<string, unknown>;
  const changed = (p: FiscalProfile | null) => {
    const [old, now_] = [values(p), values(next)];
    return [...new Set([...Object.keys(old), ...Object.keys(now_)])]
      .filter((k) => JSON.stringify(old[k]) !== JSON.stringify(now_[k]))
      .map((k) => ({ entityId: workspaceId, path: k, old: old[k] ?? null, new: now_[k] ?? null }));
  };
  const started = before === null ? [] : START.filter((k) => before[k] !== next[k]).map((k) => ({ entityId: workspaceId, path: k, old: before[k] ?? null, new: next[k] ?? null }));
  if (started.length > 0) {
    await moveStart(ctx, workspaceId, history, next, now);
    if (existing !== null) existing = withStart(existing, next);
  }
  if (from === undefined && existing !== null && changed(existing).some((c) => !CORRECTABLE.has(c.path))) {
    const closed = await closedThrough(ctx.tx, workspaceId);
    if (closed !== null && closed >= target && closed < date) [target, existing] = [addDays(closed, 1), null];
  }
  const record: FiscalProfileRecord = {
    workspace_id: workspaceId, from_date: target, legal_name: next.legalName, tax_id_kind: next.taxId?.kind ?? null, tax_id: next.taxId?.value ?? null,
    person: next.person, regime: next.regime, size: next.size, fiscal_year_end: next.fiscalYearEnd, billing: next.billing, has_employees: next.hasEmployees ? 1 : 0,
    created_at: now, updated_at: now, details: detailsOf(next),
  };
  // Uno nuevo cuenta solo lo que cambia respecto del que había.
  const own = changed(existing ?? (before === null ? null : withStart(before, next)));
  const changes = [...started, ...own];
  const saved: StoredFiscalProfile = { from: target === ALWAYS ? null : target, ...next };
  if (existing !== null && changes.length === 0) return saved;
  // Si solo cambió el principio ya está escrito, y no es de esta versión.
  const everywhere = target === ALWAYS || (existing !== null && own.length === 0);
  if (existing === null) await ctx.tx.run(insertSql('fiscal_profiles'), recordValues('fiscal_profiles', record));
  else if (own.length > 0) {
    const set = ['legal_name', 'tax_id_kind', 'tax_id', 'person', 'regime', 'size', 'fiscal_year_end', 'billing', 'has_employees', 'details', 'updated_at'] as const;
    await ctx.tx.run(`UPDATE fiscal_profiles SET ${set.map((c) => `${c} = ?`).join(', ')} WHERE workspace_id = ? AND from_date = ?`, [...set.map((c) => record[c]), workspaceId, target]);
  }
  ctx.touch('fiscal_profiles');
  await ctx.audit.record(ctx.tx, {
    workspaceId, action: 'config', entityType: 'fiscal_profile', entityId: workspaceId, accountId: null, batchId: null,
    message: everywhere ? 'audit.fiscal.profile' : 'audit.fiscal.profile_from', params: everywhere ? {} : { from: target }, changes,
  });
  return saved;
}
