// La lista de la Agenda: lo atrasado, hoy, lo de antes de cobrar y lo de después; dentro, día a día con su número en grande y
// el saldo con que acaba.
import { Fragment, useId, type ReactNode } from 'react';
import { Check, CheckCheck } from 'lucide-react';
import { usePostMany } from '../../../app/data/answers';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { addDays, type ForecastItem, type IsoDate, type NotedDate, type PaydayView, type SettledItem } from '../../../core';
import { useT } from '../../../i18n';
import { formatRelativeDay, formatWeekdayOf } from '../../../i18n/format';
import { AmountText, Button, cx, List, ListItem } from '../../../ui';
import { bulkOf, groupAgenda, refKey, refOf, type AgendaGroup } from '../logic/agenda';
import type { AgendaDay } from '../logic/days';
import { AgendaRow } from './AgendaRow';
import { useItemMark } from './ItemMark';
import { useWords } from './words';

export interface AgendaDaysProps {
  items: readonly ForecastItem[];
  days: readonly AgendaDay[];
  split: IsoDate;
  today: IsoDate;
  payday: PaydayView;
  noted: ReadonlyMap<string, NotedDate>;
  /** La fila con su ficha abierta. */
  opened: string | null;
  /** Algo que decir de un día, bajo lo suyo. */
  aside?: { date: IsoDate; node: ReactNode } | undefined;
}

const notedOf = (i: ForecastItem, noted: ReadonlyMap<string, NotedDate>): NotedDate | undefined => (i.scheduleId === null ? undefined : noted.get(refKey(refOf(i))));

export function AgendaDays({ items, days, split, today, payday, noted, opened, aside }: AgendaDaysProps) {
  const t = useT();
  const words = useWords();
  const many = usePostMany();
  const left = new Map(days.map((d) => [d.date, d.leftMinor]));
  const groups = groupAgenda(items, split);
  const label = (g: AgendaGroup): string => {
    if (g.id === 'before') return payday.next === null ? t('upcoming.group.week') : t('upcoming.group.before');
    if (g.id === 'after') return payday.next === null ? t('upcoming.group.later') : t('upcoming.group.from', { date: words.short(payday.next.date) });
    return t(`upcoming.group.${g.id}`);
  };
  const row = (i: ForecastItem, id: AgendaGroup['id']) => <AgendaRow key={i.key} item={i} dated={id === 'overdue'} answers={id !== 'after'} selected={i.key === opened} noted={notedOf(i, noted)} />;
  return groups.map((g) => {
    if (g.id === 'overdue') {
      const bulk = bulkOf(g.items, new Set(noted.keys()));
      return (
        <Block
          key={g.id}
          late
          title={t('upcoming.group.overdue')}
          {...(bulk.length < 2 ? {} : { side: <Button size="sm" variant="filled" icon={CheckCheck} loading={many.isPending} onClick={() => many.mutate(bulk)}>{t('upcoming.many', { n: bulk.length })}</Button> })}
        >
          <List label={t('upcoming.group.overdue')}>{g.items.map((i) => row(i, g.id))}</List>
        </Block>
      );
    }
    const blocks = [...Map.groupBy(g.items, (i) => i.date)].map(([date, list]) => (
      <DayBlock key={date} date={date} today={today} leftMinor={left.get(date) ?? null} {...(aside?.date === date ? { aside: aside.node } : {})}>
        {list.map((i) => row(i, g.id))}
      </DayBlock>
    ));
    // Hoy ya lo dice su propio día.
    return g.id === 'today' ? <Fragment key={g.id}>{blocks}</Fragment> : <Group key={g.id} title={label(g)}>{blocks}</Group>;
  });
}

/** Un solo día: cuál es y su saldo ya lo dice la cabecera. */
export function OneDay({ day, noted, opened, aside }: { day: AgendaDay; noted: ReadonlyMap<string, NotedDate>; opened: string | null; aside: ReactNode }) {
  const t = useT();
  const words = useWords();
  return (
    <>
      {day.items.length === 0 ? null : <List label={words.long(day.date)}>{day.items.map((i) => <AgendaRow key={i.key} item={i} selected={i.key === opened} noted={notedOf(i, noted)} />)}</List>}
      {aside}
      {day.done.length === 0 ? null : <Block title={t('upcoming.settled')}><List label={t('upcoming.settled')}>{day.done.map((d) => <SettledRow key={d.transactionId} item={d} dated={false} />)}</List></Block>}
    </>
  );
}

/** Varios días bajo un nombre: antes de cobrar, después. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="up-group" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

/** Un tramo de la lista: su rótulo encima en el teléfono y a la izquierda con sitio. */
function Block({ title, side, late = false, children }: { title: string; side?: ReactNode; late?: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <section className="up-day" data-late={late || undefined} aria-labelledby={id}>
      <div className="up-day__head">
        <h2 id={id} className="up-day__title">{title}</h2>
        {side}
      </div>
      {children}
    </section>
  );
}

function DayBlock({ date, today, leftMinor, aside, children }: { date: IsoDate; today: IsoDate; leftMinor: number | null; aside?: ReactNode; children: ReactNode }) {
  const t = useT();
  const words = useWords();
  const now = date === today;
  // El mes y, si es ya, cuán cerca: «dic · mañana».
  const month = words.short(date).split(' ').slice(1).join(' ');
  const near = date === addDays(today, 1) ? formatRelativeDay(date, today) : null;
  return (
    <div className="up-day" data-today={now || undefined}>
      <h3 className="up-day__head">
        <time dateTime={date} className="up-day__date">
          <strong>{Number(date.slice(8))}</strong>
          <span>{now ? t('ui.date.today') : formatWeekdayOf(date)}<small>{now ? formatWeekdayOf(date) : near === null ? month : `${month} · ${near}`}</small></span>
        </time>
        {leftMinor === null ? null : <span className="up-day__left">{t('upcoming.balance', { amount: words.money(leftMinor) })}</span>}
      </h3>
      <div className="up-day__what">
        <List label={words.long(date)}>{children}</List>
        {aside}
      </div>
    </div>
  );
}

/** Lo ya resuelto: con su marca de hecho, y lleva a su movimiento. */
export function SettledRow({ item, dated = true }: { item: SettledItem; dated?: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const mark = useItemMark();
  const to = hrefFor({ type: 'movement', id: item.transactionId }, ws);
  const word = t(item.san === true ? 'upcoming.done.put' : `upcoming.done.${item.kind}`);
  return (
    <ListItem
      className={cx('ui-row-swipe--wide', 'ui-row-swipe--c1', 'up-settled')}
      wrap
      lead={mark(item)}
      title={item.description}
      meta={<span className="ui-row__cell"><Check aria-hidden="true" />{dated ? `${word} · ${words.short(item.date)}` : word}</span>}
      trailing={<AmountText minor={item.amountMinor} currency={currency} neutral />}
      href={hrefOf(to)}
      onOpen={() => go(to)}
    />
  );
}
