import type { ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import { cx } from '../lib';
import { Button, type ButtonSize } from './Button';
import { Menu, type MenuItem } from './Overlay';

export interface SplitButtonProps {
  /** Texto de la acción más frecuente. */
  children: ReactNode;
  onClick: () => void;
  icon?: LucideIcon;
  variant?: 'primary' | 'filled' | 'secondary';
  size?: ButtonSize;
  /** Nombre accesible si el texto solo no basta: «Exportar a Excel». Debe contener el texto. */
  label?: string;
  disabled?: boolean;
  loading?: boolean;
  /** Nombre accesible de la flecha: «Otras formas de exportar». */
  menuLabel: string;
  /** Variantes de la misma acción. */
  items: readonly MenuItem[];
  className?: string;
}

/** Una acción y sus variantes. Si las opciones no son variantes de lo mismo, usa `Menu`. */
export function SplitButton({ children, onClick, icon, variant = 'secondary', size = 'md', label, disabled = false, loading = false, menuLabel, items, className }: SplitButtonProps) {
  return (
    <span className={cx('ui-split', className)}>
      <Button variant={variant} size={size} onClick={onClick} disabled={disabled} loading={loading} {...(icon === undefined ? {} : { icon })} {...(label === undefined ? {} : { 'aria-label': label })}>
        {children}
      </Button>
      <Menu
        label={menuLabel}
        items={items}
        trigger={(props) => (
          <button type="button" className={cx('ui-btn', `ui-btn--${variant}`, size !== 'md' && `ui-btn--${size}`, 'ui-btn--square ui-split__more')} disabled={disabled || loading} {...props}>
            <ChevronDown aria-hidden="true" className="ui-btn__icon" />
          </button>
        )}
      />
    </span>
  );
}
