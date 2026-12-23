import type { NotReturned } from '../../../core';
import { hasKey, useT } from '../../../i18n';

/** Lo que no viaja en la devolución, cada cosa en su frase. */
export function useLeftText(): (left: readonly NotReturned[]) => string[] {
  const t = useT();
  return (left) => left.map((l) => t(hasKey(`review.left.${l.what}`) ? `review.left.${l.what}` : 'review.left.other', { n: l.count }));
}
