// El mes en una hoja, del 1 al último: en blanco se toca el día en que se paga; con fijos, los suyos van marcados.
import { useId } from 'react';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { cx, tap } from '../../../ui';
import { dayOfMonth, LAST_DAY } from '../logic/rule';

const DAYS = Array.from({ length: LAST_DAY }, (_, i) => i + 1);

/** `pick`: a dónde lleva cada día. Sin él es un dibujo, y lo que dice va escrito al lado. */
export function DaySheet({ pick, marked = [] }: { pick?: (day: number) => string; marked?: readonly number[] }) {
  const t = useT();
  const go = useGo();
  const id = useId();
  const now = dayOfMonth(useToday());
  const word = (day: number) => (day === LAST_DAY ? t('upcoming.start.lastDay') : String(day));
  if (pick === undefined) {
    return (
      <div className="up-days up-days--read" aria-hidden="true">
        <ol className="up-days__grid">{DAYS.map((day) => <li key={day}><span className={cx(marked.includes(day) && 'is-on', day === now && 'is-today')}>{word(day)}</span></li>)}</ol>
      </div>
    );
  }
  return (
    <div className="up-days">
      <h3 id={id} className="up-days__ask">{t('upcoming.start.day')}</h3>
      <ol className="up-days__grid" aria-labelledby={id}>
        {DAYS.map((day) => (
          <li key={day}>
            <a className={cx('ui-state', day === now && 'is-today')} href={hrefOf(pick(day))} onClick={tap(() => go(pick(day)))} {...(day === LAST_DAY ? {} : { 'aria-label': t('upcoming.start.dayN', { n: day }) })}>
              {word(day)}
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}
