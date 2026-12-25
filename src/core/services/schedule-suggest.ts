// «Esto se repite: ¿lo hacemos fijo?». La regla, para poder explicarla:
//   1. misma cuenta, mismo tipo y misma descripción (sin contar números ni nombres de mes);
//   2. al menos 3 veces seguidas con un ritmo claro: semanal, cada dos semanas, quincenal o mensual. Con 2 basta para lo
//      de una vez al año y para un servicio conocido (Netflix), que además se junta aunque el cargo venga escrito
//      distinto o en otra cuenta;
//   3. montos parecidos (cada uno a menos de un 35 % del central). Si varían, se propone como estimado;
//   4. sigue vivo: no se ha saltado dos veces;
//   5. no lo cubre ya un fijo, ni siquiera uno terminado (si se terminó, no hay que insistir).
// Pocas y buenas: como mucho 5, las de más peso al mes primero.
import { addDays, diffDays } from '../dates';
import { similarDescriptions } from '../duplicates';
import type { SqlExecutor } from '../ports';
import { monthlyEquivalent, nextOccurrence } from '../schedule-rule';
import { matchService, type Service } from '../service-catalog';
import { groupFieldValues, selectColumns, type FieldValueRecord } from '../sql/rows';
import { normalizeSearch } from '../text';
import type { FieldValue, FieldValues, Id, IsoDate, Minor, ScheduleRule } from '../types';
import { receiptHeadSql, receiptMinorSql } from './receipts';
import { loadSchedules, marks, neverWas } from './schedule-store';
import type { CreateScheduleInput } from './schedules';
import { fieldValueEquals, type WorkspaceContext } from './validation';

export type SuggestedPattern = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'yearly';
export interface ScheduleSuggestion {
  /** Estable mientras se repita lo mismo: sirve para recordar que se descartó. */
  key: string;
  /** Listo para schedules.create. */
  draft: CreateScheduleInput;
  pattern: SuggestedPattern;
  /** Cuántas veces seguidas se vio ese ritmo. */
  times: number;
  lastDate: IsoDate;
  minMinor: Minor;
  maxMinor: Minor;
  /** Los movimientos que lo muestran, del más viejo al más nuevo. */
  transactionIds: Id[];
  /** Se paga por estar suscrito: un servicio conocido, o algo anotado como tal. */
  subscription: boolean;
  service: Service | null;
}

const WINDOW_DAYS = 400;
/** Para lo de una vez al año hacen falta dos. */
const YEARLY_WINDOW_DAYS = 800;
/** Más veces que estas en dos años no es algo anual. */
const YEARLY_MAX_TIMES = 4;
/** Con más movimientos que estos en un año, lo anual no se busca: costaría más que todo lo demás. */
const YEARLY_MAX_SEEN = 10_000;
const MIN_TIMES = 3;
const MIN_KNOWN_TIMES = 2;
const MAX_SUGGESTIONS = 5;
/** De suscripciones, más: son pequeñas y se deciden rápido. */
const MAX_SUBSCRIPTIONS = 12;
/** Más veces que esto en la ventana no es un fijo, es la venta del día. (Semanal durante 400 días son 58.) */
const MAX_TIMES = 60;
const MAX_SPREAD = 0.35;

const MONTH_WORDS = new Set(
  'enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre noviembre diciembre ene feb mar abr may jun jul ago sep sept set oct nov dic'.split(' '),
);
const TRAILING = new Set(['de', 'del', 'mes', 'al', 'y', 'n', 'no', 'num', 'quincena']);

/** «Alquiler de junio 2026» → «Alquiler». */
export function baseDescription(description: string): string {
  const words = description
    .split(/\s+/)
    .filter((w) => w !== '' && !/\d/.test(w))
    .filter((w) => !MONTH_WORDS.has(normalizeSearch(w).replace(/[^a-z]/g, '')));
  while (words.length > 1 && TRAILING.has(normalizeSearch(words.at(-1) as string).replace(/[^a-z]/g, ''))) words.pop();
  return words.join(' ').replace(/[\s,;:()#/\-–.]+$/u, '');
}

// ── Ritmo ────────────────────────────────────────────────────────────────────────────

const dayOf = (iso: IsoDate): number => Number(iso.slice(8, 10));
const isLastDay = (iso: IsoDate): boolean => addDays(iso, 1).slice(8) === '01';
const isoWeekday = (iso: IsoDate): number => (((diffDays('2024-01-01', iso) % 7) + 7) % 7) + 1; // 1-1-2024, lunes

/** Día del mes que las explica todas con 3 días de margen (31 si siempre es el último), o null. */
function commonDay(dates: readonly IsoDate[]): number | null {
  if (dates.every(isLastDay)) return 31;
  const days = dates.map(dayOf);
  if (Math.max(...days) - Math.min(...days) > 3) return null;
  // El más repetido; en empate, el más reciente.
  return days.reduce((best, d) => (days.filter((x) => x === d).length >= days.filter((x) => x === best).length ? d : best));
}

export interface Rhythm {
  pattern: SuggestedPattern;
  freq: 'week' | 'month' | 'year';
  every: number;
  days: number[] | null;
}

/** Ritmo de unas fechas distintas y ordenadas, si TODAS lo siguen. */
export function detectPattern(dates: readonly IsoDate[], minTimes = MIN_TIMES): Rhythm | null {
  if (dates.length >= MIN_KNOWN_TIMES && dates.every((d, i) => i === 0 || Math.abs(diffDays(dates[i - 1] as IsoDate, d) - 365) <= 12)) {
    return { pattern: 'yearly', freq: 'year', every: 1, days: null };
  }
  if (dates.length < minTimes) return null;
  const gaps = dates.slice(1).map((d, i) => diffDays(dates[i] as IsoDate, d));
  const last = dates.at(-1) as IsoDate;
  if (gaps.every((g) => g === 7)) return { pattern: 'weekly', freq: 'week', every: 1, days: [isoWeekday(last)] };
  if (gaps.every((g) => g === 14)) return { pattern: 'biweekly', freq: 'week', every: 2, days: [isoWeekday(last)] };
  if (gaps.every((g) => g >= 26 && g <= 35)) {
    const day = commonDay(dates);
    return day === null ? null : { pattern: 'monthly', freq: 'month', every: 1, days: [day] };
  }
  if (gaps.every((g) => g >= 11 && g <= 19)) {
    const isMiddle = (d: IsoDate) => dayOf(d) >= 8 && dayOf(d) <= 22;
    if (dates.some((d, i) => i > 0 && isMiddle(d) === isMiddle(dates[i - 1] as IsoDate))) return null;
    const middle = commonDay(dates.filter(isMiddle));
    const end = commonDay(dates.filter((d) => !isMiddle(d)));
    if (middle === null || end === null) return null;
    return { pattern: 'semimonthly', freq: 'month', every: 1, days: [middle, end].sort((a, b) => a - b) };
  }
  return null;
}

const isYearly = (seen: ReadonlyArray<{ date: IsoDate }>): boolean =>
  seen.length <= YEARLY_MAX_TIMES && detectPattern(seen.map((x) => x.date))?.pattern === 'yearly';

interface Seen {
  id: Id;
  date: IsoDate;
  amountMinor: Minor;
  description: string;
  accountId: Id;
}

/** Montos parecidos: el exacto si las tres últimas veces fue el mismo; si no, el central como estimado. */
export function commonAmount(amounts: readonly Minor[]): { amountMinor: Minor; estimate: boolean } | null {
  const sorted = [...amounts].sort((a, b) => a - b);
  const median = sorted[Math.floor((sorted.length - 1) / 2)] as Minor;
  if (median === 0 || sorted.some((a) => Math.abs(a - median) / median > MAX_SPREAD)) return null;
  const recent = amounts.slice(-MIN_TIMES);
  if (recent.every((a) => a === recent[0])) return { amountMinor: recent[0] as Minor, estimate: false };
  return { amountMinor: median, estimate: true };
}

/** El tramo final más largo con ritmo. Tiene que ser la mayoría: 3 casualidades entre 20 no hacen un fijo. */
function bestRun(seen: readonly Seen[], minTimes: number): { run: readonly Seen[]; rhythm: Rhythm; amount: NonNullable<ReturnType<typeof commonAmount>> } | null {
  const shortest = Math.max(minTimes, Math.ceil(seen.length * 0.6));
  for (let n = seen.length; n >= shortest; n -= 1) {
    const run = seen.slice(-n);
    const rhythm = detectPattern(run.map((s) => s.date), minTimes);
    const amount = rhythm && commonAmount(run.map((s) => s.amountMinor));
    if (rhythm && amount) return { run, rhythm, amount };
  }
  return null;
}

// ── Consulta ─────────────────────────────────────────────────────────────────────────

const UNIT: Record<SuggestedPattern, number> = { weekly: 7, biweekly: 14, semimonthly: 16, monthly: 31, yearly: 366 };
/** Días sin verlo a partir de los cuales ya paró: dos ritmos, o un mes de margen en lo anual. */
const STALE = (pattern: SuggestedPattern): number => (pattern === 'yearly' ? UNIT.yearly + 31 : 2 * UNIT[pattern]);

export interface ChargeGroup {
  accountId: Id;
  kind: 'income' | 'expense';
  seen: Seen[];
  service: Service | null;
}

/** El nombre sin el número del final («Venta 128» → «Venta»), en SQL: basta para saber cuáles son de todos los días. */
const ROOT = (t: string): string => `rtrim(rtrim(${t}description, '0123456789'), ' #')`;

/**
 * Lo anotado que no viene de un fijo, junto por lo que es. Lo que en esas fechas aparece más de `maxTimes` veces en la
 * misma cuenta no se trae: es la venta del día, y en un libro grande casi todo es eso. Se decide contando nombres, antes
 * de leer ningún movimiento ni de mirar recibos y fijos, que cuesta una búsqueda por fila.
 */
export async function groupsSince(tx: SqlExecutor, workspaceId: Id, from: IsoDate, today: IsoDate, maxTimes: number = MAX_TIMES): Promise<Map<string, ChargeGroup>> {
  const live = (t: string) => `${t}workspace_id = :ws AND ${t}date BETWEEN :from AND :to AND ${t}status = 'active' AND ${t}kind IN ('income', 'expense')`;
  const rows = await tx.all<{ account_id: string; kind: string; description: string; seen: string }>(
    `WITH rare AS MATERIALIZED (
       SELECT account_id, kind, ${ROOT('')} AS root FROM transactions WHERE ${live('')} GROUP BY 1, 2, 3 HAVING COUNT(*) <= :max)
     SELECT t.account_id, t.kind, t.description,
       json_group_array(json_array(t.id, t.date, CASE WHEN g.group_id IS NULL THEN t.amount_minor ELSE ${receiptMinorSql('t')} END, t.description)) AS seen
     FROM transactions t CROSS JOIN rare r ON r.account_id = t.account_id AND r.kind = t.kind AND r.root = ${ROOT('t.')}
       LEFT JOIN transaction_groups g ON g.transaction_id = t.id
     WHERE ${live('t.')} AND (g.group_id IS NULL OR ${receiptHeadSql('t')})
       AND NOT EXISTS (SELECT 1 FROM schedule_occurrences o WHERE o.transaction_id = t.id)
     GROUP BY t.account_id, t.kind, t.description`,
    { ws: workspaceId, from, to: today, max: maxTimes },
  );
  const merged = new Map<string, ChargeGroup>();
  for (const g of rows) {
    const kind = g.kind as ChargeGroup['kind'];
    const service = kind === 'expense' ? matchService(g.description) : null;
    const base = normalizeSearch(baseDescription(g.description));
    if (base === '' && service === null) continue;
    const key = service === null ? `${g.account_id}|${g.kind}|${base}` : `service|${service.key}`;
    const entry = merged.get(key) ?? { accountId: g.account_id, kind, seen: [], service };
    for (const [id, date, amount, description] of JSON.parse(g.seen) as Array<[string, string, number, string]>) {
      entry.seen.push({ id, date, amountMinor: Number(amount), description, accountId: g.account_id });
    }
    merged.set(key, entry);
  }
  for (const { seen } of merged.values()) seen.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  return merged;
}

/** ¿Lleva la categoría de suscripciones? Por su clave de plantilla o por su nombre. */
const isSubscriptionOption = (ws: WorkspaceContext, v: FieldValue): boolean => {
  if (v.type !== 'list') return false;
  const option = ws.options.get(v.optionId);
  return option !== undefined && ws.fields.get(option.field_id)?.role === 'category' && (option.key === 'suscripciones' || /suscripci/.test(normalizeSearch(option.label)));
};

export async function suggestSchedules(
  tx: SqlExecutor,
  ws: WorkspaceContext,
  today: IsoDate,
  opts: { subscriptions?: boolean; except?: readonly string[] } = {},
): Promise<ScheduleSuggestion[]> {
  const workspaceId = ws.workspace.id;
  if (ws.workspace.archived_at !== null) return [];
  const merged = await groupsSince(tx, workspaceId, addDays(today, -WINDOW_DAYS), today, MAX_TIMES);
  // Lo de una vez al año: pocas veces en dos años. Es otro recorrido, así que solo en libros de tamaño normal.
  const size = await tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM transactions WHERE workspace_id = ? AND date >= ?', [workspaceId, addDays(today, -WINDOW_DAYS)]);
  if (Number(size?.n ?? 0) <= YEARLY_MAX_SEEN) {
    for (const [key, group] of await groupsSince(tx, workspaceId, addDays(today, -YEARLY_WINDOW_DAYS), today, YEARLY_MAX_TIMES)) if (isYearly(group.seen)) merged.set(key, group);
  }

  const schedules = (await loadSchedules(tx, workspaceId, { includeEnded: true })).filter((s) => !neverWas(s));
  const covered = new Set(schedules.flatMap((s) => (s.kind === 'expense' ? (matchService(s.description)?.key ?? []) : [])));
  const found: ScheduleSuggestion[] = [];
  for (const [key, { kind, seen, service }] of merged) {
    if (opts.except?.includes(key)) continue;
    const accountId = (seen.at(-1) as Seen).accountId;
    const minTimes = service === null && !isYearly(seen) ? MIN_TIMES : MIN_KNOWN_TIMES;
    if (seen.length < MIN_KNOWN_TIMES || seen.length > MAX_TIMES || ws.accounts.get(accountId)?.archived_at !== null) continue;
    const best = bestRun(seen, minTimes);
    if (!best) continue;
    const { run, rhythm, amount } = best;
    const last = run.at(-1) as Seen;
    if (diffDays(last.date, today) > STALE(rhythm.pattern)) continue;
    const same = run.every((s) => s.description === last.description);
    const description = service?.name ?? (same ? last.description : baseDescription(last.description));
    if (service !== null && covered.has(service.key)) continue;
    if (schedules.some((s) => s.accountId === accountId && s.kind === kind && similarDescriptions(baseDescription(s.description), baseDescription(description)))) continue;
    // La próxima fecha del mismo ritmo, después de la última vista y nunca en el pasado.
    const rule: ScheduleRule = { freq: rhythm.freq, every: rhythm.every, days: rhythm.days, weekend: 'keep', startDate: last.date, endDate: null, maxTimes: null };
    // Pagado el 3 lo del día 5: lo siguiente es el 5 del mes que viene, no pasado mañana.
    const after = addDays(last.date, Math.floor(UNIT[rhythm.pattern] / 2));
    const startDate = nextOccurrence(rule, after > today ? after : today)?.dueDate;
    if (startDate === undefined) continue;
    const amounts = run.map((s) => s.amountMinor);
    found.push({
      key,
      draft: {
        workspaceId,
        kind,
        accountId,
        amountMinor: amount.amountMinor,
        amountIsEstimate: amount.estimate,
        description,
        rule: { ...rule, startDate },
        mode: 'confirm',
      },
      pattern: rhythm.pattern,
      times: run.length,
      lastDate: last.date,
      minMinor: Math.min(...amounts),
      maxMinor: Math.max(...amounts),
      transactionIds: run.map((s) => s.id),
      subscription: service !== null || /\b(?:suscripci|membres|subscription)/.test(normalizeSearch(description)),
      service,
    });
  }
  const weight = (s: ScheduleSuggestion) => monthlyEquivalent(s.draft.rule as ScheduleRule, s.draft.amountMinor);
  found.sort((a, b) => weight(b) - weight(a) || (a.key < b.key ? -1 : 1));
  if (opts.subscriptions !== true) {
    const top = found.slice(0, MAX_SUGGESTIONS);
    await addCommonDetails(tx, ws, top);
    return top;
  }
  // La categoría se mira después de reunirlas: hace falta para saber cuáles son.
  await addCommonDetails(tx, ws, found);
  return found.filter((s) => s.subscription).slice(0, MAX_SUBSCRIPTIONS);
}

/** Los campos que se repitieron en las últimas veces (categoría, contacto…) y la deuda que abonaban, si es una. */
async function addCommonDetails(tx: SqlExecutor, ws: WorkspaceContext, found: readonly ScheduleSuggestion[]): Promise<void> {
  const ids = found.flatMap((s) => s.transactionIds.slice(-MIN_TIMES));
  if (ids.length === 0) return;
  const values = groupFieldValues(
    await tx.all<FieldValueRecord>(`SELECT ${selectColumns('transaction_field_values')} FROM transaction_field_values WHERE transaction_id IN (${marks(ids.length)})`, ids),
  );
  const debts = new Map(
    (
      await tx.all<{ transaction_id: string; debt_id: string }>(
        `SELECT e.transaction_id, e.debt_id FROM debt_entries e JOIN debts d ON d.id = e.debt_id
         WHERE e.voided_at IS NULL AND e.kind = 'payment' AND d.settled_at IS NULL AND e.transaction_id IN (${marks(ids.length)})`,
        ids,
      )
    ).map((r) => [r.transaction_id, r.debt_id]),
  );
  for (const s of found) {
    const recent = s.transactionIds.slice(-MIN_TIMES);
    const [first = {}, ...rest] = recent.map((id) => values.get(id) ?? {});
    const common: FieldValues = {};
    for (const [fieldId, v] of Object.entries(first)) {
      const active = ws.fields.get(fieldId)?.deactivated_at === null && (v.type !== 'list' || ws.options.get(v.optionId)?.deactivated_at === null);
      if (active && rest.every((o) => fieldValueEquals(o[fieldId], v))) common[fieldId] = v;
    }
    if (Object.keys(common).length > 0) s.draft.values = common;
    if (s.draft.kind === 'expense' && Object.values(common).some((v) => isSubscriptionOption(ws, v))) s.subscription = true;
    const debtId = debts.get(recent[0] as Id);
    if (debtId !== undefined && recent.every((id) => debts.get(id) === debtId)) s.draft.debtId = debtId;
  }
}
