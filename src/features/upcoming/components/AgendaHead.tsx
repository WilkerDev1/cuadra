// La cabecera de la Agenda: cuánto sale y qué días. Tocar un día cambia la cifra por la suya y deja abajo solo lo de ese día.
import { useMemo } from 'react';
import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import type { IsoDate, PaydayView } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, DayStrip, type StripDay } from '../../../ui';
import type { AgendaDay } from '../logic/days';
import { useItemMark } from './ItemMark';
import { useWords } from './words';

/** Cuántos días antes de hoy se abre la tira si quedó algo atrasado ahí. */
export const NEAR_DAYS = 3;

export function AgendaHead({ days, outMinor, payday, today, first, split, span, day, onDay, crowded }: { days: readonly AgendaDay[]; /** Lo que sale antes de cobrar o, sin ingreso fijo, en `span` días. */ outMinor: number; payday: PaydayView; today: IsoDate; first: IsoDate; split: IsoDate; span: number; day: AgendaDay | null; onDay: (d: IsoDate | null) => void; /** El día en que se junta todo, si no lo dice ya el panel. */ crowded: IsoDate | null }) {
  const t = useT();
  const words = useWords();
  const mark = useItemMark();
  const strip = useMemo(() => {
    const most = Math.max(1, ...days.map((d) => d.outMinor));
    return days.map((d): StripDay => {
      const open = [...d.items].sort((a, b) => Math.abs(b.netMinor) - Math.abs(a.netMinor) || b.amountMinor - a.amountMinor);
      const done = d.items.length === 0 && d.done.length > 0;
      const said = [
        words.long(d.date),
        ...(d.date < today && open.length > 0 ? [t('upcoming.day.late')] : done ? [t('upcoming.day.done')] : []),
        ...(d.outMinor > 0 ? [t('upcoming.day.out', { amount: words.money(d.outMinor) })] : []),
        ...(d.inMinor > 0 ? [t('upcoming.day.in', { amount: words.money(d.inMinor) })] : []),
        ...(done ? d.done : open).map((i) => i.description),
      ];
      return {
        date: d.date,
        label: said.join(', '),
        weight: d.outMinor / most,
        tone: d.date < today && !done ? 'late' : d.date < split ? 'now' : 'next',
        marks: (done ? d.done : open).map((i) => mark(i)),
        done,
        payday: payday.next?.date === d.date,
      };
    });
  }, [days, mark, payday.next, split, today, t, words]);
  return (
    <section className="up-head" aria-label={t('upcoming.agenda')}>
      <Figure outMinor={outMinor} payday={payday} span={span} day={day} crowded={crowded} onDay={onDay} />
      <DayStrip label={t('upcoming.days')} days={strip} today={today} first={first} selected={day?.date ?? null} onSelect={onDay} />
    </section>
  );
}

function Figure({ outMinor, payday, span, day, crowded, onDay }: { outMinor: number; payday: PaydayView; span: number; day: AgendaDay | null; crowded: IsoDate | null; onDay: (d: IsoDate) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const { next, leftMinor } = payday;
  // Un día ya resuelto: lo que se pagó o, si solo entró dinero, lo que entró.
  const done = day === null || day.items.length > 0 ? null : (day.done.every((d) => d.kind === 'income') ? 'got' : 'paid');
  const [label, minor] =
    day === null ? [next === null ? t('upcoming.out.days', { n: span }) : t('upcoming.out.until', { date: words.short(next.date) }), outMinor]
    : done !== null ? [t(`upcoming.${done}.on`, { date: words.long(day.date) }), day.done.reduce((n, d) => n + (done === 'got' || d.kind !== 'income' ? d.amountMinor : 0), 0)]
    : day.outMinor > 0 || day.inMinor === 0 ? [t('upcoming.out.on', { date: words.long(day.date) }), day.outMinor]
    : [t('upcoming.in.on', { date: words.long(day.date) }), day.inMinor];
  return (
    <div className="up-head__figure">
      <p className="up-head__label">{label}</p>
      <AmountText minor={minor} currency={currency} size="l" neutral animate />
      {day !== null ? (
        <p className="up-head__meta">{[...(day.outMinor > 0 && day.inMinor > 0 ? [t('upcoming.also.in', { amount: words.money(day.inMinor) })] : []), ...(day.leftMinor === null ? [] : [t('upcoming.balance', { amount: words.money(day.leftMinor) })])].join(' · ')}</p>
      ) : next !== null && leftMinor !== null ? (
        <Link to={`/e/${ws}/hasta-cobrar`} className="up-head__meta up-hero__link" preventScrollReset>
          {t(leftMinor < 0 ? 'upcoming.short' : 'upcoming.left', { amount: words.money(Math.abs(leftMinor)) })}
          <ChevronRight aria-hidden="true" />
        </Link>
      ) : crowded !== null ? (
        <button type="button" className="up-head__meta up-hero__link" onClick={() => onDay(crowded)}>
          {t('upcoming.heaviest', { date: words.short(crowded) })}
          <ChevronRight aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
