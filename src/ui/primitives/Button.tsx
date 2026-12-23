import { forwardRef, useId, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useT } from '../../i18n';
import { cx, htmlAttrs, supports } from '../lib';
import { LoadingIndicator } from './Progress';

/**
 * `primary` lima: la acción por la que existe la pantalla, una como mucho. `filled` bosque: la principal cuando el lima
 * ya lo tiene «Anotar». `secondary` tonal: el resto. `ghost` texto: cancelar y enlaces de acción. `danger`: anular, quitar.
 */
export type ButtonVariant = 'primary' | 'filled' | 'secondary' | 'ghost' | 'danger' | 'on-forest';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** `key`: alto de tecla (64 px), al pie del teclado de montos. */
  shape?: 'default' | 'pill' | 'key';
  /** Icono a la izquierda del texto. */
  icon?: LucideIcon;
  /** Mantiene el texto y añade el indicador de carga; bloquea el botón. */
  loading?: boolean;
  /** Motivo visible de por qué está deshabilitado: nunca se deshabilita sin decirlo. */
  disabledReason?: string;
  fullWidth?: boolean;
}

/** Botón. Pastilla que se vuelve cuadrada al pulsar. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', shape = 'default', icon: Icon, loading = false, disabledReason, fullWidth, className, children, disabled, type = 'button', 'aria-describedby': describedBy, ...rest },
  ref,
) {
  const t = useT();
  const reasonId = useId();
  const isDisabled = disabled === true || loading;
  const showReason = disabled === true && disabledReason !== undefined;
  const button = (
    <button
      ref={ref}
      type={type}
      className={cx('ui-btn', `ui-btn--${variant}`, size !== 'md' && `ui-btn--${size}`, shape === 'key' && 'ui-btn--key', fullWidth === true && 'ui-btn--full', className)}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      {...rest}
      aria-describedby={showReason ? reasonId : describedBy}
    >
      {loading ? <LoadingIndicator inherit size="1.25rem" label={t('ui.loading')} /> : Icon === undefined ? null : <Icon aria-hidden="true" className="ui-btn__icon" />}
      <span className="ui-btn__label">{children}</span>
    </button>
  );
  if (!showReason) return button;
  return (
    <span className={cx('ui-btn-wrap', fullWidth === true && 'ui-btn-wrap--full')}>
      {button}
      <span id={reasonId} className="ui-btn__reason">
        {disabledReason}
      </span>
    </span>
  );
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Nombre accesible obligatorio; también es el texto del tooltip. */
  label: string;
  icon: LucideIcon;
  variant?: 'ghost' | 'secondary' | 'filled' | 'on-forest';
  size?: ButtonSize;
  /** Conmutador: activo queda relleno y cuadrado. */
  selected?: boolean;
  /** Mostrar tooltip con el nombre (por defecto sí). */
  tooltip?: boolean;
  children?: ReactNode;
}

/** Botón de solo icono con tooltip `interestfor` o `title`. Para acciones que todo el mundo reconoce. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon: Icon, variant = 'ghost', size = 'md', selected, tooltip = true, className, type = 'button', ...rest },
  ref,
) {
  const tipId = useId();
  const hint = tooltip && supports.interestFor();
  return (
    <>
      <button
        ref={ref}
        type={type}
        aria-label={label}
        aria-pressed={selected}
        title={tooltip && !hint ? label : undefined}
        className={cx('ui-iconbtn', `ui-iconbtn--${variant}`, size !== 'md' && `ui-iconbtn--${size}`, className)}
        {...htmlAttrs({ interestfor: hint ? tipId : undefined })}
        {...rest}
      >
        <Icon aria-hidden="true" />
      </button>
      {hint ? (
        <span id={tipId} className="ui-tooltip" {...htmlAttrs({ popover: 'hint' })}>
          {label}
        </span>
      ) : null}
    </>
  );
});
