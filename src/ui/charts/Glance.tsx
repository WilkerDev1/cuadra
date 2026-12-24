// Dibujos de un vistazo, para una ficha: sin ejes, sin tabla y sin rótulos que los expliquen. Llenan el alto que les den.
// Lo que dicen se lee entero con un lector de pantalla: `Columns` es una lista; `Trend`, una imagen con su nombre.
import { useState, type CSSProperties, type PointerEvent } from 'react';
import type { Currency, Minor } from '../../core/types';
import { cx } from '../lib';
import { AmountText } from '../domain/AmountText';
import { trendShape } from './chartMath';

export interface ColumnDatum {
  id: string;
  /** Bajo la columna: «dic», o el día. */
  label: string;
  /** Segunda línea: el mes de ese día, solo donde cambia. */
  under?: string;
  /** Para el lector de pantalla: «8 de diciembre». */
  name: string;
  minor: Minor;
}

export interface ColumnsProps {
  /** Nombre accesible: «Luz, últimas veces». */
  title: string;
  /** De lo más viejo a lo más nuevo. */
  data: readonly ColumnDatum[];
  currency: Currency;
  /** La que va en color. Las demás, apagadas. */
  marked: string;
  /** El monto de la marcada ya se lee al lado: aquí sale solo el de la que se señale. */
  said?: boolean;
  tone?: 'in' | 'out' | 'neutral';
}

/** Cuánto fue cada vez: una columna por vez o por mes, una de ellas en color. Señalar otra enseña su monto. */
export function Columns({ title, data, currency, marked, said = false, tone = 'neutral' }: ColumnsProps) {
  const [over, setOver] = useState<string | null>(null);
  const shown = over ?? (said ? null : marked);
  const max = Math.max(1, ...data.map((d) => d.minor));
  return (
    <figure className={cx('ui-columns', `ui-columns--${tone}`)} onPointerLeave={() => setOver(null)}>
      <figcaption className="visually-hidden">{title}</figcaption>
      <ul role="list" style={{ '--n': data.length } as CSSProperties}>
        {data.map((d, i) => (
          <li
            key={d.id}
            className={cx(d.id === marked && 'is-marked', d.id === shown && 'is-shown')}
            style={{ '--v': d.minor / max, '--i': i } as CSSProperties}
            onPointerEnter={() => setOver(d.id)}
          >
            <span className="visually-hidden">{d.name}</span>
            <span className={d.id === shown ? 'ui-columns__amount' : 'visually-hidden'}>
              <AmountText minor={d.minor} currency={currency} size="row" neutral />
            </span>
            <span className="ui-columns__plot" aria-hidden="true">
              <span />
            </span>
            <span className="ui-columns__label" aria-hidden="true">
              {d.label}
              {d.under === undefined ? null : <span>{d.under}</span>}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export interface TrendPoint {
  /** Al señalarlo: «13 dic». */
  label: string;
  minor: Minor;
  /** Dónde cae a lo ancho, de 0 (el primer día) a 1 (hoy). */
  at: number;
}

export interface TrendProps {
  /** Nombre accesible, con lo que se ve: «Saldo desde el 24 sep: de RD$… a RD$…». */
  title: string;
  points: readonly TrendPoint[];
  currency: Currency;
  /** A saltos: lo que se debe cambia un día y se queda hasta el siguiente. */
  step?: boolean;
  /** Los dos extremos, al pie. */
  start: string;
  end: string;
}

/** Cómo ha ido un saldo. Señalar un día enseña cuánto había. */
export function Trend({ title, points, currency, step = false, start, end }: TrendProps) {
  const [at, setAt] = useState<number | null>(null);
  const { line, area, dots } = trendShape(points, step);
  const pick = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width;
    // A saltos vale el último cambio; en una línea, el día más cercano.
    const near = step ? points.findLastIndex((p) => p.at <= x) : points.reduce((best, p, i) => (Math.abs(p.at - x) < Math.abs(points[best]!.at - x) ? i : best), 0);
    setAt(Math.max(0, near));
  };
  const last = dots.length - 1;
  const shown = at ?? last;
  const dot = dots[shown];
  const point = at === null ? undefined : points[at];
  // Sin señalar nada, el punto está en hoy, que en un saldo a saltos queda más allá del último cambio.
  const x = at === null ? 1 : (point?.at ?? 0);
  return (
    <figure className="ui-trend" role="img" aria-label={title} onPointerMove={pick} onPointerLeave={() => setAt(null)}>
      {point === undefined ? null : (
        <span className="ui-trend__said" style={{ '--x': x } as CSSProperties}>
          <span>{point.label}</span>
          <AmountText minor={point.minor} currency={currency} size="row" neutral />
        </span>
      )}
      <span className="ui-trend__plot">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={area} className="ui-trend__area" />
          <path d={line} className="ui-trend__line" />
        </svg>
        {dot === undefined ? null : <span className="ui-trend__dot" style={{ '--x': x, '--y': `${dot.y}%` } as CSSProperties} />}
      </span>
      <span className="ui-trend__ends">
        <span>{start}</span>
        <span>{end}</span>
      </span>
    </figure>
  );
}
