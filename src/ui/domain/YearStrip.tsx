// El año mes a mes, como frascos en una repisa: cuánto quedaba al acabar cada uno y cuál está sellado. Un mes sellado va
// lleno y con su sello; el que toca cerrar lleva el hueco donde va a caer; los que se cerrarán con él, rayados.
import type { CSSProperties, ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useT } from '../../i18n';
import { cx } from '../lib';
import { IconButton } from '../primitives/Button';
import { tap } from '../primitives/Empty';
import { Stamp } from './Marks';

export type YearState = 'closed' | 'due' | 'open' | 'running' | 'blank';

export interface YearMonth {
  id: string;
  /** «Mar». */
  short: string;
  /** Todo lo que se ve, dicho: «Marzo, cerrado, quedaban RD$…». */
  label: string;
  state: YearState;
  /** De 0 a 1: cuánto quedaba, sobre el mes que más. */
  level: number;
  /** Quedaba debiendo: el frasco va en tono de aviso. */
  below?: boolean;
  /** `seal`: cerrado y las dos cuentas dieron lo mismo. `play`: acaba de pasar delante de la persona. */
  seal?: 'seal' | 'play';
  href?: string;
  onOpen?: () => void;
  /** El que se está viendo en el panel. */
  current?: boolean;
}

export interface YearStripProps {
  year: number;
  /** Los doce. */
  months: readonly YearMonth[];
  /** Sin él, no hay a dónde ir. */
  onYear?: (year: number) => void;
  first?: number;
  last?: number;
  /** Junto al año: hasta dónde está cerrado. */
  note?: ReactNode;
  className?: string;
}

function Jar({ month }: { month: YearMonth }) {
  return (
    <>
      <span className="ui-year__jar" aria-hidden="true">
        <span className="ui-year__fill" style={{ '--level': month.level } as CSSProperties} />
        {month.seal !== undefined ? <Stamp className="ui-year__seal" size="1.375rem" play={month.seal === 'play'} /> : month.state === 'due' ? <span className="ui-year__slot" /> : null}
      </span>
      <span className="ui-year__name" aria-hidden="true">{month.short}</span>
    </>
  );
}

export function YearStrip({ year, months, onYear, first = year, last = year, note, className }: YearStripProps) {
  const t = useT();
  const turns = onYear !== undefined && last > first;
  return (
    <section className={cx('ui-year', className)} aria-label={String(year)}>
      <header className="ui-year__head">
        <div className="ui-year__what">
          <h2 className="ui-year__title">{year}</h2>
          {note === undefined ? null : <p className="ui-year__note">{note}</p>}
        </div>
        {turns ? (
          <span className="ui-year__turn">
            <IconButton icon={ChevronLeft} label={t('ui.year.before')} disabled={year <= first} onClick={() => onYear(year - 1)} />
            <IconButton icon={ChevronRight} label={t('ui.year.after')} disabled={year >= last} onClick={() => onYear(year + 1)} />
          </span>
        ) : null}
      </header>
      <ol className="ui-year__months">
        {months.map((m) => (
          <li key={m.id} data-state={m.state} data-below={m.below === true || undefined}>
            {m.href === undefined ? (
              <span className="ui-year__month">
                <Jar month={m} />
                <span className="visually-hidden">{m.label}</span>
              </span>
            ) : (
              <a className="ui-year__month ui-state" href={m.href} aria-label={m.label} aria-current={m.current === true ? 'true' : undefined} onClick={m.onOpen === undefined ? undefined : tap(m.onOpen)}>
                <Jar month={m} />
              </a>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
