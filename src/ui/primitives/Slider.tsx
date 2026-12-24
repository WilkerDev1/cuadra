import type { CSSProperties } from 'react';
import { cx } from '../lib';

export interface SliderProps {
  label: string;
  value: number;
  min?: number;
  max: number;
  step: number;
  /** Lo que lee el lector en lugar del número: «RD$2,000 más». */
  valueText: string;
  onChange: (value: number) => void;
  className?: string;
}

/** Probar una cantidad y ver qué pasa. Para escribirla exacta, `MoneyInput`. El rótulo y el resultado van al lado, escritos. */
export function Slider({ label, value, min = 0, max, step, valueText, onChange, className }: SliderProps) {
  return (
    <input
      type="range"
      className={cx('ui-slider', className)}
      style={{ '--v': (value - min) / (max - min) } as CSSProperties}
      aria-label={label}
      aria-valuetext={valueText}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.currentTarget.value))}
    />
  );
}
