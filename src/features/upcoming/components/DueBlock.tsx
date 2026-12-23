// Contestar a una fecha desde la ficha: cuánto fue, cuándo, y «Pagado». O «Esta vez no».
import { useState, type FormEvent } from 'react';
import { doneKey, useLinkNoted, usePost, useSkip } from '../../../app/data/answers';
import { blockText } from '../../../app/data/blockText';
import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useToday } from '../../../app/state/day';
import type { NotedDate, ScheduleAgendaItem } from '../../../core';
import { useT } from '../../../i18n';
import { Button, DateField, Field, Input } from '../../../ui';
import { blockOf, refOf } from '../logic/agenda';
import { useAmountField, useWords } from './words';

export function DueBlock({ item, noted, asked }: { item: ScheduleAgendaItem; noted: NotedDate | undefined; asked: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const words = useWords();
  const amount = useAmountField();
  const post = usePost();
  const skip = useSkip();
  const link = useLinkNoted();
  const block = blockOf(item);
  // Con el mes de esa fecha cerrado todavía se puede: el pago lleva la fecha de hoy.
  const closed = block === 'period_closed';
  const [text, setText] = useState(() => amount.text(item.amountMinor));
  const [date, setDate] = useState(item.date > today || closed ? today : item.date);
  const [other, setOther] = useState(false);
  const [bad, setBad] = useState(false);
  const title = item.state === 'overdue' ? 'upcoming.due.overdue' : item.state === 'today' ? 'upcoming.due.today' : 'upcoming.due.next';

  const save = (e: FormEvent) => {
    e.preventDefault();
    const minor = amount.read(text);
    setBad(minor === null);
    if (minor === null) return;
    post.mutate({ ...refOf(item), overrides: { ...(minor === item.amountMinor ? {} : { amountMinor: minor }), ...(date === item.date || date === '' ? {} : { date }) } });
  };

  return (
    <section className="up-due" aria-labelledby="up-due" data-late={item.state === 'overdue' || undefined}>
      <h3 id="up-due">{t(title, { date: words.long(item.date) })}</h3>
      {noted !== undefined && !other ? (
        <>
          <p>
            <a href={hrefOf(hrefFor({ type: 'movement', id: noted.transaction.id }, ws))}>{t('upcoming.noted', { amount: words.money(noted.transaction.amountMinor), date: words.short(noted.transaction.date) })}</a>
          </p>
          <div className="up-due__do">
            <Button variant="filled" loading={link.isPending} onClick={() => link.mutate({ ...refOf(item), transactionId: noted.transaction.id })}>
              {t('upcoming.noted.same')}
            </Button>
            <Button variant="secondary" onClick={() => setOther(true)}>
              {t('upcoming.noted.other')}
            </Button>
          </div>
        </>
      ) : block !== null && !closed ? (
        <p className="up-warn">{blockText(t, block)}</p>
      ) : (
        <form onSubmit={save} noValidate>
          <div className="up-pair">
            <Field label={t('upcoming.due.amount')} {...(bad ? { error: t('upcoming.form.bad.amount') } : {})}>
              <Input
                inputMode="decimal"
                className="num"
                prefix={amount.prefix}
                value={text}
                autoFocus={asked && item.amountIsEstimate}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setText(e.currentTarget.value)}
                autoComplete="off"
              />
            </Field>
            <Field label={t('upcoming.due.date')}>
              <DateField quick={false} future="ok" value={date} today={today} onChange={setDate} />
            </Field>
          </div>
          <div className="up-due__do">
            <Button type="submit" variant="filled" loading={post.isPending}>
              {date > today ? t('upcoming.due.later', { date: words.short(date) }) : t(doneKey(item.kind))}
            </Button>
            <Button variant="secondary" loading={skip.isPending} onClick={() => skip.mutate({ ...refOf(item), name: item.description })}>
              {t('upcoming.due.skip')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
