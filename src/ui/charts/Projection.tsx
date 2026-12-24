import { useId, useMemo, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { Currency, IsoDate, Minor } from '../../core/types';
import { useT } from '../../i18n';
import { formatDayMonth, getLocale } from '../../i18n/format';
import { cx } from '../lib';
import { AmountText } from '../domain/AmountText';
import { useAmountString } from '../domain/hidden';
import { TableFallback, useWidth } from './Charts';
import { balanceScale, spreadMarks, stepPath, turningPoints } from './chartMath';

export interface ProjectionPoint {
  date: IsoDate;
  balanceMinor: Minor;
}

/** Lo que mueve el saldo ese día, con su cara: va en el escalón que hace. */
export interface ProjectionMark {
  date: IsoDate;
  /** Cuánto mueve: si dos se pisan, queda la que más. */
  weight: number;
  mark: ReactNode;
}

export interface ProjectionProps {
  /** Nombre accesible: «Saldo hasta el 22 ene». */
  title: string;
  /** Un punto por día, sin huecos. */
  points: readonly ProjectionPoint[];
  /** El día más bajo: queda marcado. Su cifra la dice la pantalla. */
  lowest: ProjectionPoint;
  /** Dinero apartado: el piso bajo el saldo. */
  floorMinor?: Minor;
  /** Cómo iba sin el cambio que se está probando. */
  before?: readonly ProjectionPoint[];
  /** Día elegido, si lo lleva la pantalla. */
  selected?: IsoDate | null;
  onSelect?: (date: IsoDate | null) => void;
  /** Lo que más lo mueve, sobre su escalón. Las que se pisan no salen. */
  marks?: readonly ProjectionMark[];
  /** `forest`: el fondo de la losa, de lado a lado; su tabla (`ProjectionTable`) la pone la pantalla. */
  tone?: 'card' | 'forest';
  currency: Currency;
  height?: number;
}

/** Lo que mide una cara, con su aire (charts.css). */
const MARK_SIZE = 32;
const AXIS = 28;

/**
 * El saldo de aquí a unas semanas, en escalones: cada uno es algo que entra o sale. Marca el punto más bajo; al recorrerlo
 * (dedo, ratón o flechas) el día elegido lleva su cifra.
 */
export function Projection({ title, points, lowest, floorMinor = 0, before, selected, onSelect, marks = [], tone = 'card', currency, height = 176 }: ProjectionProps) {
  const t = useT();
  const amount = useAmountString();
  const [wrapRef, width] = useWidth<HTMLDivElement>(600);
  const [own, setOwn] = useState<IsoDate | null>(null);
  const day = selected === undefined ? own : selected;
  const pick = (date: IsoDate | null) => {
    setOwn(date);
    onSelect?.(date);
  };
  const n = points.length;
  const lift = marks.length === 0 ? 0 : MARK_SIZE;
  // En la losa los días van escritos dentro, bajo el cero.
  const drop = tone === 'forest' ? AXIS : 0;
  const scale = useMemo(() => {
    const { bottom, y } = balanceScale([...points, ...(before ?? [])].map((p) => p.balanceMinor).concat(floorMinor), height - lift - drop);
    return { bottom, y: (minor: Minor) => lift + y(minor) };
  }, [points, before, floorMinor, height, lift, drop]);
  const clip = useId();
  const slot = width / Math.max(1, n);
  const path = (list: readonly ProjectionPoint[]) => stepPath(list.map((p, i) => ({ x: i * slot, y: scale.y(p.balanceMinor) })), width);
  const line = path(points);
  const zero = scale.y(0);
  const at = day === null ? -1 : points.findIndex((p) => p.date === day);
  const low = points.findIndex((p) => p.date === lowest.date);
  const shown = at >= 0 ? at : low;
  const mark = points[shown];
  const say = (p: ProjectionPoint) => `${formatDayMonth(p.date)}: ${amount(p.balanceMinor, { locale: getLocale(), currency })}`;
  const middle = (i: number) => Math.min(width - 2, i * slot + slot / 2);

  const faces = spreadMarks(
    marks.flatMap((m) => {
      const i = points.findIndex((p) => p.date === m.date);
      if (i < 0) return [];
      // Encima del escalón: del borde del que baja, o de lo alto del que sube.
      const y = Math.min(scale.y(points[i]!.balanceMinor), scale.y(points[Math.max(0, i - 1)]!.balanceMinor));
      return [{ ...m, x: Math.min(width - MARK_SIZE, Math.max(MARK_SIZE, i * slot)), y }];
    }),
    MARK_SIZE + 8,
    Math.max(3, Math.floor(width / 96)),
  );

  const pickAt = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(((e.clientX - box.left) / box.width) * n);
    pick(points[Math.max(0, Math.min(n - 1, i))]?.date ?? null);
  };
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 7, PageDown: -7, Home: -n, End: n }[e.key];
    if (e.key === 'Escape' && at >= 0) {
      e.stopPropagation();
      pick(null);
      return;
    }
    if (step === undefined || n === 0) return;
    e.preventDefault();
    pick(points[Math.max(0, Math.min(n - 1, shown + step))]?.date ?? null);
  };

  if (mark === undefined) return null;
  return (
    <figure className={cx('ui-chart', 'ui-proj', `ui-proj--${tone}`)}>
      <figcaption className="visually-hidden">{title}</figcaption>
      <div
        ref={wrapRef}
        className="ui-proj__plot"
        role="slider"
        tabIndex={0}
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, n - 1)}
        aria-valuenow={shown}
        aria-valuetext={at >= 0 ? say(mark) : t('ui.chart.lowest', { day: say(mark) })}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pickAt(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons > 0) pickAt(e);
        }}
      >
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          <path d={`${line}V${scale.bottom < 0 ? zero : zero + drop + 8}H0Z`} className="ui-proj__area" {...(tone === 'forest' && scale.bottom < 0 ? { clipPath: `url(#${clip}a)` } : {})} />
          {/* En la losa, lo que falta va del cero para abajo hasta el camino, y nada más. */}
          {tone === 'forest' && scale.bottom < 0 ? (
            <>
              <clipPath id={`${clip}a`}><rect width={width} height={zero} /></clipPath>
              <clipPath id={`${clip}b`}><rect y={zero} width={width} height={height} /></clipPath>
              <path d={`${line}V${zero}H0Z`} className="ui-proj__short" clipPath={`url(#${clip}b)`} />
            </>
          ) : null}
          {tone === 'card' && scale.bottom < 0 ? <rect x={0} width={width} y={zero} height={Math.max(0, height - zero)} className="ui-proj__under" /> : null}
          <line x1={0} x2={width} y1={zero} y2={zero} className="ui-proj__zero" />
          {floorMinor > 0 ? <line x1={0} x2={width} y1={scale.y(floorMinor)} y2={scale.y(floorMinor)} className="ui-proj__floor" /> : null}
          {before === undefined ? null : <path d={path(before)} className="ui-proj__before" />}
          <path d={line} className="ui-proj__line" />
          {at >= 0 ? <line x1={middle(at)} x2={middle(at)} y1={0} y2={height} className="ui-proj__cursor" /> : null}
          {low >= 0 && low !== shown ? <circle cx={middle(low)} cy={scale.y(lowest.balanceMinor)} r={4} className="ui-proj__low" /> : null}
          <circle cx={middle(shown)} cy={scale.y(mark.balanceMinor)} r={6} className={cx('ui-proj__dot', mark.balanceMinor < 0 && 'is-under')} />
        </svg>
        {faces.map((m) => <span key={m.date} className="ui-proj__mark" aria-hidden="true" style={{ '--x': `${m.x}px`, '--y': `${m.y}px` } as CSSProperties}>{m.mark}</span>)}
        {at < 0 ? null : <span className="ui-proj__tag" aria-hidden="true" data-below={scale.y(mark.balanceMinor) < 52 || undefined} style={{ '--x': `${middle(shown)}px`, '--y': `${scale.y(mark.balanceMinor)}px`, '--w': `${width}px` } as CSSProperties}>
          <span>{formatDayMonth(mark.date)}</span>
          <AmountText minor={mark.balanceMinor} currency={currency} size="row" neutral />
        </span>}
        {floorMinor > 0 ? (
          <span className="ui-proj__name" aria-hidden="true" style={{ '--y': `${scale.y(floorMinor)}px` } as CSSProperties}>
            {t('ui.chart.floor')}
          </span>
        ) : null}
      </div>
      <div className="ui-proj__axis num" aria-hidden="true">
        <span>{t('ui.date.today')}</span>
        {n > 20 ? <span>{formatDayMonth(points[Math.floor((n - 1) / 2)]!.date)}</span> : null}
        <span>{formatDayMonth(points[n - 1]!.date)}</span>
      </div>
      {tone === 'forest' ? null : <ProjectionTable title={title} points={points} lowest={lowest} before={before} currency={currency} />}
    </figure>
  );
}

/** Lo mismo en números. Dentro de la losa no cabe: ahí la pone la pantalla, debajo. */
export function ProjectionTable({ title, points, lowest, before, currency }: { title: string; points: readonly ProjectionPoint[]; lowest: ProjectionPoint; before?: readonly ProjectionPoint[] | undefined; currency: Currency }) {
  const t = useT();
  return (
    <TableFallback
      caption={title}
      head={[t('ui.chart.day'), ...(before === undefined ? [] : [t('ui.chart.before')]), t('ui.chart.balance')]}
      rows={turningPoints(points, [lowest.date]).map((p) => {
        const was = before?.find((b) => b.date === p.date);
        return {
          key: p.date,
          cells: [
            p.date === lowest.date ? t('ui.chart.lowest', { day: formatDayMonth(p.date) }) : formatDayMonth(p.date),
            ...(before === undefined ? [] : [was === undefined ? '' : <AmountText key="b" minor={was.balanceMinor} size="table" notation="parens" currency={currency} neutral />]),
            <AmountText key="a" minor={p.balanceMinor} size="table" notation="parens" currency={currency} neutral />,
          ],
        };
      })}
    />
  );
}
