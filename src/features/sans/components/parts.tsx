import type { CSSProperties } from 'react';
import type { IsoDate, SanView } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { cx } from '../../../ui';
import { lineOf, roundOf } from '../logic';

/** «Ronda 4 de 10 · cobras el 12 abr». `short`, sin la ronda: en la lista ya la dice el número. */
export function useSanLine(): (san: SanView, today: IsoDate, short?: boolean) => string {
  const t = useT();
  return (san, today, short = false) => {
    const l = lineOf(san);
    const round = t('sans.roundOf', { n: roundOf(san), total: san.terms.numbers });
    if (l === null) return round;
    if (l.kind === 'done') return t('sans.meta.done');
    const text = l.kind === 'late' ? t('sans.meta.late', { n: l.rounds }) : l.kind === 'missing' ? t('sans.meta.missing', { n: l.count }) : t(`sans.meta.${l.kind}`, { date: formatShortDate(l.date, today) });
    return short ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : `${round} · ${text}`;
  };
}

/** De quién es un número: tú, su nombre o «Número 4». */
export function useTurnName(): (turn: SanView['turns'][number]) => string {
  const t = useT();
  return (r) => (r.mine ? t('sans.turn.you') : r.name || t('sans.turn.number', { n: r.number }));
}

export function NumberMark({ n, mine, past }: { n: number; mine: boolean; past: boolean }) {
  return (
    <span className={cx('san-number', 'num', mine && 'is-mine', past && 'is-past')} aria-hidden="true">
      {n}
    </span>
  );
}

/** Un san en su fila: la vuelta que lleva dada y en qué ronda va. */
export function RoundMark({ san }: { san: SanView }) {
  const n = roundOf(san);
  return <span className="san-ring num" aria-hidden="true" style={{ '--done': (n - 1) / san.terms.numbers } as CSSProperties}>{n}</span>;
}
