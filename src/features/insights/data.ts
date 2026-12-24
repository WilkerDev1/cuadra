// Lo que el Resumen pregunta al libro, en una sola lectura: cada mes del dibujo partido por la dimensión. De ahí salen las
// columnas, los renglones, lo que entró y lo que salió; así no pueden decir cosas distintas. Aparte, los mismos días de antes.
import { useMemo, useRef } from 'react';
import { addDays, cashEnd, diffDays, enumeratePeriodKeys, previousRange, resolvePeriod, sameDaysBefore } from '../../core';
import type { Field, GroupBy, LedgerRhythm, SummaryGroup, TxFilter } from '../../core';
import { useSpaceClock, useWorkspaceId } from '../../app/data/hooks';
import { queryDefs } from '../../app/data/queryDefs';
import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import { columnSpan, gather, touches, windowOf, within, type Span, type Window } from './model/look';
import { sumGroups, type Flows } from './model/series';
import { isTime, type SummaryState } from './model/state';

export interface Column {
  key: string;
  span: Span;
  /** Es del periodo; las demás son las de antes. */
  on: boolean;
  groups: readonly SummaryGroup[];
  flows: Flows;
}
export interface Answer {
  /** Con qué se preguntó: mientras llega otra respuesta, esta se sigue leyendo con lo suyo. */
  state: SummaryState;
  /** Con el camino dentro. */
  filter: TxFilter;
  /** Por lo que se parte. `null`: solo por tiempo, o ya no se parte más. */
  by: GroupBy | null;
  window: Window;
  /** El periodo hasta donde se cuenta. */
  counted: Span;
  /** Todavía no ha terminado. */
  open: boolean;
  columns: readonly Column[];
  /** Lo del periodo, sumado por la dimensión. */
  groups: readonly SummaryGroup[];
  flows: Flows;
  /** Los mismos días de la vez anterior. */
  before: { groups: readonly SummaryGroup[]; flows: Flows; span: Span } | null;
  /** Paso a paso, con lo que ya tiene fecha más adelante. Solo cuando hace falta. */
  rhythm: LedgerRhythm | null;
  /** El de la vez anterior, para ponerlo detrás. */
  beforeRhythm: LedgerRhythm | null;
  later: { inMinor: number; outMinor: number };
}

/** Por qué se parte el dibujo: por tiempo ya van las columnas, así que cuenta lo segundo. */
export const partedBy = (s: SummaryState): GroupBy | null => (isTime(s.groupBy) ? (isTime(s.split) ? null : s.split) : s.groupBy);

/** Empezar en la primera décima parte de un periodo es haberlo vivido entero. */
const LATE = 10;

export interface AnswerQuery {
  answer: Answer | null;
  failed: boolean;
  retry: () => void;
}

export function useAnswer(state: SummaryState, fields: readonly Field[]): AnswerQuery {
  const ws = useWorkspaceId();
  const clock = useSpaceClock();
  const today = clock.today();
  const { rules } = clock;
  const resolved = resolvePeriod(state.period, clock);
  const filter = within(state, { fields, clock });
  const by = partedBy(state);
  const road = state.drawing === 'road';
  // Hasta hoy no llega todo: lo que tiene fecha después se cuenta aparte. Y «Todo» empieza donde empiece el libro.
  const ahead = resolved.from === null || resolved.to === null || resolved.to > today;
  const flow = useCuadraQuery({ ...queryDefs.rhythm(ws, filter), enabled: ahead || road });
  const first = resolved.from ?? flow.data?.steps[0]?.from ?? null;
  const last = resolved.to ?? today;
  const range: Span | null = first === null ? null : { from: first, to: last < first ? first : last };
  const window = range === null ? null : windowOf(range, today, rules, isTime(state.groupBy) ? state.groupBy.unit : undefined);
  const unit = window?.unit ?? 'month';
  const seen = useCuadraQuery({
    ...queryDefs.rhythmSplit(ws, { ...filter, period: window === null ? {} : { from: window.from, to: window.to } }, { by: 'period', unit }, by ?? undefined),
    enabled: window !== null,
  });
  const counted: Span | null = range === null ? null : { from: range.from, to: range.from <= today && today < range.to ? today : range.to };
  const span: Span | null = resolved.from === null || resolved.to === null ? null : sameDaysBefore({ from: resolved.from, to: resolved.to }, cashEnd(resolved, today)!, rules);
  const prev = useCuadraQuery({ ...queryDefs.rhythmSplit(ws, { ...filter, period: span ?? {} }, by ?? { by: 'kind' }), enabled: span !== null });
  // El camino de antes, entero: hasta dónde llegó, no solo por dónde iba.
  const past = useCuadraQuery({ ...queryDefs.rhythm(ws, { ...filter, period: resolved.from === null || resolved.to === null ? {} : (previousRange(resolved.from, resolved.to, rules) ?? {}) }), enabled: road && span !== null });

  // Un libro que empezó a mitad de la vez anterior no tiene con qué compararse: diría que se gastó mucho más.
  const start = useCuadraQuery({ ...queryDefs.transactions(ws, { period: { preset: 'all' }, kinds: ['income', 'expense'] }, { limit: 1, sort: { by: 'date', dir: 'asc' } }), enabled: span !== null });
  const began = start.data?.items[0]?.date ?? null;
  const fair = span !== null && began !== null && began <= addDays(span.from, Math.floor(diffDays(span.from, span.to) / LATE));

  const steps = flow.data ?? null;
  // «Todo» en un libro vacío, o con filtros que no dejan nada: no hay por dónde empezar.
  const nothing = resolved.from === null && steps !== null && steps.steps.length === 0;
  const ready = nothing || (window !== null && seen.data !== undefined && (span === null || ((prev.data !== undefined || prev.isError) && (start.data !== undefined || start.isError))) && (!road || ((steps !== null || flow.isError) && (span === null || past.data !== undefined || past.isError))));
  const question = JSON.stringify([filter, by, state, today]);
  const made = useMemo((): Answer | null => {
    if (!ready) return null;
    const w = window ?? { unit: 'month' as const, from: today, to: today };
    const c = counted ?? { from: today, to: today };
    const found = new Map((seen.data ?? []).map((g) => [g.key, g]));
    const columns = nothing
      ? []
      : enumeratePeriodKeys(w.from, w.to, w.unit, rules).map((key): Column => {
          const g = found.get(key);
          const at = columnSpan(key, w, rules);
          return { key, span: at, on: touches(at, c), groups: g?.split ?? [], flows: g === undefined ? { inMinor: 0, outMinor: 0, netMinor: 0, count: 0 } : { inMinor: g.inMinor, outMinor: g.outMinor, netMinor: g.netMinor, count: g.count } };
        });
    const on = columns.filter((x) => x.on);
    return {
      state,
      filter,
      by,
      window: w,
      counted: c,
      open: range !== null && c.to < range.to,
      columns,
      groups: gather(on.map((x) => x.groups)),
      flows: sumGroups(on.map((x) => x.flows)),
      before: span === null || !fair || prev.data === undefined ? null : { groups: by === null ? [] : prev.data, flows: sumGroups(prev.data), span },
      rhythm: steps,
      beforeRhythm: road && fair ? (past.data ?? null) : null,
      later: (steps?.steps ?? []).reduce((n, s) => (s.later === null ? n : { inMinor: n.inMinor + s.later.inMinor, outMinor: n.outMinor + s.later.outMinor }), { inMinor: 0, outMinor: 0 }),
    };
    // La pregunta entera va en `question`; lo demás sale de ella.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, question, seen.data, prev.data, steps, past.data, fair]);
  const kept = useRef<Answer | null>(null);
  if (made !== null) kept.current = made;
  const failed = made === null && (seen.isError || (flow.isError && first === null));
  return { answer: made ?? kept.current, failed, retry: () => void Promise.all([seen.refetch(), ahead ? flow.refetch() : null]) };
}
