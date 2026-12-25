import type { CSSProperties, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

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
  /** Redondo y en su tono claro: entre caras de personas (`PersonMark`), para no pesar más que ellas. */
  soft?: boolean;
}

/** Distintivo de color con su icono: de qué es esto, de un vistazo. Decorativo: el nombre va siempre al lado. */
export function TintMark({ tint, icon: Icon, children, size, soft = false }: TintMarkProps) {
  return (
    <span className="ui-tint" data-soft={soft || undefined} aria-hidden="true" style={{ ...tintVars(tint), ...(size === undefined ? {} : { '--size': size }) } as CSSProperties}>
      {Icon === undefined ? children : <Icon />}
    </span>
  );
}
