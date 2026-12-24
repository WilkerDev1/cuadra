// El estante: lo que se elige a menudo, a la vista, a un toque y siempre en el mismo sitio. Cada pieza se reconoce por su
// dibujo antes que por su nombre y la elegida se llena entera. La lista completa está detrás de la última pieza.
import { useId, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { haptic } from '../haptics';
import { cx } from '../lib';
import { FieldNote } from './Form';

export interface ShelfItem {
  value: string;
  label: string;
  /** Cómo se lee entera, si `label` abrevia: «sábado 19 de diciembre». */
  name?: string;
  /** Su dibujo: `CategoryMark`, un icono, el número del día. */
  mark?: ReactNode;
  /** Segunda línea: el saldo de la cuenta, el monto de siempre. */
  detail?: ReactNode;
  /** Color CSS con el que se llena al elegirla. Sin él, el de la app. */
  tint?: string;
  /** Ahora no se puede elegir. El motivo va en `name`. */
  off?: boolean;
}

export interface ShelfProps {
  /** Nombre del grupo para lectores de pantalla. */
  label: string;
  items: readonly ShelfItem[];
  value: string | null;
  onChange: (value: string) => void;
  /** Tocar la elegida la quita. Sin él, no se puede quedar sin ninguna. */
  onClear?: () => void;
  /** `tile`: dibujo y nombre, en cuatro columnas (categorías, días). `row`: dibujo al lado de dos líneas (cuentas, conceptos). */
  shape?: 'tile' | 'row';
  /** La última pieza: abre la lista entera, el calendario. `chosen`: lo elegido está ahí dentro. */
  more?: { label: string; icon: LucideIcon; onPress: () => void; chosen?: boolean; expanded?: boolean } | undefined;
  /** Falta elegir: lo dice debajo y lo marca. */
  error?: ReactNode;
  /** El toque no le quita el foco a quien lo tiene: sugerencias mientras se escribe. */
  keepFocus?: boolean;
  className?: string;
}

export function Shelf({ label, items, value, onChange, onClear, shape = 'tile', more, error, keepFocus = false, className }: ShelfProps) {
  const errorId = useId();
  const grid = useRef<HTMLDivElement>(null);
  const invalid = error !== undefined && error !== null && error !== false && error !== '';
  const chosen = items.some((i) => i.value === value) ? value : null;
  // Con Tab se entra una vez, por la elegida; dentro, las flechas.
  const entry = chosen ?? items[0]?.value;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = [...(grid.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])].filter((b) => b.offsetParent !== null);
    const to = neighbour(all, document.activeElement, e.key);
    if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    to.focus();
  };
  return (
    <div className={cx('ui-shelf', `ui-shelf--${shape}`, invalid && 'ui-shelf--invalid', className)} role="group" aria-label={label} aria-describedby={invalid ? errorId : undefined}>
      <div className="ui-shelf__grid" ref={grid} onKeyDown={onKey} {...(keepFocus ? { onMouseDown: (e) => e.preventDefault() } : {})}>
        {items.map((i) => (
          <button
            key={i.value}
            type="button"
            className="ui-shelf__item ui-state"
            aria-pressed={i.value === value}
            aria-disabled={i.off === true || undefined}
            aria-label={i.name}
            title={i.name ?? i.label}
            tabIndex={i.value === entry ? 0 : -1}
            style={i.tint === undefined ? undefined : ({ '--tint': i.tint } as CSSProperties)}
            onClick={() => {
              if (i.off === true) return;
              haptic('key');
              if (i.value !== value) onChange(i.value);
              else onClear?.();
            }}
          >
            {i.mark === undefined ? null : <span className="ui-shelf__mark">{i.mark}</span>}
            <span className="ui-shelf__text">
              <span className="ui-shelf__label">{i.label}</span>
              {i.detail === undefined ? null : <span className="ui-shelf__detail num">{i.detail}</span>}
            </span>
          </button>
        ))}
        {more === undefined ? null : (
          <button
            type="button"
            className="ui-shelf__item ui-shelf__item--more ui-state"
            aria-pressed={more.chosen}
            aria-expanded={more.expanded}
            tabIndex={entry === undefined ? 0 : -1}
            onClick={() => {
              haptic('key');
              more.onPress();
            }}
          >
            <span className="ui-shelf__mark">
              <more.icon aria-hidden="true" />
            </span>
            <span className="ui-shelf__text">
              <span className="ui-shelf__label">{more.label}</span>
            </span>
          </button>
        )}
      </div>
      {invalid ? <FieldNote id={errorId}>{error}</FieldNote> : null}
    </div>
  );
}

/** La pieza de al lado, o la de la fila de arriba o de abajo que le quede más cerca. */
function neighbour(all: readonly HTMLButtonElement[], from: Element | null, key: string): HTMLButtonElement | undefined {
  const at = all.findIndex((b) => b === from);
  const here = all[at];
  if (here === undefined) return undefined;
  if (key === 'ArrowRight') return all[at + 1];
  if (key === 'ArrowLeft') return all[at - 1];
  if (key === 'Home') return all[0];
  if (key === 'End') return all.at(-1);
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return undefined;
  const down = key === 'ArrowDown';
  const rows = all.map((b) => b.offsetTop).filter((top) => (down ? top > here.offsetTop : top < here.offsetTop));
  if (rows.length === 0) return undefined;
  const row = down ? Math.min(...rows) : Math.max(...rows);
  return all.filter((b) => b.offsetTop === row).sort((a, b) => Math.abs(a.offsetLeft - here.offsetLeft) - Math.abs(b.offsetLeft - here.offsetLeft))[0];
}
