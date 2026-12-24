import { forwardRef, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { X, type LucideIcon } from 'lucide-react';
import { useT } from '../../i18n';
import { cx, htmlAttrs } from '../lib';
import { useControlProps } from './Form';

// ── Chip ────────────────────────────────────────────────────────────────────────────────

export interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value'> {
  /** `choice` pastilla seleccionable; `filter` con valor y ×; `info` estático. */
  variant?: 'choice' | 'filter' | 'info';
  /** Solo `choice`: seleccionado (pastilla verde; nunca lima). */
  selected?: boolean;
  icon?: LucideIcon;
  /** Solo `filter`: valor del filtro tras la etiqueta («Periodo: Este mes»). */
  value?: ReactNode;
  /** Solo `filter`: quitar el filtro. Muestra el botón ×. */
  onRemove?: () => void;
  /** Punto de tinta (lomo) delante: `var(--tint-3)`. */
  tint?: string;
  /** Un distintivo propio delante (`CategoryMark`). */
  mark?: ReactNode;
}

/** Filtros y opciones cortas que se combinan. Para elegir una sola entre 2 a 5, `ButtonGroup`. */
export const Chip = forwardRef<HTMLButtonElement, ChipProps>(function Chip(
  { variant = 'choice', selected = false, icon: Icon, value, onRemove, tint, mark, className, children, type = 'button', ...rest },
  ref,
) {
  const t = useT();
  const content = (
    <>
      {tint === undefined ? null : <span className="ui-chip__dot" style={{ background: tint }} aria-hidden="true" />}
      {mark}
      {Icon === undefined ? null : <Icon aria-hidden="true" className="ui-chip__icon" />}
      {children === undefined || children === '' ? null : <span className="ui-chip__label">{children}</span>}
      {value === undefined ? null : <span className="ui-chip__value">{value}</span>}
    </>
  );
  if (variant === 'info') {
    return <span className={cx('ui-chip', 'ui-chip--info', className)}>{content}</span>;
  }
  if (variant === 'filter') {
    return (
      <span className={cx('ui-chip', 'ui-chip--filter', className)}>
        <button ref={ref} type={type} className="ui-chip__main" {...rest}>
          {content}
        </button>
        {onRemove === undefined ? null : (
          <button type="button" className="ui-chip__remove" aria-label={t('ui.remove', { name: [children, value].filter((x) => typeof x === 'string' && x !== '').join(' ') })} onClick={onRemove}>
            <X aria-hidden="true" />
          </button>
        )}
      </span>
    );
  }
  return (
    <button ref={ref} type={type} aria-pressed={selected} className={cx('ui-chip', 'ui-chip--choice', className)} {...rest}>
      {content}
    </button>
  );
});

// ── Varias de una tira fija ─────────────────────────────────────────────────────────────

export interface ToggleGridProps<V extends string | number> {
  /** Nombre accesible del grupo. */
  label: string;
  /** `name`: lo que se lee, si la casilla dice menos («Número 3», «miércoles»). */
  options: readonly { value: V; label: ReactNode; name?: string }[];
  value: readonly V[];
  onChange: (value: V[]) => void;
  /** Cuántas por fila como mucho; sin él, las que quepan. */
  columns?: number;
}

/**
 * Días de la semana, números de un san: casillas iguales que se encienden y apagan. Con Tab se entra una vez y las
 * flechas se mueven por dentro, así cien casillas no son cien paradas. Para elegir una sola, `ButtonGroup` o `Select`.
 */
export function ToggleGrid<V extends string | number>({ label, options, value, onChange, columns }: ToggleGridProps<V>) {
  const control = useControlProps(undefined, undefined, undefined);
  const [at, setAt] = useState(0);
  const cells = useRef<Array<HTMLButtonElement | null>>([]);
  const entry = Math.min(at, options.length - 1);
  const onKey = (e: KeyboardEvent, i: number) => {
    // Cuántas hay en la primera fila: lo decide el ancho (con letra grande caben menos).
    const first = cells.current[0]?.offsetTop;
    const row = Math.max(1, cells.current.slice(0, options.length).filter((c) => c?.offsetTop === first).length);
    const to = ({ ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + row, ArrowUp: i - row, Home: 0, End: options.length - 1 } as Partial<Record<string, number>>)[e.key];
    if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (to < 0 || to >= options.length) return;
    setAt(to);
    cells.current[to]?.focus();
  };
  return (
    <div id={control.id} role="group" aria-label={label} aria-describedby={control['aria-describedby']} className="ui-toggles" data-cols={columns === undefined ? undefined : ''} style={columns === undefined ? undefined : ({ '--cols': columns } as CSSProperties)}>
      {options.map((o, i) => {
        const on = value.includes(o.value);
        return (
          <button
            key={o.value}
            ref={(el) => {
              cells.current[i] = el;
            }}
            type="button"
            className="ui-toggle"
            data-control=""
            aria-pressed={on}
            aria-label={o.name}
            tabIndex={i === entry ? 0 : -1}
            onFocus={() => setAt(i)}
            onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
            onKeyDown={(e) => onKey(e, i)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// ── Grupo de botones conectado ──────────────────────────────────────────────────────────

export interface GroupOption<V extends string> {
  value: V;
  label: ReactNode;
  icon?: LucideIcon;
  /** Color de la opción activa (p. ej. `var(--c-out)` para salida). */
  tone?: string;
  disabled?: boolean;
}

export interface ButtonGroupProps<V extends string> {
  /** Nombre accesible del grupo. */
  label: string;
  options: readonly GroupOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /** Ocupa todo el ancho, segmentos iguales. */
  fullWidth?: boolean;
  className?: string;
}

/** Elegir una entre 2 a 5: la elegida se redondea y se rellena. `role="radiogroup"` con flechas. */
export function ButtonGroup<V extends string>({ label, options, value, onChange, fullWidth, className }: ButtonGroupProps<V>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKey = (e: KeyboardEvent, index: number) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (dir === 0) return;
    e.preventDefault();
    for (let step = 1; step <= options.length; step += 1) {
      const next = (index + dir * step + options.length) % options.length;
      const opt = options[next];
      if (opt !== undefined && opt.disabled !== true) {
        onChange(opt.value);
        refs.current[next]?.focus();
        return;
      }
    }
  };
  // Sin ninguna marcada, con Tab se entra igual: por la primera que se pueda.
  const chosen = options.findIndex((o) => o.value === value);
  const entry = chosen >= 0 ? chosen : options.findIndex((o) => o.disabled !== true);
  return (
    <div role="radiogroup" aria-label={label} className={cx('ui-group', fullWidth === true && 'ui-group--full', className)}>
      {options.map((opt, i) => {
        const active = opt.value === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={i === entry ? 0 : -1}
            disabled={opt.disabled}
            className="ui-group__opt"
            style={opt.tone === undefined ? undefined : ({ '--seg-tone': opt.tone } as CSSProperties)}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {Icon === undefined ? null : <Icon aria-hidden="true" />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** @deprecated Usa `ButtonGroup`. */
export const Segmented = ButtonGroup;

// ── Switch ──────────────────────────────────────────────────────────────────────────────

export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  label: ReactNode;
  /** Texto de ayuda bajo la etiqueta. */
  description?: ReactNode;
  onChange?: (checked: boolean) => void;
  /** La etiqueta va a la izquierda y el interruptor a la derecha (filas de ajustes). */
  layout?: 'inline' | 'row';
}

/** Algo que se enciende y se apaga y vale al instante. Si espera a «Guardar», `Checkbox`. Es un `<input type="checkbox" switch>` con `role="switch"` para los navegadores sin él. */
export const Switch = forwardRef<HTMLInputElement, SwitchProps>(function Switch(
  { label, description, onChange, layout = 'row', className, id, ...rest },
  ref,
) {
  const auto = useId();
  const inputId = id ?? auto;
  const descId = `${inputId}-d`;
  return (
    <div className={cx('ui-switch', `ui-switch--${layout}`, className)}>
      <span className="ui-switch__text">
        <label htmlFor={inputId} className="ui-switch__label">
          {label}
        </label>
        {description === undefined ? null : (
          <span id={descId} className="ui-switch__desc">
            {description}
          </span>
        )}
      </span>
      <input
        ref={ref}
        id={inputId}
        type="checkbox"
        role="switch"
        className="ui-switch__input"
        aria-describedby={description === undefined ? undefined : descId}
        onChange={(e) => onChange?.(e.currentTarget.checked)}
        {...htmlAttrs({ switch: true })}
        {...rest}
      />
    </div>
  );
});

// ── Casilla y opción única ──────────────────────────────────────────────────────────────

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  label: ReactNode;
  description?: ReactNode;
  /** Marcada a medias (cabecera de una lista con algunas filas marcadas). */
  indeterminate?: boolean;
  /** Solo la casilla: la etiqueta queda para lectores de pantalla (filas de tabla). */
  hideLabel?: boolean;
  onChange?: (checked: boolean) => void;
}

/** Marcar varias cosas, o aceptar algo que se envía con el formulario. */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, description, indeterminate = false, hideLabel, onChange, className, ...rest },
  ref,
) {
  const set = (el: HTMLInputElement | null) => {
    if (el !== null) el.indeterminate = indeterminate;
    if (typeof ref === 'function') ref(el);
    else if (ref !== null) ref.current = el;
  };
  const input = <input ref={set} type="checkbox" className="ui-check" onChange={(e) => onChange?.(e.currentTarget.checked)} {...rest} />;
  return <ChoiceLabel {...{ label, description, hideLabel, className }}>{input}</ChoiceLabel>;
});

export interface RadioProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  label: ReactNode;
  description?: ReactNode;
  onSelect?: () => void;
}

/** Una entre varias que necesitan explicación o no caben en un `ButtonGroup`. Van juntas en un `fieldset`. */
export const Radio = forwardRef<HTMLInputElement, RadioProps>(function Radio({ label, description, onSelect, className, ...rest }, ref) {
  return (
    <ChoiceLabel {...{ label, description, className }}>
      <input ref={ref} type="radio" className="ui-check" onChange={() => onSelect?.()} {...rest} />
    </ChoiceLabel>
  );
});

function ChoiceLabel({ label, description, hideLabel, className, children }: { label: ReactNode; description?: ReactNode; hideLabel?: boolean | undefined; className?: string | undefined; children: ReactNode }) {
  return (
    <label className={cx('ui-choice', className)}>
      {children}
      <span className={hideLabel === true ? 'visually-hidden' : 'ui-choice__text'}>
        <span>{label}</span>
        {description === undefined ? null : <span className="ui-choice__desc">{description}</span>}
      </span>
    </label>
  );
}
