// «Esto se repite: ¿lo hacemos fijo?». La regla, para poder explicarla:
//   1. misma cuenta, mismo tipo y misma descripción (sin contar números ni nombres de mes);
//   2. al menos 3 veces seguidas con un ritmo claro: semanal, cada dos semanas, quincenal o mensual;
//   3. montos parecidos (cada uno a menos de un 35 % del central). Si varían, se propone como estimado;
//   4. sigue vivo: no se ha saltado dos veces;
//   5. no lo cubre ya un fijo, ni siquiera uno terminado (si se terminó, no hay que insistir).
// Pocas y buenas: como mucho 5, las de más peso al mes primero.
import { addDays, diffDays } from '../dates';
import type { SqlExecutor } from '../ports';
import { monthlyEquivalent, nextOccurrence } from '../schedule-rule';
import { groupFieldValues, selectColumns, type FieldValueRecord } from '../sql/rows';
import { normalizeSearch } from '../text';
import type { FieldValues, Id, IsoDate, Minor, ScheduleRule } from '../types';
import { receiptHeadSql, receiptMinorSql } from './receipts';
import { loadSchedules, marks } from './schedule-store';
import type { CreateScheduleInput } from './schedules';
import { fieldValueEquals, similarDescriptions, type WorkspaceContext } from './validation';

export type SuggestedPattern = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly';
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
}

const WINDOW_DAYS = 400;
const MIN_TIMES = 3;
const MAX_SUGGESTIONS = 5;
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

/** Ritmo de unas fechas distintas y ordenadas, si TODAS lo siguen. */
export function detectPattern(dates: readonly IsoDate[]): { pattern: SuggestedPattern; freq: 'week' | 'month'; every: number; days: number[] } | null {
  if (dates.length < MIN_TIMES) return null;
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

interface Seen {
  id: Id;
  date: IsoDate;
  amountMinor: Minor;
  description: string;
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
function bestRun(seen: readonly Seen[]): { run: readonly Seen[]; rhythm: NonNullable<ReturnType<typeof detectPattern>>; amount: NonNullable<ReturnType<typeof commonAmount>> } | null {
  const shortest = Math.max(MIN_TIMES, Math.ceil(seen.length * 0.6));
  for (let n = seen.length; n >= shortest; n -= 1) {
    const run = seen.slice(-n);
    const rhythm = detectPattern(run.map((s) => s.date));
    const amount = rhythm && commonAmount(run.map((s) => s.amountMinor));
    if (rhythm && amount) return { run, rhythm, amount };
  }
  return null;
}

// ── Consulta ─────────────────────────────────────────────────────────────────────────

const UNIT: Record<SuggestedPattern, number> = { weekly: 7, biweekly: 14, semimonthly: 16, monthly: 31 };

export async function suggestSchedules(tx: SqlExecutor, ws: WorkspaceContext, today: IsoDate): Promise<ScheduleSuggestion[]> {
  const workspaceId = ws.workspace.id;
  if (ws.workspace.archived_at !== null) return [];
  // Lo muy frecuente se descarta en SQL: un libro de 100.000 movimientos no viaja entero a JS.
  const groups = await tx.all<{ account_id: string; kind: string; description: string; seen: string }>(
    `SELECT t.account_id, t.kind, MAX(t.description) AS description,
       json_group_array(json_array(t.id, t.date, CASE WHEN g.group_id IS NULL THEN t.amount_minor ELSE ${receiptMinorSql('t')} END, t.description)) AS seen
     FROM transactions t LEFT JOIN transaction_groups g ON g.transaction_id = t.id
     WHERE t.workspace_id = ? AND t.date BETWEEN ? AND ? AND t.status = 'active' AND t.kind IN ('income', 'expense')
       AND (g.group_id IS NULL OR ${receiptHeadSql('t')})
       AND NOT EXISTS (SELECT 1 FROM schedule_occurrences o WHERE o.transaction_id = t.id)
     GROUP BY t.account_id, t.kind, t.description HAVING COUNT(*) <= ${MAX_TIMES}`,
    [workspaceId, addDays(today, -WINDOW_DAYS), today],
  );
  const merged = new Map<string, { accountId: Id; kind: 'income' | 'expense'; seen: Seen[] }>();
  for (const g of groups) {
    const base = normalizeSearch(baseDescription(g.description));
    if (base === '') continue;
    const key = `${g.account_id}|${g.kind}|${base}`;
    const entry = merged.get(key) ?? { accountId: g.account_id, kind: g.kind as 'income' | 'expense', seen: [] };
    for (const [id, date, amount, description] of JSON.parse(g.seen) as Array<[string, string, number, string]>) {
      entry.seen.push({ id, date, amountMinor: Number(amount), description });
    }
    merged.set(key, entry);
  }

  const schedules = await loadSchedules(tx, workspaceId, { includeEnded: true });
  const found: ScheduleSuggestion[] = [];
  for (const [key, { accountId, kind, seen }] of merged) {
    if (seen.length < MIN_TIMES || seen.length > MAX_TIMES || ws.accounts.get(accountId)?.archived_at !== null) continue;
    seen.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
    const best = bestRun(seen);
    if (!best) continue;
    const { run, rhythm, amount } = best;
    const last = run.at(-1) as Seen;
    if (diffDays(last.date, today) > 2 * UNIT[rhythm.pattern]) continue;
    const same = run.every((s) => s.description === last.description);
    const description = same ? last.description : baseDescription(last.description);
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
    });
  }
  const weight = (s: ScheduleSuggestion) => monthlyEquivalent(s.draft.rule as ScheduleRule, s.draft.amountMinor);
  found.sort((a, b) => weight(b) - weight(a) || (a.key < b.key ? -1 : 1));
  const top = found.slice(0, MAX_SUGGESTIONS);
  await addCommonDetails(tx, ws, top);
  return top;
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
    const debtId = debts.get(recent[0] as Id);
    if (debtId !== undefined && recent.every((id) => debts.get(id) === debtId)) s.draft.debtId = debtId;
  }
}
