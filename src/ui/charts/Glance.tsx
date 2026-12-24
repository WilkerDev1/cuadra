// El saldo de un vistazo, para una ficha: sin ejes, sin tabla y sin rótulos que lo expliquen. Llena el alto que le den.
// Para un lector de pantalla es una imagen cuyo nombre lo dice entero. Las columnas de un vistazo son `MonthBars`.
import { useState, type CSSProperties, type PointerEvent } from 'react';
import type { Currency, Minor } from '../../core/types';
import { AmountText } from '../domain/AmountText';
import { trendShape } from './chartMath';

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
