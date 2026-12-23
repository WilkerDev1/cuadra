import type { CSSProperties } from 'react';
import { spaceInitial, spaceTint } from './spaceTint';

export interface SpaceMarkProps {
  id: string;
  name: string;
  /** Color elegido por la persona (`tint-3`, `#3a7d44`) o `null`. */
  color?: string | null;
  /** Lado (CSS). Por defecto 2.5rem. */
  size?: string;
}

/** Distintivo de un espacio: su inicial sobre su color. Decorativo: el nombre va siempre al lado. */
export function SpaceMark({ id, name, color, size }: SpaceMarkProps) {
  return (
    <span className="ui-space" style={{ '--space': spaceTint(color, id), ...(size === undefined ? {} : { '--size': size }) } as CSSProperties} aria-hidden="true">
      {spaceInitial(name)}
    </span>
  );
}
