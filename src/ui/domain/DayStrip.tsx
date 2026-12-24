// Los días en fila: cada uno con lo que se mueve, de qué es y cuánto pesa al lado de los demás. Tocar un día lo elige; tocarlo
// otra vez lo suelta.
import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDownLeft, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import type { IsoDate } from '../../core/types';
import { formatMonthName, formatWeekdayShort } from '../../i18n/format';
import { cx, prefersReducedMotion } from '../lib';
import type { SumTone } from './SumBand';

export interface StripDay {
  date: IsoDate;
  /** Todo lo que se ve en el día, dicho: «miércoles 30 dic, sale RD$24,500.00, 2 cosas». */
  label: string;
  /** Cuánto pesa lo que sale, de 0 a 1, sobre el día que más. */
  weight?: number;
  /** Cuánto urge: el mismo color que en `SumBand`. */
  tone?: SumTone;
  /** De qué es, lo que más pesa delante. Se ven dos; el resto, con su cuenta. Sin ninguna, el día no se toca. */
  marks?: readonly ReactNode[];
  /** Todo lo de ese día ya está hecho. */
  done?: boolean;
  /** El día en que se cobra. */
  payday?: boolean;
}

export interface DayStripProps {
  label: string;
  /** De corrido y sin huecos. */
  days: readonly StripDay[];
  today: IsoDate;
  /** El que queda a la izquierda al abrir. Por defecto, hoy. */
  first?: IsoDate;
  selected: IsoDate | null;
  onSelect: (date: IsoDate | null) => void;
}

const SEEN = 2;

export function DayStrip({ label, days, today, first = today, selected, onSelect }: DayStripProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const months = [...Map.groupBy(days, (d) => d.date.slice(0, 7))];
  const live = days.filter((d) => (d.marks?.length ?? 0) > 0);
  // Una sola parada del tabulador: el elegido o lo primero que toca de hoy en adelante.
  const stop = selected ?? (live.find((d) => d.date >= today) ?? live.at(-1))?.date;

  useLayoutEffect(() => {
    const el = scroller.current;
    const day = el?.querySelector<HTMLElement>(`[data-day="${first}"]`);
    if (el == null || day == null) return;
    // El último de un mes abre con el de antes: en un solo día no cabe el nombre del mes, y el siguiente lo empujaría.
    const before = day.nextElementSibling === null ? day.previousElementSibling : null;
    const at = before?.matches('[data-day]') === true ? before : day;
    const edge = () => {
      el.toggleAttribute('data-before', el.scrollLeft > 2);
      el.toggleAttribute('data-after', el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    };
    const pad = parseFloat(getComputedStyle(el).scrollPaddingInlineStart) || 0;
    el.scrollLeft = at.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft - pad;
    edge();
    el.addEventListener('scroll', edge, { passive: true });
    const size = new ResizeObserver(edge);
    size.observe(el);
    return () => {
      el.removeEventListener('scroll', edge);
      size.disconnect();
    };
  }, [first]);

  // Elegido desde fuera de la tira: se trae a la vista.
  useLayoutEffect(() => {
    const el = scroller.current;
    const at = selected === null ? null : (el?.querySelector<HTMLElement>(`[data-day="${selected}"]`) ?? null);
    if (el === null || at === null) return;
    const [day, seen] = [at.getBoundingClientRect(), el.getBoundingClientRect()];
    if (day.left < seen.left || day.right > seen.right) el.scrollLeft += day.left + day.width / 2 - (seen.left + seen.width / 2);
  }, [selected]);

  const turn = (way: 1 | -1) => scroller.current?.scrollBy({ left: way * scroller.current.clientWidth * 0.8, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
    const next = to === undefined || i < 0 ? undefined : all[to];
    if (next === undefined) return;
    e.preventDefault();
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  return (
    <div className="ui-days">
      <div className="ui-days__turn" aria-hidden="true">
        <button type="button" tabIndex={-1} className="ui-state" onClick={() => turn(-1)}><ChevronLeft /></button>
        <button type="button" tabIndex={-1} className="ui-state" onClick={() => turn(1)}><ChevronRight /></button>
      </div>
      <div ref={scroller} className="ui-days__scroll" role="listbox" aria-orientation="horizontal" aria-label={label} onKeyDown={onKey}>
        {months.map(([month, list]) => (
          <div key={month} className="ui-days__month" role="group" aria-label={formatMonthName(Number(month.slice(5)))}>
            <span className="ui-days__name" aria-hidden="true">{formatMonthName(Number(month.slice(5)))}</span>
            {list.map((d) => <Day key={d.date} day={d} today={today} selected={selected === d.date} stop={stop === d.date} onSelect={onSelect} />)}
          </div>
        ))}
      </div>
    </div>
  );
}

function Day({ day, today, selected, stop, onSelect }: { day: StripDay; today: IsoDate; selected: boolean; stop: boolean; onSelect: DayStripProps['onSelect'] }) {
  const { date, label, weight = 0, tone = 'next', marks = [], done = false, payday = false } = day;
  const shared = {
    'data-day': date,
    'data-today': date === today || undefined,
    'data-past': date < today || undefined,
  };
  const head = (
    <>
      <span className="ui-day__name">{formatWeekdayShort(date)}</span>
      <span className="ui-day__num">{Number(date.slice(8))}</span>
    </>
  );
  if (marks.length === 0) return <span className="ui-day" aria-hidden="true" {...shared}>{head}</span>;
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      aria-label={label}
      tabIndex={stop ? 0 : -1}
      className={cx('ui-day', 'ui-day--on')}
      data-tone={tone}
      data-weighs={weight > 0 || undefined}
      data-done={done || undefined}
      data-payday={payday || undefined}
      style={{ '--weight': weight } as CSSProperties}
      onClick={() => onSelect(selected ? null : date)}
      {...shared}
    >
      {head}
      <span className="ui-day__what" aria-hidden="true">
        {done ? <Check className="ui-day__sign" /> : payday ? <ArrowDownLeft className="ui-day__sign" /> : null}
        {marks.length > SEEN ? <span className="ui-day__more">+{marks.length - SEEN + 1}</span> : null}
        {marks.slice(0, marks.length > SEEN ? SEEN - 1 : SEEN).map((m, i) => <span key={i} className="ui-day__mark">{m}</span>)}
      </span>
    </button>
  );
}
