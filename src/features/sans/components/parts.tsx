import type { CSSProperties } from 'react';
import type { IsoDate, SanView } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { cx } from '../../../ui';
import { lineOf, roundOf } from '../logic';

/** «10 abr», sin año si es este. */
export const shortDate = (iso: IsoDate, today: IsoDate): string => (iso.slice(0, 4) === today.slice(0, 4) ? formatDate(iso).replace(/ \d{4}$/, '') : formatDate(iso));

/** «Ronda 4 de 10 · cobras el 12 abr». `short`, sin la ronda: en la lista ya la dice el número. */
export function useSanLine(): (san: SanView, today: IsoDate, short?: boolean) => string {
  const t = useT();
  return (san, today, short = false) => {
    const l = lineOf(san);
    const round = t('sans.roundOf', { n: roundOf(san), total: san.terms.numbers });
    if (l === null) return round;
    if (l.kind === 'done') return t('sans.meta.done');
    const text = l.kind === 'late' ? t('sans.meta.late', { n: l.rounds }) : l.kind === 'missing' ? t('sans.meta.missing', { n: l.count }) : t(`sans.meta.${l.kind}`, { date: shortDate(l.date, today) });
    return short ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : `${round} · ${text}`;
  };
}

/** Las rondas en fila: las pasadas llenas, la mía más alta. La lista de abajo dice lo mismo con palabras. */
export function Track({ san, today }: { san: SanView; today: IsoDate }) {
  return (
    <span className="san-track" aria-hidden="true" style={{ '--n': san.terms.numbers } as CSSProperties}>
      {san.turns.map((r) => (
        <span key={r.number} className={cx(r.date < today && 'is-past', r.mine && 'is-mine')} />
      ))}
    </span>
  );
}

export function NumberMark({ n, mine, past }: { n: number; mine: boolean; past: boolean }) {
  return (
    <span className={cx('san-number', 'num', mine && 'is-mine', past && 'is-past')} aria-hidden="true">
      {n}
    </span>
  );
}
