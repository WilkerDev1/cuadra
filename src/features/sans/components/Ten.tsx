// Los números de un san en su cuadro, como en la libreta de quien lo lleva: en blanco se toca el tuyo; ya empezado, cada
// uno dice cuándo cobra.
import { useId, type CSSProperties } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { SanView } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { cx, tap } from '../../../ui';
import { newSanPath, numberColumns, roundOf, USUAL_NUMBERS } from '../logic';
import { Track } from './parts';

/** Con más, el cuadro no se lee: van las rondas en fila. */
const DRAWN = 24;

export function PickNumber() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const id = useId();
  return (
    <div className="san-ten">
      <h3 id={id} className="t-title">{t('sans.start.number')}</h3>
      <ol aria-labelledby={id} style={{ '--cols': 5 } as CSSProperties}>
        {Array.from({ length: USUAL_NUMBERS }, (_, i) => i + 1).map((number) => {
          const to = newSanPath(ws, { number });
          return <li key={number}><a className="ui-state" href={hrefOf(to)} aria-label={t('sans.turn.number', { n: number })} onClick={tap(() => go(to))}>{number}</a></li>;
        })}
      </ol>
    </div>
  );
}

/** Dibujo: lo que dice va también en palabras en la pieza y, entero, en su ficha. */
export function Numbers({ san }: { san: SanView }) {
  const today = useToday();
  const { numbers } = san.terms;
  if (numbers > DRAWN) return <Track san={san} today={today} />;
  const now = roundOf(san);
  return (
    <div className="san-ten san-ten--read" aria-hidden="true">
      <ol style={{ '--cols': numberColumns(numbers) } as CSSProperties}>
        {san.turns.map((r) => (
          <li key={r.number}>
            <span className={cx(r.date < today && 'is-past', r.mine && 'is-mine', r.number === now && 'is-now')}>
              {r.number}
              <small>{formatShortDate(r.date, today)}</small>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
