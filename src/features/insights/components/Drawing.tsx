// El dibujo del Resumen y sus renglones, que son lo mismo: cada capa acaba en el suyo. Lo elige lo que se pregunta: capas
// por meses, el río cuando se mira lo que quedó, columnas si solo va el tiempo, y el camino cuando se pide.
import { useState, type CSSProperties } from 'react';
import { Ellipsis, PiggyBank } from 'lucide-react';
import type { Field } from '../../../core';
import { useCurrency } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { formatDayMonth, formatShortDate } from '../../../i18n/format';
import { AmountText, River, Road, Steps, Strata, TintMark, type Layer, type RiverSource } from '../../../ui';
import type { Answer, Column } from '../data';
import { partsOf, type Part, type Span } from '../model/look';
import { cumulative, measureOf, shortPeriodLabel } from '../model/series';
import type { Measure } from '../model/state';
import { PartRow, PLAIN, stepName, usePartLook, useSaid, useSaidExact, Value } from './parts';

/** Los renglones de entrada; lo demás se junta en el último y se abre ahí mismo. */
const ROWS = { compact: 7, wide: 9 } as const;
/** Ya abiertos: con más, la tabla. */
const MOST = 40;

export interface DrawingProps {
  answer: Answer;
  measure: Measure;
  parts: readonly Part[];
  fields: readonly Field[];
  compact: boolean;
  today: string;
  onEnter: (part: Part, side?: 'in' | 'out') => void;
  onMeasure: (m: Measure) => void;
  onSpan: (span: Span) => void;
  onTable: () => void;
  /** Cómo se llama: «Sin categoría» lo que no la lleva. */
  nameOf: (part: Pick<Part, 'key' | 'label'>) => string;
}

interface Cut {
  shown: readonly Part[];
  rest: readonly Part[];
}
function cutParts(parts: readonly Part[], most: number, all: boolean): Cut {
  // Lo que ya no tiene nada ahora y tampoco movió la cifra se queda al final, junto.
  const live = parts.filter((p) => p.value !== 0 || p.moved);
  const gone = parts.filter((p) => p.value === 0 && !p.moved);
  const list = [...live, ...gone];
  const room = all ? MOST : most;
  if (list.length <= room && (all || gone.length === 0)) return { shown: list, rest: [] };
  const keep = all ? room : Math.min(live.length, room - 1);
  return { shown: list.slice(0, keep), rest: list.slice(keep) };
}
const total = (list: readonly Part[]) => list.reduce((n, p) => n + p.value, 0);

export function Drawing(props: DrawingProps) {
  const { answer, measure } = props;
  if (answer.state.drawing === 'road') return <RoadView {...props} />;
  if (answer.by === null) return <TimeView {...props} />;
  if (measure === 'net') return <RiverView {...props} />;
  return <StrataView key={JSON.stringify([answer.by, answer.state.path])} {...props} />;
}

/** Con cuántos renglones se empieza, y abrir el resto. */
function useCut(parts: readonly Part[], compact: boolean, onTable: () => void) {
  const [all, setAll] = useState(false);
  const cut = cutParts(parts, compact ? ROWS.compact : ROWS.wide, all);
  return { ...cut, more: () => (all ? onTable() : setAll(true)) };
}

function RestRow({ rest, measure, onOpen }: { rest: readonly Part[]; measure: Measure; onOpen: () => void }) {
  const t = useT();
  return <PartRow label={t('insights.rest', { n: rest.length })} mark={<TintMark tint={8} soft icon={Ellipsis} size="var(--lead)" />} value={total(rest)} measure={measure} onOpen={onOpen} />;
}

const diffOf = (p: Part) => (p.moved && p.prev !== null ? p.value - p.prev : null);

function useColumns(answer: Answer, measure: Measure) {
  const t = useT();
  const said = useSaid(measure);
  const { unit } = answer.window;
  return (c: Column, i: number) => ({
    id: c.key,
    label: shortPeriodLabel(c.key, unit, false).replace(/^(ene|T1) (\d\d)$/, (_, a: string, y: string) => (i === 0 && answer.columns.length < 12 ? a : `${a} ${y}`)),
    name: `${stepName(t, c.key, unit)}, ${said(measureOf(c.flows, measure))}`,
    on: c.on,
  });
}

function StrataView({ answer, measure, parts, fields, compact, today, onEnter, onSpan, onTable, nameOf }: DrawingProps) {
  const t = useT();
  const look = usePartLook(answer.by, fields);
  const { shown, rest, more } = useCut(parts, compact, onTable);
  const column = useColumns(answer, measure);
  const named = new Set(shown.map((p) => p.key));
  const layers: Layer[] = [...shown.map((p) => ({ id: p.key ?? '∅', tint: look(p).tint, strong: p.moved })), ...(rest.length === 0 ? [] : [{ id: '…', tint: PLAIN }])];
  const columns = answer.columns.map((c, i) => {
    const by = new Map(c.groups.map((g) => [g.key, measureOf(g, measure)]));
    const own = shown.map((p) => by.get(p.key) ?? 0);
    const others = c.groups.reduce((n, g) => (named.has(g.key) ? n : n + measureOf(g, measure)), 0);
    return { ...column(c, i), values: rest.length === 0 ? own : [...own, others] };
  });
  const many = answer.columns.filter((c) => c.on).length > 1;
  const before = answer.before;
  return (
    <Strata
      className="ins-strata"
      label={t('insights.parts')}
      columns={columns}
      layers={layers}
      totals={many ? [...shown.map((p) => p.value), ...(rest.length === 0 ? [] : [total(rest)])] : undefined}
      was={!answer.open || many || before === null || before.flows.count === 0 ? null : { value: measureOf(before.flows, measure), label: formatShortDate(before.span.to, today) }}
      onColumn={(id) => {
        const c = answer.columns.find((x) => x.key === id);
        if (c !== undefined) onSpan(c.span);
      }}
      row={(i) => {
        const p = shown[i];
        if (p === undefined) return <RestRow rest={rest} measure={measure} onOpen={more} />;
        return <PartRow label={nameOf(p)} mark={look(p).mark} value={p.value} measure={measure} diff={diffOf(p)} inactive={p.group.inactive} onOpen={() => onEnter(p)} />;
      }}
    />
  );
}

/** De dónde vino y a dónde fue. Lo que quedó es un renglón más; lo que faltó salió de lo que ya había. */
function RiverView({ answer, fields, compact, onEnter, onMeasure, onTable, nameOf }: DrawingProps) {
  const t = useT();
  const currency = useCurrency();
  const look = usePartLook(answer.by, fields);
  const net = answer.flows.netMinor;
  const goes = partsOf(answer.groups, answer.before?.groups ?? null, 'out');
  const comes = partsOf(answer.groups, null, 'in');
  const { shown, rest, more } = useCut(goes.filter((p) => p.value > 0 || p.moved), compact, onTable);
  const big = comes.length > 4 ? comes.slice(0, 3) : comes;
  const few = comes.slice(big.length);
  const source = (id: string, name: string, value: number, short = false): RiverSource => ({
    id,
    value,
    short,
    label: (
      <>
        <span className="ins-source">{name}</span>
        <AmountText minor={value} currency={currency} symbol={false} neutral />
      </>
    ),
  });
  const sources = [
    ...big.map((p) => source(p.key ?? '∅', nameOf(p), p.value)),
    ...(few.length === 0 ? [] : [source('…', t('insights.rest', { n: few.length }), total(few))]),
    ...(net < 0 ? [source('−', t('insights.fromBefore'), -net, true)] : []),
  ];
  const kept = net > 0;
  const layers: Layer[] = [
    ...(kept ? [{ id: '+', tint: 'var(--c-in)', strong: true }] : []),
    ...shown.map((p) => ({ id: p.key ?? '∅', tint: look(p).tint, strong: p.moved })),
    ...(rest.length === 0 ? [] : [{ id: '…', tint: PLAIN }]),
  ];
  const values = [...(kept ? [net] : []), ...shown.map((p) => p.value), ...(rest.length === 0 ? [] : [total(rest)])];
  return (
    <River
      className="ins-strata"
      label={t('insights.goes')}
      sources={sources}
      sourceLabel={t('insights.comes')}
      onSource={() => onMeasure('in')}
      layers={layers}
      values={values}
      row={(i) => {
        if (kept && i === 0) return <div className="ins-row is-strong"><span className="ins-row__mark"><TintMark tint={2} icon={PiggyBank} size="var(--lead)" /></span><span className="ins-row__name"><span>{t('insights.kept')}</span></span><span className="ins-row__value"><Value value={net} measure="net" /></span></div>;
        const p = shown[i - (kept ? 1 : 0)];
        if (p === undefined) return <RestRow rest={rest} measure="out" onOpen={more} />;
        return <PartRow label={nameOf(p)} mark={look(p).mark} value={p.value} measure="out" diff={diffOf(p)} inactive={p.group.inactive} onOpen={() => onEnter(p, 'out')} />;
      }}
    />
  );
}

const TINTS: Record<Measure, string> = { in: 'var(--c-in)', out: 'var(--c-primary)', net: 'var(--c-primary)', count: 'var(--c-primary)' };

/** Solo el tiempo. En ancho, las columnas bastan: cada una lleva su cifra y se toca. En estrecho son una lista con su largo detrás. */
function TimeView({ answer, measure, compact, onSpan }: DrawingProps) {
  const t = useT();
  const said = useSaid(measure);
  const column = useColumns(answer, measure);
  const { unit } = answer.window;
  const exact = useSaidExact(measure);
  if (!compact) {
    return (
      <Steps
        label={t('insights.bars')}
        tint={TINTS[measure]}
        columns={answer.columns.map((c, i) => {
          const value = measureOf(c.flows, measure);
          return { ...column(c, i), value, said: said(value, { short: true }), full: exact(value) };
        })}
        onColumn={(id) => onSpan(answer.columns.find((c) => c.key === id)!.span)}
      />
    );
  }
  const on = answer.columns.filter((c) => c.on);
  // Lo último arriba: es lo que se busca.
  const list = (on.length > 1 ? on : answer.columns).filter((c) => c.flows.count > 0).reverse();
  const most = Math.max(1, ...list.map((c) => Math.abs(measureOf(c.flows, measure))));
  return (
    <ul className="ins-list" aria-label={t('insights.parts')} style={{ '--bar': TINTS[measure] } as CSSProperties}>
      {list.map((c) => (
        <li key={c.key}>
          <PartRow label={stepName(t, c.key, unit)} value={measureOf(c.flows, measure)} measure={measure} strong={c.on && on.length === 1} bar={Math.abs(measureOf(c.flows, measure)) / most} onOpen={() => onSpan(c.span)} />
        </li>
      ))}
    </ul>
  );
}

/** Día a día, contra la vez anterior. */
function RoadView({ answer, measure, parts, fields, compact, today, onEnter, onTable, nameOf }: DrawingProps) {
  const t = useT();
  const said = useSaid(measure);
  const look = usePartLook(answer.by, fields);
  const { shown, rest, more } = useCut(parts, compact, onTable);
  const steps = answer.rhythm?.steps ?? [];
  const live = steps.filter((s) => s.from <= answer.counted.to);
  const now = cumulative(live.map((s) => measureOf({ ...s, netMinor: s.inMinor - s.outMinor }, measure)));
  const before = answer.beforeRhythm === null ? null : cumulative(answer.beforeRhythm.steps.map((s) => measureOf({ ...s, netMinor: s.inMinor - s.outMinor }, measure)));
  const each = Math.max(1, Math.ceil(steps.length / 6));
  return (
    <div className="ins-beside">
      <Road
        label={t('insights.road')}
        now={now}
        before={before === null ? null : before.slice(0, Math.max(steps.length, 1))}
        length={steps.length}
        tint={TINTS[measure]}
        tick={(i) => (i % each === 0 && steps.length - i >= each / 2 ? formatDayMonth(steps[i]!.from) : null)}
        read={(i) => (
          <>
            <b className="ins-road__day">{formatShortDate(steps[i]?.to ?? answer.counted.to, today)}</b>
            <span className="ins-road__now">{now[i] === undefined ? '' : said(now[i])}</span>
            {before?.[i] === undefined ? null : <span className="ins-road__before">{t('insights.road.before', { amount: said(before[i]) })}</span>}
          </>
        )}
      />
      {answer.by === null ? null : (
        <ul className="ins-list" aria-label={t('insights.parts')}>
          {shown.map((p) => (
            <li key={p.key ?? '∅'}>
              <PartRow label={nameOf(p)} mark={look(p).mark} value={p.value} measure={measure} diff={diffOf(p)} inactive={p.group.inactive} onOpen={() => onEnter(p)} />
            </li>
          ))}
          {rest.length === 0 ? null : <li><RestRow rest={rest} measure={measure} onOpen={more} /></li>}
        </ul>
      )}
    </div>
  );
}
