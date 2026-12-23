import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx } from '../lib';

/** Una de las ocho tintas del sistema (`--tint-1`…`--tint-8`), las mismas de los espacios. */
export type Tint = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export const tintVars = (tint: Tint): CSSProperties => ({ '--tint': `var(--tint-${tint})`, '--tint-soft': `var(--tint-${tint}-container)` }) as CSSProperties;

export interface TintMarkProps {
  tint: Tint;
  icon?: LucideIcon;
  /** En lugar del icono, una letra. */
  children?: ReactNode;
  /** Lado (CSS). Por defecto 2.5rem. */
  size?: string;
}

/** Distintivo de color con su icono: de qué es esto, de un vistazo. Decorativo: el nombre va siempre al lado. */
export function TintMark({ tint, icon: Icon, children, size }: TintMarkProps) {
  return (
    <span className="ui-tint" aria-hidden="true" style={{ ...tintVars(tint), ...(size === undefined ? {} : { '--size': size }) } as CSSProperties}>
      {Icon === undefined ? children : <Icon />}
    </span>
  );
}

export interface StartTile extends Omit<TintMarkProps, 'size'> {
  id: string;
  label: string;
  href: string;
  onOpen: () => void;
}
export interface StartTilesProps {
  /** Id del título que pregunta. */
  labelledBy: string;
  items: readonly StartTile[];
  /** Ocupan el alto que queda de la pantalla. Sin esto, su alto justo: debajo de lo que ya hay. */
  fill?: boolean;
}

/**
 * La primera vez de una pantalla: por dónde empezar, en piezas de color que se tocan y abren el formulario empezado. Dos
 * columnas en el teléfono, tres o cuatro en ancho. Para contestar una pregunta, `ChoiceTiles`.
 */
export function StartTiles({ labelledBy, items, fill = false }: StartTilesProps) {
  const open = (e: MouseEvent, go: () => void) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    go();
  };
  return (
    <ul className={cx('ui-starts', fill && 'ui-starts--fill')} aria-labelledby={labelledBy}>
      {items.map(({ id, label, href, onOpen, tint, icon, children }) => (
        <li key={id}>
          <a className="ui-start ui-state" href={href} style={tintVars(tint)} onClick={(e) => open(e, onOpen)}>
            <TintMark tint={tint} {...(icon === undefined ? {} : { icon })}>{children}</TintMark>
            <span className="ui-start__label">{label}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
