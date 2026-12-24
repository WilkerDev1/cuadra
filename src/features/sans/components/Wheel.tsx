// La rueda de un san: cada número en su sitio, a quién le toca ahora en el centro y, si lo llevas tú, quién ha dado ya.
import type { CSSProperties } from 'react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { sanPot, type SanView } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, cx } from '../../../ui';
import { roundOf } from '../logic';
import { useTurnName } from './parts';

/** Con más, los números no se leen en círculo: van las rondas en fila. */
const ROUND = 24;

/** Dibujo: lo que dice va también en palabras, en la pieza y en la ficha. */
export function Wheel({ san }: { san: SanView }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const nameOf = useTurnName();
  const { numbers } = san.terms;
  const now = roundOf(san);
  const turn = san.turns[now - 1]!;
  const over = san.closedAt !== null || san.state?.done === true || turn.date < today;
  const missing = new Set(san.board?.rounds[now - 1]?.missing);
  const flat = numbers > ROUND;
  return (
    <div className={cx('san-wheel', flat && 'san-wheel--flat')} aria-hidden="true">
      <ol style={{ '--n': numbers } as CSSProperties}>
        {san.turns.map((r, i) => (
          <li
            key={r.number}
            style={{ '--i': i } as CSSProperties}
            className={cx(r.date < today && 'is-past', r.mine && 'is-mine', !over && r.number === now && 'is-now')}
            {...(san.board === null ? {} : { 'data-open': true, title: nameOf(r), onClick: () => go(`/e/${ws}/personas/sanes/${san.id}/ronda/${r.number}`) })}
          >
            {flat ? null : <><b>{r.number}</b><small>{r.name || formatShortDate(r.date, today)}</small></>}
            {flat || over || san.board === null ? null : <i data-gave={!missing.has(r.number) || undefined} data-late={(turn.date < today && missing.has(r.number)) || undefined} />}
          </li>
        ))}
      </ol>
      <div className="san-now">
        {over ? (
          <strong>{t('sans.meta.done')}</strong>
        ) : (
          <>
            <span>{t(turn.mine ? 'sans.now.you' : 'sans.now')}</span>
            {turn.mine ? null : <strong>{nameOf(turn)}</strong>}
            <AmountText minor={sanPot(san.terms)} currency={currency} neutral size="m" />
            <span>{turn.date === today ? t('sans.turn.today') : formatShortDate(turn.date, today)}</span>
          </>
        )}
      </div>
    </div>
  );
}
