// Las de siempre, a un toque: piezas iguales en un bloque, sin desplazar nada de lado. La última («Otra») abre la lista
// entera. Para lo que se elige a menudo dentro de un formulario; la lista completa es de `Combobox` o de su `picker`.
import { useId, type ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import { haptic } from '../haptics';
import { cx } from '../lib';
import { FieldNote } from './Form';

export interface PickOption {
  value: string;
  label: ReactNode;
  /** Color que la distingue: el de la categoría. */
  mark?: string | undefined;
  /** Icono propio, en el color de `mark`, en lugar del punto. */
  icon?: LucideIcon | undefined;
  /** Sin icono que lo diga (una marca, un servicio): su inicial, en el color de `mark`. */
  initial?: string | undefined;
}

export interface PickGridProps {
  /** Nombre del grupo para lectores de pantalla. */
  label: string;
  options: readonly PickOption[];
  value: string | null;
  /** Tocar la elegida la quita. */
  onChange: (value: string | null) => void;
  /** Abre la lista entera. */
  more?: { label: ReactNode; expanded: boolean; onPress: () => void } | undefined;
  /** Falta elegir: lo dice debajo y lo marca. */
  error?: ReactNode;
  className?: string;
}

export function PickGrid({ label, options, value, onChange, more, error, className }: PickGridProps) {
  const errorId = useId();
  const invalid = error !== undefined && error !== null && error !== false && error !== '';
  return (
    <div className={cx('ui-picks', invalid && 'ui-picks--invalid', className)} role="group" aria-label={label} aria-describedby={invalid ? errorId : undefined}>
      <div className="ui-picks__grid">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className="ui-pick ui-state"
            aria-pressed={o.value === value}
            onClick={() => {
              haptic('key');
              onChange(o.value === value ? null : o.value);
            }}
          >
            {o.icon !== undefined ? (
              <o.icon className="ui-pick__icon" style={o.mark === undefined ? undefined : { color: o.mark }} aria-hidden="true" />
            ) : o.initial !== undefined ? (
              <span className="ui-pick__icon ui-pick__initial" style={o.mark === undefined ? undefined : { color: o.mark }} aria-hidden="true">{o.initial}</span>
            ) : o.mark === undefined ? null : (
              <span className="ui-pick__dot" style={{ background: o.mark }} aria-hidden="true" />
            )}
            <span className="ui-pick__label">{o.label}</span>
          </button>
        ))}
        {more === undefined ? null : (
          <button type="button" className="ui-pick ui-pick--more ui-state" aria-expanded={more.expanded} onClick={more.onPress}>
            <span className="ui-pick__label">{more.label}</span>
            <ChevronDown aria-hidden="true" />
          </button>
        )}
      </div>
      {invalid ? <FieldNote id={errorId}>{error}</FieldNote> : null}
    </div>
  );
}
