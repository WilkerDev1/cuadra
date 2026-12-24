import type { CSSProperties } from 'react';
import { cx } from '../lib';
import { personInitials } from './personInitials';
import type { Tint } from '../primitives/StartTiles';
import { hashString } from './spaceTint';

/** El color de una persona: el mismo en su inicial y en su pieza. */
export const personTint = (id: string): Tint => ((hashString(id) % 8) + 1) as Tint;

/** La inicial de una persona o un negocio, siempre del mismo color. Decora: su nombre va escrito al lado. */
export function PersonMark({ id, name, size = 'row' }: { id: string; name: string; size?: 'row' | 'lg' }) {
  const n = personTint(id);
  return (
    <span aria-hidden="true" className={cx('ui-person', size === 'lg' && 'ui-person--lg')} style={{ '--mark': `var(--tint-${n})`, '--mark-bg': `var(--tint-${n}-container)` } as CSSProperties}>
      {personInitials(name)}
    </span>
  );
}
