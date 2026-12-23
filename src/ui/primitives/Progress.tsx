import { useId, type CSSProperties, type ReactNode } from 'react';
import { cx } from '../lib';

export interface LoadingIndicatorProps {
  /** Texto para lectores de pantalla. */
  label: string;
  /** Lado (CSS). Por defecto 3rem. */
  size?: string;
  /** Dentro de un disco tonal: cuando flota sobre contenido. */
  contained?: boolean;
  /** Toma el color del texto que lo rodea (botones). */
  inherit?: boolean;
}

/** Espera corta sin medida: el sello busca su cuadro. Con movimiento reducido queda quieto. */
export function LoadingIndicator({ label, size, contained, inherit }: LoadingIndicatorProps) {
  return (
    <span
      role="status"
      className={cx('ui-loading', contained === true && 'ui-loading--contained', inherit === true && 'ui-loading--inherit')}
      style={size === undefined ? undefined : ({ '--size': size } as CSSProperties)}
    >
      <span className="ui-loading__shape" aria-hidden="true" />
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

export interface ProgressProps {
  /** Qué avanza: «Importando». */
  label: string;
  /** De 0 a 1. */
  value: number;
  /** A la derecha del rótulo: «120 de 340». */
  detail?: ReactNode;
}

/** Avance con medida: la onda recorre la pista y al terminar se queda recta. */
export function Progress({ label, value, detail }: ProgressProps) {
  const id = useId();
  const v = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  return (
    <div className="ui-progress">
      <div className="ui-progress__head">
        <span id={id}>{label}</span>
        {detail === undefined ? null : <span className="num">{detail}</span>}
      </div>
      <div
        className="ui-progress__bar"
        data-done={v >= 1 ? '' : undefined}
        style={{ '--v': v } as CSSProperties}
        role="progressbar"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(v * 100)}
      >
        <span className="ui-progress__track" />
        <span className="ui-progress__done">
          <span className="ui-progress__wave" />
        </span>
      </div>
    </div>
  );
}
