import { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { haptic } from '../haptics';
import { cx } from '../lib';

export interface TileOption<V extends string> {
  value: V;
  label: ReactNode;
  icon?: LucideIcon;
  /** En vez del icono, un dibujo de lo que se elige. No lleva texto: lo dice `label`. */
  picture?: ReactNode;
  /** Ocupa la fila entera. */
  wide?: boolean;
}

interface Common<V extends string> {
  /** Id del título que pregunta. */
  labelledBy: string;
  options: readonly TileOption<V>[];
  /** Columnas en estrecho. Con poco sitio o letra grande se reducen solas. */
  columns?: 2 | 3;
  /** `stack` icono sobre el texto; `row` icono al lado, para textos largos. */
  layout?: 'stack' | 'row';
  className?: string;
}
export type ChoiceTilesProps<V extends string> = Common<V> &
  ({ multiple: true; value: readonly V[]; onChange: (value: V[]) => void } | { multiple?: false; value: V | null; onChange: (value: V) => void });

/**
 * Contestar tocando: piezas grandes con icono, para una pregunta que ocupa la pantalla. La forma del icono cede al
 * elegirla. Una respuesta es `radiogroup` con flechas; varias, botones que se marcan. Para elegir dentro de un formulario
 * están `ButtonGroup`, `Radio` y `Checkbox`.
 */
export function ChoiceTiles<V extends string>(props: ChoiceTilesProps<V>) {
  const { labelledBy, options, columns = 2, layout = 'stack', className } = props;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const on = (v: V) => (props.multiple === true ? props.value.includes(v) : props.value === v);
  const pick = (v: V) => {
    haptic('key');
    if (props.multiple === true) props.onChange(on(v) ? props.value.filter((x) => x !== v) : [...props.value, v]);
    else props.onChange(v);
  };
  const single = props.multiple !== true;
  const focusable = single ? Math.max(0, options.findIndex((o) => on(o.value))) : -1;
  const onKey = (e: KeyboardEvent, index: number) => {
    if (!single) return;
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (dir === 0) return;
    e.preventDefault();
    refs.current[(index + dir + options.length) % options.length]?.focus();
  };
  return (
    <div role={single ? 'radiogroup' : 'group'} aria-labelledby={labelledBy} className={cx('ui-tiles', `ui-tiles--${layout}`, className)} style={{ '--cols': columns } as CSSProperties}>
      {options.map((o, i) => {
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            {...(single ? { role: 'radio', 'aria-checked': on(o.value), tabIndex: i === focusable ? 0 : -1 } : { 'aria-pressed': on(o.value) })}
            className={cx('ui-tile', 'ui-state', o.wide === true && 'ui-tile--wide')}
            onClick={() => pick(o.value)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {o.picture === undefined ? null : (
              <span className="ui-tile__picture" aria-hidden="true">
                {o.picture}
              </span>
            )}
            {Icon === undefined ? null : (
              <span className="ui-tile__mark" aria-hidden="true">
                <Icon />
              </span>
            )}
            <span className="ui-tile__label">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
