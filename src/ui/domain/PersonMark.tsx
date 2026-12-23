import type { CSSProperties } from 'react';
import { cx } from '../lib';
import { personInitials } from './personInitials';
import { hashString } from './spaceTint';

/** La inicial de una persona o un negocio, siempre del mismo color. Decora: su nombre va escrito al lado. */
export function PersonMark({ id, name, size = 'row' }: { id: string; name: string; size?: 'row' | 'lg' }) {
  const n = (hashString(id) % 8) + 1;
  return (
    <span aria-hidden="true" className={cx('ui-person', size === 'lg' && 'ui-person--lg')} style={{ '--mark': `var(--tint-${n})`, '--mark-bg': `var(--tint-${n}-container)` } as CSSProperties}>
      {personInitials(name)}
    </span>
  );
}
