import { useMemo, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { Currency, IsoDate, Minor } from '../../core/types';
import { useT } from '../../i18n';
import { formatDayMonth, getLocale } from '../../i18n/format';
import { cx } from '../lib';
import { AmountText, DEFAULT_CURRENCY } from '../domain/AmountText';
import { useAmountString } from '../domain/hidden';
import { TableFallback, useWidth } from './Charts';
import { balanceScale, stepPath, turningPoints } from './chartMath';

export interface ProjectionPoint {
  date: IsoDate;
  balanceMinor: Minor;
}

export interface ProjectionProps {
  /** Nombre accesible: «Saldo hasta el 22 ene». */
  title: string;
  /** Un punto por día, sin huecos. */
  points: readonly ProjectionPoint[];
  /** El día más bajo: queda marcado y con su cifra. */
  lowest: ProjectionPoint;
  /** Dinero apartado: el piso bajo el saldo. */
  floorMinor?: Minor;
  /** Cómo iba sin el cambio que se está probando. */
  before?: readonly ProjectionPoint[];
  /** Día elegido, si lo lleva la pantalla. */
  selected?: IsoDate | null;
  onSelect?: (date: IsoDate | null) => void;
  currency?: Currency;
  height?: number;
}

/**
 * El saldo de aquí a unas semanas, en escalones: cada uno es algo que entra o sale. El punto más bajo lleva su cifra; al
 * recorrerlo (dedo, ratón o flechas) la lleva el día elegido.
 */
export function Projection({ title, points, lowest, floorMinor = 0, before, selected, onSelect, currency = DEFAULT_CURRENCY, height = 176 }: ProjectionProps) {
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
  const scale = useMemo(() => balanceScale([...points, ...(before ?? [])].map((p) => p.balanceMinor).concat(floorMinor), height), [points, before, floorMinor, height]);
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
    <figure className="ui-chart ui-proj">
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
          {scale.top === 0 ? null : <line x1={0} x2={width} y1={scale.y(scale.top)} y2={scale.y(scale.top)} className="ui-proj__guide" />}
          <path d={`${line}V${zero}H0Z`} className="ui-proj__area" />
          {scale.bottom < 0 ? <rect x={0} width={width} y={zero} height={Math.max(0, height - zero)} className="ui-proj__under" /> : null}
          <line x1={0} x2={width} y1={zero} y2={zero} className="ui-proj__zero" />
          {floorMinor > 0 ? <line x1={0} x2={width} y1={scale.y(floorMinor)} y2={scale.y(floorMinor)} className="ui-proj__floor" /> : null}
          {before === undefined ? null : <path d={path(before)} className="ui-proj__before" />}
          <path d={line} className="ui-proj__line" />
          {at >= 0 ? <line x1={middle(at)} x2={middle(at)} y1={0} y2={height} className="ui-proj__cursor" /> : null}
          {low >= 0 && low !== shown ? <circle cx={middle(low)} cy={scale.y(lowest.balanceMinor)} r={4} className="ui-proj__low" /> : null}
          <circle cx={middle(shown)} cy={scale.y(mark.balanceMinor)} r={6} className={cx('ui-proj__dot', mark.balanceMinor < 0 && 'is-under')} />
        </svg>
        <span className="ui-proj__tag" aria-hidden="true" data-below={scale.y(mark.balanceMinor) < 52 || undefined} style={{ '--x': `${middle(shown)}px`, '--y': `${scale.y(mark.balanceMinor)}px`, '--w': `${width}px` } as CSSProperties}>
          <span>{formatDayMonth(mark.date)}</span>
          <AmountText minor={mark.balanceMinor} currency={currency} size="row" neutral />
        </span>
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
    </figure>
  );
}
