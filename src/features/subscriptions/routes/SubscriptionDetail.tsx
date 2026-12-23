import { Ellipsis, Pause, Play, Unlink } from 'lucide-react';
import { useEffect } from 'react';
import { useParams } from 'react-router';
import { useAccounts, useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useAsked } from '../../../app/data/useAsked';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import type { SubscriptionView } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, Button, DateField, Field, List, ListItem, Menu, Skeleton, Switch } from '../../../ui';
import { NoteText, shortDate } from '../components/Note';
import { everyKey, noteOf } from '../logic';
import '../subscriptions.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { scheduleId } = useParams();
  const q = useCuadraQuery(queryDefs.subscriptions(ws));
  if (q.data === undefined) return <Skeleton rows={6} />;
  const all = [...q.data.active, ...q.data.cancelled];
  const sub = all.find((s) => s.scheduleId === scheduleId);
  if (sub === undefined) return <Banner tone="info">{t('subscriptions.detail.missing')}</Banner>;
  return <Detail key={sub.scheduleId} sub={sub} all={all} reread={q.refetch} />;
}

const SHOWN_CHARGES = 12;

function Detail({ sub, all, reread }: { sub: SubscriptionView; all: readonly SubscriptionView[]; reread: () => Promise<unknown> }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const account = useAccounts({ includeArchived: true }).data?.find((a) => a.id === sub.accountId);
  const name = sub.description;
  useEffect(() => {
    sheet.setTitle(name);
    return () => sheet.setTitle(null);
  }, [sheet, name]);

  const id = sub.scheduleId;
  const cancel = useCuadraMutation((c, _: undefined) => c.subscriptions.cancel(id), {
    successToast: (s) => ({ key: 'subscriptions.toast.cancelled', params: { name, amount: money(s.yearlyMinor) } }),
    undo: (c) => c.subscriptions.resume(id),
  });
  const resume = useCuadraMutation((c, _: undefined) => c.subscriptions.resume(id), { successToast: { key: 'subscriptions.toast.resumed', params: { name } } });
  const setTrial = useCuadraMutation((c, on: string | null) => c.subscriptions.setTrial(id, on));
  const trial = useAsked((_: 'trial', on: boolean) => setTrial.mutateAsync(on ? (sub.next?.date ?? today) : null), reread);
  const pause = useCuadraMutation((c, on: boolean) => (on ? c.schedules.pause(id) : c.schedules.resume(id)), { successToast: { key: 'subscriptions.toast.saved', params: { name } } });
  const unmark = useCuadraMutation((c, _: undefined) => c.subscriptions.unmark(id), { successToast: { key: 'subscriptions.toast.unmarked', params: { name } }, undo: (c) => c.subscriptions.mark(id) });

  const over = sub.status === 'cancelled' || sub.status === 'finished';
  const late = sub.chargedAfter.at(-1);
  const charges = [...sub.charges].reverse().slice(0, SHOWN_CHARGES);
  const note = noteOf(sub, today);

  return (
    <div className="subs-detail">
      <header className="subs-detail__head">
        <AmountText minor={sub.amountMinor} currency={currency} size="l" neutral />
        <p className="t-body">{t(everyKey(sub.rule))}</p>
        {note === null || note.kind === 'next' || note.kind === 'after' ? null : (
          <p className="t-body-sm">
            <NoteText sub={sub} all={all} />
          </p>
        )}
      </header>

      {late === undefined ? null : (
        <Banner tone="warn">{t('subscriptions.after', { date: shortDate(late.date, today) })}</Banner>
      )}

      <div className="subs-detail__actions">
        {over ? (
          <Button variant="secondary" loading={resume.isPending} onClick={() => resume.mutate(undefined)}>
            {t('subscriptions.detail.resume')}
          </Button>
        ) : (
          <>
            <Button variant="secondary" loading={cancel.isPending} onClick={() => cancel.mutate(undefined)}>
              {t('subscriptions.detail.cancel')}
            </Button>
            <Menu
              label={t('subscriptions.detail.more')}
              icon={Ellipsis}
              items={[
                sub.status === 'paused'
                  ? { id: 'go', label: t('subscriptions.pause.off'), icon: Play, onSelect: () => pause.mutate(false) }
                  : { id: 'pause', label: t('subscriptions.pause.on'), icon: Pause, onSelect: () => pause.mutate(true) },
                { id: 'unmark', label: t('subscriptions.detail.unmark'), icon: Unlink, onSelect: () => unmark.mutate(undefined, { onSuccess: () => sheet.close() }) },
              ]}
            />
          </>
        )}
      </div>

      <dl className="subs-facts">
        {sub.next === null ? null : <Fact label={t('subscriptions.detail.next')}>{formatDate(sub.next.date)}</Fact>}
        <Fact label={t('subscriptions.detail.year')}>
          <AmountText minor={sub.yearlyMinor} currency={currency} neutral />
        </Fact>
        {account === undefined ? null : <Fact label={t('subscriptions.detail.account')}>{account.name}</Fact>}
        {sub.priceChange === null ? null : (
          <Fact label={t('subscriptions.detail.price')}>
            {t('subscriptions.detail.price.change', { from: money(sub.priceChange.fromMinor), to: money(sub.priceChange.toMinor), date: shortDate(sub.priceChange.since, today) })}
          </Fact>
        )}
      </dl>

      {over ? null : (
        <div className="subs-trial">
          <Switch label={t('subscriptions.detail.trial.set')} checked={trial.shown('trial', sub.status === 'trial')} onChange={(on) => void trial.ask('trial', on)} />
          {sub.status === 'trial' ? (
            <Field label={t('subscriptions.detail.trial')}>
              <DateField quick={false} future="ok" value={sub.trial!.endsOn} today={today} min={today} onChange={(d) => d !== '' && setTrial.mutate(d)} />
            </Field>
          ) : null}
        </div>
      )}

      {charges.length === 0 ? null : (
        <section aria-labelledby="subs-charges" className="subs-ideas">
          <h2 id="subs-charges" className="t-title">
            {t('subscriptions.detail.charges')}
          </h2>
          <List label={t('subscriptions.detail.charges')}>
            {charges.map((c) => (
              <ListItem
                key={c.transactionId}
                title={formatDate(c.date)}
                trailing={<AmountText minor={c.amountMinor} currency={currency} neutral />}
                href={hrefOf(`/e/${ws}/movimientos/${c.transactionId}`)}
                onOpen={() => go(`/e/${ws}/movimientos/${c.transactionId}`)}
              />
            ))}
          </List>
        </section>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
