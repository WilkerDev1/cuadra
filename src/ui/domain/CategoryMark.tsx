import type { CSSProperties } from 'react';
import { cx } from '../lib';
import { categoryLook, type CategoryLike } from './categoryLook';

export interface CategoryMarkProps {
  /** La opción tal cual: nombre, clave de plantilla y color. De ahí sale todo. */
  category: CategoryLike;
  /** `sm` junto a un texto o en un chip, `row` a la cabeza de una fila, `lg` en una pieza que se toca. */
  size?: 'sm' | 'row' | 'lg';
  /** Relleno del todo: la elegida. */
  solid?: boolean;
}

/** El icono de una categoría sobre su color, el mismo en toda la app (`categoryLook`). Decora: su nombre va escrito al lado. */
export function CategoryMark({ category, size = 'row', solid = false }: CategoryMarkProps) {
  const { icon: Icon, initial, tint, soft } = categoryLook(category);
  return (
    <span aria-hidden="true" className={cx('ui-cat', size !== 'row' && `ui-cat--${size}`, solid && 'is-solid')} style={{ '--tint': tint, '--tint-soft': soft } as CSSProperties}>
      {Icon === null ? <span className="ui-cat__letter">{initial}</span> : <Icon />}
    </span>
  );
}
