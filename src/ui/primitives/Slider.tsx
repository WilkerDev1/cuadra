import type { CSSProperties } from 'react';
import { cx } from '../lib';

export interface SliderProps {
  /** Nombre para el lector de pantalla. */
  label: string;
  min?: number;
  max: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
  /** Lo que se lee en cada punto: «RD$2,000.00 al mes, llegas en marzo». */
  says: string;
  /** Un punto de la barra que conviene tener a la vista: donde se está hoy. */
  notch?: number;
  className?: string;
}

/** Probar cuánto, arrastrando: el resultado cambia mientras se mueve. Para escribir una cifra exacta, un campo. */
export function Slider({ label, min = 0, max, step = 1, value, onChange, says, notch, className }: SliderProps) {
  const share = (n: number) => (max === min ? 0 : (n - min) / (max - min));
  return (
    <span className={cx('ui-slider', className)} style={{ '--v': share(value), ...(notch === undefined ? {} : { '--n': share(notch) }) } as CSSProperties}>
      <input type="range" aria-label={label} aria-valuetext={says} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.currentTarget.value))} />
      {notch === undefined || notch === value ? null : <i aria-hidden="true" />}
    </span>
  );
}
