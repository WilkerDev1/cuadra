import type { CSSProperties } from 'react';
import { cx } from '../lib';

export interface MeterProps {
  /** Lo que ya está, de 0 a 1. Más de 1 llena la barra. */
  value: number;
  /** Lo que ya tiene dueño y aún no ha pasado: detrás de lo anterior, en trama. */
  pending?: number;
  /** `ok` lo normal; `warn` conviene mirarlo; `over` se pasó. */
  tone?: 'ok' | 'warn' | 'over';
  /** Nombre y lectura para el lector de pantalla. Sin él la barra es un dibujo: las cifras tienen que estar al lado. */
  label?: string;
  className?: string;
}

const clamp = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

/** Cuánto de un tope o de una meta: presupuesto, apartado, factura a medio pagar. Para algo que avanza solo, `Progress`. */
export function Meter({ value, pending = 0, tone = 'ok', label, className }: MeterProps) {
  const done = clamp(value);
  const both = clamp(value + pending);
  return (
    <span
      className={cx('ui-meter', `ui-meter--${tone}`, className)}
      style={{ '--v': done, '--p': both } as CSSProperties}
      {...(label === undefined ? { 'aria-hidden': true } : { role: 'meter', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(done * 100) })}
    >
      {both > done ? <span className="ui-meter__pending" /> : null}
      <span className="ui-meter__done" />
    </span>
  );
}
