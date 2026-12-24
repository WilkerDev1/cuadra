import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx } from '../lib';
import { tap } from './Empty';

export interface LinkTileProps {
  icon?: LucideIcon;
  /** En lugar del icono: la marca de un espacio o de una persona. */
  mark?: ReactNode;
  label: string;
  /** Lo que espera ahí: un número a la derecha. */
  trailing?: ReactNode;
  /** Donde ya se está. */
  current?: boolean;
  /** Sin `href` es un botón: hace algo y no lleva a ninguna parte. */
  href?: string;
  onOpen: () => void;
}

/** Sitios a los que ir, de dos en dos: caben todos a la vista donde una lista obligaría a bajar. El nombre va entero. */
export function LinkTiles({ label, labelledBy, className, children }: { label?: string; labelledBy?: string; className?: string; children: ReactNode }) {
  return (
    <ul className={cx('ui-links', className)} aria-label={label} aria-labelledby={labelledBy}>
      {children}
    </ul>
  );
}

export function LinkTile({ icon: Icon, mark, label, trailing, current = false, href, onOpen }: LinkTileProps) {
  const inside = (
    <>
      {mark ?? (Icon === undefined ? null : <Icon aria-hidden="true" />)}
      <span className="ui-links__name">{label}</span>
      {trailing}
    </>
  );
  return (
    <li>
      {href === undefined ? (
        <button type="button" className="ui-links__tile ui-state" onClick={onOpen}>
          {inside}
        </button>
      ) : (
        <a className="ui-links__tile ui-state" href={href} aria-current={current ? 'true' : undefined} onClick={tap(onOpen)}>
          {inside}
        </a>
      )}
    </li>
  );
}
