// De qué está hecha una cifra, y cómo cambió: una columna por mes, cada una partida en capas, y la última desemboca en sus
// renglones. La lista es el final del dibujo, no otra cosa debajo. `River` es lo mismo con dos orillas: de dónde vino y a
// dónde fue.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { cx } from '../lib';
import { landing, ribbonPath, settleRows } from './chartMath';
import { useWidth } from './Charts';

/** Lo que mide un renglón, y lo menos que mide el dibujo aunque tenga pocos. */
const ROW = { narrow: 56, wide: 48 } as const;
const LEAST = { narrow: 264, wide: 360 } as const;
/** Desde aquí hay sitio para los nombres de los dos lados. */
const WIDE = 900;
const MID = 560;
const AXIS = 28;
/** Las columnas de antes que caben en un teléfono, contando la de ahora. */
const FEW_COLUMNS = 4;
/** Una columna más estrecha que esto no se acierta con el dedo. */
const TAPPABLE = 24;

export interface Layer {
  id: string;
  /** Color CSS. */
  tint: string;
  /** Lo que movió la cifra: su cinta se ve más. */
  strong?: boolean;
}
export interface StrataColumn {
  id: string;
  /** Lo escrito debajo: «nov». */
  label: string;
  /** Todo, dicho: «noviembre 2026, RD$95,500.00». */
  name: string;
  /** Uno por capa, en su orden. */
  values: readonly number[];
  /** Es de lo que se está mirando; las demás son las de antes. */
  on: boolean;
}

interface Rows {
  layers: readonly Layer[];
  /** El renglón de cada capa: un botón o un enlace que ocupa todo el alto. */
  row: (index: number) => ReactNode;
  /** Qué es la lista. */
  label: string;
  className?: string;
}
export interface StrataProps extends Rows {
  columns: readonly StrataColumn[];
  onColumn?: (id: string) => void;
  /** Con varias columnas del periodo, lo que suma cada capa en todas: así de gruesa llega a su renglón. */
  totals?: readonly number[] | undefined;
  /** Por dónde iba el periodo anterior a estas alturas: una raya sobre la última. */
  was?: { value: number; label: string } | null;
}

/** Lo primero que se pinta se pinta en su sitio; lo que cambia después, se mueve. */
function useLive(): true | undefined {
  const [live, setLive] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setLive(true), 400);
    return () => window.clearTimeout(id);
  }, []);
  return live || undefined;
}

const sum = (list: readonly number[]) => list.reduce((n, v) => n + v, 0);
const sizes = (width: number) => (width >= WIDE ? { rows: 432, gap: 120, row: ROW.wide, least: LEAST.wide } : width >= MID ? { rows: 336, gap: 72, row: ROW.wide, least: LEAST.wide } : { rows: Math.round(width * 0.67), gap: 28, row: ROW.narrow, least: LEAST.narrow });

/** Los renglones, cada uno a la altura de lo suyo. */
function Landing({ layers, row, label, centers, height, left, onHot }: Pick<Rows, 'layers' | 'row' | 'label'> & { centers: readonly number[]; height: number; left: number; onHot: (id: string | null) => void }) {
  return (
    <ul className="ui-strata__rows" aria-label={label} style={{ insetInlineStart: left, '--row': `${height}px` } as CSSProperties}>
      {layers.map((l, i) => (
        <li key={l.id} style={{ '--at': `${centers[i]! - height / 2}px`, '--tint': l.tint } as CSSProperties} onPointerEnter={(e) => (e.pointerType === 'mouse' ? onHot(l.id) : undefined)} onPointerLeave={() => onHot(null)}>
          {row(i)}
        </li>
      ))}
    </ul>
  );
}

export function Strata({ columns, layers, row, label, onColumn, totals, was = null, className }: StrataProps) {
  const [ref, w] = useWidth<HTMLDivElement>(358);
  const [hot, setHot] = useState<string | null>(null);
  const live = useLive();
  const size = sizes(w);
  // Las de antes, las que quepan; las del periodo, todas.
  const shown = w < MID && columns.some((c) => !c.on) ? columns.slice(-Math.max(FEW_COLUMNS, columns.filter((c) => c.on).length)) : columns;
  const n = shown.length;
  const height = Math.max(layers.length * size.row, size.least);
  const room = height - AXIS;
  const left = w - size.rows;
  const end = left - size.gap;
  const bar = Math.max(4, Math.min(56, (end / n) * (n > 8 ? 0.62 : 0.5)));
  const step = n < 2 ? 0 : (end - bar) / (n - 1);
  const most = Math.max(1, was?.value ?? 0, ...shown.map((c) => sum(c.values)));
  const k = (room - 12) / most;
  const spots = shown.map((c) => {
    let y = room - sum(c.values) * k;
    return c.values.map((v) => {
      const h = v * k;
      y += h;
      return { at: y - h / 2, h };
    });
  });
  const last = spots[n - 1] ?? [];
  const kEnd = totals === undefined ? k : (room - 12) / Math.max(1, sum(totals));
  let y = totals === undefined ? 0 : 12;
  const goal = totals === undefined ? last : totals.map((v) => ({ at: (y += v * kEnd) - (v * kEnd) / 2, h: v * kEnd }));
  const centers = settleRows(goal.map((s) => s.at), size.row, height);
  const ends = landing(centers, goal.map((s) => s.h), height);
  const x = (i: number) => (n < 2 ? end - bar : i * step);
  const every = Math.max(1, Math.ceil(34 / Math.max(1, step)));
  const line = was === null ? null : room - was.value * k;
  return (
    <div ref={ref} className={cx('ui-strata', className)} style={{ blockSize: height }} data-hot={hot !== null || undefined} data-live={live}>
      <svg width={w} height={height} aria-hidden="true">
        {layers.map((l, j) => (
          <g key={l.id} style={{ '--tint': l.tint } as CSSProperties} data-hot={hot === l.id || undefined} data-strong={l.strong === true || undefined}>
            {shown.map((c, i) => {
              const s = spots[i]![j]!;
              const next = i === n - 1 ? { x: left - 8, y: centers[j]!, h: goal[j]!.h === 0 ? 0 : ends[j]! } : { x: x(i + 1), y: spots[i + 1]![j]!.at, h: spots[i + 1]![j]!.h };
              const band = ribbonPath(x(i) + bar, s.at, s.h, next.x, next.y, next.h);
              return (
                <g key={i} data-on={c.on || undefined} data-last={i === n - 1 || undefined}>
                  {s.h + next.h < 0.5 ? null : <path className="ui-strata__band" d={band} style={{ d: `path("${band}")` } as CSSProperties} />}
                  <rect className="ui-strata__bar" x={x(i)} width={bar} y={s.at - s.h / 2 + 0.75} height={Math.max(0, s.h - 1.5)} rx={Math.min(6, s.h / 3, bar / 2)} />
                  {i === n - 1 && next.h > 0 ? <rect className="ui-strata__cap" x={next.x - 4} width={4} y={next.y - next.h / 2} height={next.h} rx={2} /> : null}
                </g>
              );
            })}
          </g>
        ))}
        {line === null || w < MID ? null : (
          <g className="ui-strata__was">
            <line x1={x(n - 1) - 8} x2={x(n - 1) + bar + 8} y1={line} y2={line} />
            <text x={x(n - 1) + bar + 12} y={line - 6}>{was!.label}</text>
          </g>
        )}
      </svg>
      <ol className="ui-strata__axis">
        {shown.map((c, i) => {
          const wide = Math.max(bar, step);
          const say = (n - 1 - i) % every === 0;
          const style = { '--x': `${x(i) + bar / 2 - wide / 2}px`, '--w': `${wide}px` } as CSSProperties;
          return (
            <li key={c.id} style={style} data-on={c.on || undefined}>
              {onColumn === undefined || wide < TAPPABLE ? (
                <span><span className="visually-hidden">{c.name}</span><small aria-hidden="true">{say ? c.label : ''}</small></span>
              ) : (
                <button type="button" aria-label={c.name} aria-current={c.on ? 'true' : undefined} onClick={() => onColumn(c.id)}>
                  <small aria-hidden="true">{say ? c.label : ''}</small>
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <Landing layers={layers} row={row} label={label} centers={centers} height={size.row} left={left} onHot={setHot} />
    </div>
  );
}

// ── El río ──────────────────────────────────────────────────────────────────────────────

export interface RiverSource {
  id: string;
  /** Su nombre y su cifra: con sitio, a la izquierda. */
  label: ReactNode;
  value: number;
  /** Lo que no entró: salió de lo que ya había. */
  short?: boolean;
}
export interface RiverProps extends Rows {
  sources: readonly RiverSource[];
  /** Uno por renglón. Suman lo mismo que las fuentes. */
  values: readonly number[];
  onSource?: () => void;
  /** Cómo se llama abrir las fuentes: «En qué entró». */
  sourceLabel: string;
}

export function River({ sources, values, layers, row, label, onSource, sourceLabel, className }: RiverProps) {
  const [ref, w] = useWidth<HTMLDivElement>(358);
  const [hot, setHot] = useState<string | null>(null);
  const live = useLive();
  const size = sizes(w);
  const named = w >= MID;
  const height = Math.max(layers.length * size.row, size.least);
  const left = w - size.rows;
  const bank = named ? (w >= WIDE ? 216 : 150) : 0;
  const bar = named ? 24 : 28;
  const start = bank + bar + 6;
  const k = (height - 4) / Math.max(1, sum(values));
  const stack = (list: readonly number[]) => {
    let y = 2;
    return list.map((v) => {
      y += v * k;
      return { at: y - (v * k) / 2, h: v * k };
    });
  };
  const from = stack(sources.map((s) => s.value));
  const to = stack(values);
  const names = settleRows(from.map((s) => s.at), 44, height);
  const centers = settleRows(to.map((s) => s.at), size.row, height);
  const ends = landing(centers, to.map((s) => s.h), height);
  const Bank = onSource === undefined ? 'div' : 'button';
  return (
    <div ref={ref} className={cx('ui-strata', 'ui-river', className)} style={{ blockSize: height }} data-hot={hot !== null || undefined} data-live={live}>
      <svg width={w} height={height} aria-hidden="true">
        {layers.map((l, j) => {
          const band = ribbonPath(start, to[j]!.at, to[j]!.h, left - 8, centers[j]!, ends[j]!);
          return (
            <g key={l.id} style={{ '--tint': l.tint } as CSSProperties} data-hot={hot === l.id || undefined} data-strong={l.strong === true || undefined}>
              <g data-on data-last>
                <path className="ui-strata__band" d={band} style={{ d: `path("${band}")` } as CSSProperties} />
                <rect className="ui-strata__cap" x={left - 12} width={4} y={centers[j]! - ends[j]! / 2} height={ends[j]!} rx={2} />
              </g>
            </g>
          );
        })}
        {sources.map((s, i) => <rect key={s.id} className="ui-river__bank" data-short={s.short === true || undefined} x={bank} width={bar} y={from[i]!.at - from[i]!.h / 2 + 1} height={Math.max(2, from[i]!.h - 2)} rx={Math.min(8, from[i]!.h / 3)} />)}
      </svg>
      <Bank className="ui-river__from" {...(onSource === undefined ? {} : { type: 'button' as const, onClick: onSource })} aria-label={sourceLabel} style={{ inlineSize: bank + bar }}>
        {named ? sources.map((s, i) => <span key={s.id} style={{ '--at': `${names[i]}px`, insetInlineEnd: bar + 12 } as CSSProperties}>{s.label}</span>) : null}
      </Bank>
      <Landing layers={layers} row={row} label={label} centers={centers} height={size.row} left={left} onHot={setHot} />
    </div>
  );
}

// ── Una sola cosa, paso a paso ──────────────────────────────────────────────────────────

export interface StepColumn {
  id: string;
  label: string;
  /** Todo, dicho: «noviembre 2026, RD$95,500.00». */
  name: string;
  /** Con signo: lo que quedó puede ir hacia abajo. */
  value: number;
  /** Su cifra, corta: va encima si cabe. */
  said: string;
  /** La cifra entera, que la sustituye cuando la columna es ancha. */
  full?: string;
  on: boolean;
}
export interface StepsProps {
  columns: readonly StepColumn[];
  label: string;
  /** Color CSS. Sin él, el de la app. */
  tint?: string;
  onColumn?: (id: string) => void;
}

/** Cuánto en cada mes, en columnas que se tocan: las del periodo, llenas; las de antes, apagadas. */
export function Steps({ columns, label, tint, onColumn }: StepsProps) {
  const [ref, w] = useWidth<HTMLOListElement>(358);
  const each = w / Math.max(1, columns.length);
  const top = Math.max(0, ...columns.map((c) => c.value));
  const low = Math.min(0, ...columns.map((c) => c.value));
  const all = Math.max(1, top - low);
  const every = Math.max(1, Math.ceil(34 / each));
  return (
    <ol ref={ref} className="ui-steps" aria-label={label} style={{ '--zero': `${(-low / all) * 100}%`, ...(tint === undefined ? {} : { '--tint': tint }) } as CSSProperties}>
      {columns.map((c, i) => {
        const inside = (
          <>
            <span className="ui-steps__plot" aria-hidden="true">
              <i data-down={c.value < 0 || undefined} style={{ '--h': `${(Math.abs(c.value) / all) * 100}%` } as CSSProperties}>{each >= 52 && c.value !== 0 ? <b>{c.full !== undefined && each >= c.full.length * 8 + 16 ? c.full : c.said}</b> : null}</i>
            </span>
            <small aria-hidden="true">{(columns.length - 1 - i) % every === 0 ? c.label : ''}</small>
          </>
        );
        return (
          <li key={c.id} data-on={c.on || undefined}>
            {onColumn === undefined || each < TAPPABLE ? <span><span className="visually-hidden">{c.name}</span>{inside}</span> : <button type="button" aria-label={c.name} aria-current={c.on ? 'true' : undefined} onClick={() => onColumn(c.id)}>{inside}</button>}
          </li>
        );
      })}
    </ol>
  );
}

export interface RoadProps {
  label: string;
  /** Lo que se llevaba en cada paso, ya sumado. */
  now: readonly number[];
  before: readonly number[] | null;
  /** Cuántos pasos tiene el periodo entero. */
  length: number;
  /** Lo escrito debajo de un paso. `null` donde no va nada. */
  tick: (step: number) => string | null;
  /** Lo que se dice de un paso: su día, lo que se llevaba y lo que se llevaba la otra vez. */
  read: (step: number) => ReactNode;
  tint?: string;
}

/** Cómo se fue juntando, contra la vez anterior. Se recorre con el dedo. */
export function Road({ label, now, before, length, tick, read, tint }: RoadProps) {
  const [ref, w] = useWidth<HTMLDivElement>(358);
  const [at, setAt] = useState<number | null>(null);
  const height = w < MID ? 220 : LEAST.wide - AXIS;
  const top = Math.max(1, ...now, ...(before ?? []));
  const low = Math.min(0, ...now, ...(before ?? []));
  const x = (i: number) => 4 + (length < 2 ? 0 : (i / (length - 1)) * (w - 12));
  const y = (v: number) => 12 + (1 - (v - low) / (top - low)) * (height - 16);
  const path = (list: readonly number[]) => list.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const end = now.length - 1;
  const step = Math.min(at ?? end, length - 1);
  const move = (by: number) => setAt(Math.max(0, Math.min(length - 1, step + by)));
  if (end < 0) return null;
  return (
    <div ref={ref} className="ui-road" style={tint === undefined ? undefined : ({ '--tint': tint } as CSSProperties)}>
      <div className="ui-road__say" aria-live="polite">{read(step)}</div>
      <div
        className="ui-road__plot"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={1}
        aria-valuemax={length}
        aria-valuenow={step + 1}
        style={{ blockSize: height }}
        onKeyDown={(e) => {
          const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
          if (by === undefined) return;
          e.preventDefault();
          move(by);
        }}
        onPointerMove={(e) => setAt(Math.max(0, Math.min(length - 1, Math.round(((e.clientX - e.currentTarget.getBoundingClientRect().left - 4) / (w - 12)) * (length - 1)))))}
        onPointerLeave={() => setAt(null)}
      >
        <svg width={w} height={height} aria-hidden="true">
          <line className="ui-road__zero" x1={0} x2={w} y1={y(0)} y2={y(0)} />
          <path className="ui-road__area" d={`${path(now)}L${x(end)} ${y(0)}L${x(0)} ${y(0)}Z`} />
          {before === null ? null : <path className="ui-road__before" d={path(before)} />}
          <path className="ui-road__now" d={path(now)} />
          {at === null ? null : <line className="ui-road__at" x1={x(step)} x2={x(step)} y1={8} y2={height} />}
          {before?.[step] === undefined || at === null ? null : <circle className="ui-road__dot" data-before r={4} cx={x(step)} cy={y(before[step])} />}
          {now[step] === undefined ? null : <circle className="ui-road__dot" r={6} cx={x(step)} cy={y(now[step])} />}
        </svg>
      </div>
      <div className="ui-road__axis" aria-hidden="true">
        {Array.from({ length }, (_, i) => tick(i)).map((s, i) => (s === null ? null : <small key={i} style={{ insetInlineStart: x(i) }}>{s}</small>))}
      </div>
    </div>
  );
}
