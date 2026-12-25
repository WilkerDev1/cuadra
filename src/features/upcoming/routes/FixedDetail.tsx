// La ficha de un fijo, y la de una suscripción: es el mismo. Lo que toca ahora, sus datos y lo que ya se registró.
import { useParams, useSearchParams } from 'react-router';
import { Ban, Pause, Pencil, Play, Repeat2, RotateCcw, Undo2, Unlink } from 'lucide-react';
import { scheduleText } from '../../../app/data/dueText';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useAccounts, useCurrency, useFields, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { EditableField } from '../../../app/data/EditableField';
import { queryDefs } from '../../../app/data/queryDefs';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useAsked } from '../../../app/data/useAsked';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { entityPath } from '../../../app/registry/entities';
import { useModule } from '../../../app/registry/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { addDays, onceOn, type Id, type IsoDate, type Mutation, type ScheduleDetail, type ScheduleOccurrence, type SubscriptionView } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, Button, Detail, DetailData, DetailSection, IconButton, KindBadge, List, ListItem, Skeleton, Switch, type DetailAction, type DetailRow, type MenuItem } from '../../../ui';
import { blockText } from '../../../app/data/blockText';
import { DueBlock } from '../components/DueBlock';
import { Mark, NoteText } from '../components/Note';
import { useWords } from '../components/words';
import { refKey } from '../logic/agenda';
import { endWords } from '../../../app/data/ruleWords';
import '../upcoming.css';

/** Lo que falta por contestar se busca hasta aquí; una fecha pedida más lejos alarga la mirada. */
const AHEAD = 62;
const SHOWN = 12;

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { scheduleId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.schedule(ws, scheduleId));
  const subs = useCuadraQuery(queryDefs.subscriptions(ws)).data;
  if (q.isPending) return <Skeleton rows={7} />;
  if (q.data === undefined || q.data.workspaceId !== ws) return <Banner tone="info">{t('upcoming.missing')}</Banner>;
  const all = subs === undefined ? [] : [...subs.active, ...subs.cancelled];
  return <Fixed key={q.data.id} s={q.data} sub={all.find((x) => x.scheduleId === scheduleId)} all={all} />;
}

function Fixed({ s, sub, all }: { s: ScheduleDetail; sub: SubscriptionView | undefined; all: readonly SubscriptionView[] }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const { id, description: name } = s;

  const ends = endWords(s.rule, t);
  const actions = useActions(s, sub);
  return (
    <Detail
      badge={sub === undefined ? <KindBadge kind={s.kind} iconOnly /> : <Mark name={name} size="1.5rem" />}
      kind={t(sub === undefined ? `upcoming.kind.${s.kind}` : 'upcoming.kind.subscription')}
      title={name}
      amount={<FixedAmount minor={s.amountMinor} kind={s.kind} estimate={s.amountIsEstimate} size="l" plain={sub !== undefined} />}
      meta={
        <>
          {[words.when(s.rule), ends, s.status === 'active' ? null : t(`upcoming.status.${s.status}`)].filter((x) => x !== null).join(' · ')}
          {sub === undefined ? null : (
            <span className="up-block">
              <NoteText sub={sub} all={all} detail />
            </span>
          )}
        </>
      }
      actions={[{ id: 'edit', label: t('upcoming.edit'), icon: Pencil, onSelect: () => go(`/e/${ws}/fijos/${id}/editar`) }, ...actions.main]}
      more={actions.more}
    >
      {s.issue === null || s.status === 'ended' ? null : <Banner tone="warn">{blockText(t, s.issue)}</Banner>}
      <Pending s={s} />
      <Facts s={s} sub={sub} />
      <History s={s} currency={currency} />
    </Detail>
  );
}

/** La fecha que toca (la pedida, la más atrasada o la próxima) y las otras atrasadas. */
function Pending({ s }: { s: ScheduleDetail }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const [params] = useSearchParams();
  const asked = params.get('fecha');
  const limit = addDays(today, AHEAD);
  const far = [asked, s.next?.date].reduce<IsoDate>((max, d) => (d != null && d > max ? d : max), limit);
  const dates = useCuadraQuery({ ...queryDefs.agenda(ws, { from: today, to: far }), enabled: s.status !== 'ended' && s.status !== 'finished' });
  const noted = useCuadraQuery(queryDefs.noted(ws));
  // Sin saber si ya se anotó, un Enter rápido pagaría dos veces.
  if (dates.data === undefined || noted.isPending) return null;
  const mine = dates.data.filter((i) => i.scheduleId === s.id);
  const item = mine.find((i) => i.dueDate === asked) ?? mine[0];
  if (item === undefined) return null;
  const rest = mine.filter((i) => i !== item && i.state === 'overdue');
  const key = refKey({ scheduleId: s.id, dueDate: item.dueDate });
  return (
    <div className="up-block">
      <DueBlock key={key} item={item} asked={asked !== null} noted={noted.data?.find((n) => refKey(n) === key)} />
      {rest.length === 0 ? null : (
        <List label={t('upcoming.due.others')}>
          {rest.map((i) => {
            const to = hrefFor({ type: 'schedule', id: s.id, dueDate: i.dueDate }, ws);
            return <ListItem key={i.key} title={scheduleText(i.kind, i.date, today, t)} href={hrefOf(to)} onOpen={() => go(to, { replace: true })} chevron />;
          })}
        </List>
      )}
    </div>
  );
}

function Facts({ s, sub }: { s: ScheduleDetail; sub: SubscriptionView | undefined }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useWords();
  const today = useToday();
  const money = useMoneyFormat();
  const cuadra = useCuadra();
  const accounts = useAccounts({ includeArchived: true }).data;
  const fields = useFields({ includeInactive: true }).data ?? [];
  const debts = useCuadraQuery({ ...queryDefs.openDebts(ws, s.kind === 'income' ? 'owed' : 'owe'), enabled: s.debtId !== null }).data;
  const trial = useCuadraMutation((c, on: IsoDate | null) => c.subscriptions.setTrial(s.id, on), {
    successToast: (_, on) => (on === null ? 'upcoming.toast.trialOff' : { key: 'upcoming.toast.trialOn', params: { date: words.long(on) } }),
    undo: (c) => c.subscriptions.setTrial(s.id, sub?.trial?.endsOn ?? null),
  });
  const reread = useCuadraQuery(queryDefs.subscriptions(ws)).refetch;
  const onTrial = useAsked((_: 'trial', on: boolean) => trial.mutateAsync(on ? (sub?.next?.date ?? today) : null), reread);
  const over = s.status === 'ended' || s.status === 'finished';
  // Su única fecha ya está bajo el nombre.
  const once = onceOn(s.rule) !== null;
  const account = (id: Id | null, key: string): DetailRow[] => {
    const a = accounts?.find((x) => x.id === id);
    return a === undefined ? [] : [{ id: key, label: t(`upcoming.fact.${key}`), value: a.name, href: hrefOf(hrefFor({ type: 'account', id: a.id }, ws)) }];
  };
  const debtPath = s.debtId === null ? null : entityPath(ws, 'debt', s.debtId);
  const rows: DetailRow[] = [
    ...(s.next === null || over || once ? [] : [{ id: 'next', label: t('upcoming.fact.next'), value: words.long(s.next.date) }]),
    ...(once || (s.rule.freq === 'month' && s.rule.every === 1 && (s.rule.days?.length ?? 1) === 1) ? [] : [{ id: 'monthly', label: t('upcoming.fact.monthly'), value: words.money(s.monthlyMinor, true) }]),
    ...(sub === undefined ? [] : [{ id: 'yearly', label: t('upcoming.fact.yearly'), value: money(sub.yearlyMinor) }]),
    ...(sub?.priceChange == null
      ? []
      : [{ id: 'price', label: t('upcoming.fact.price'), value: t('upcoming.fact.price.change', { from: money(sub.priceChange.fromMinor), to: money(sub.priceChange.toMinor), date: words.short(sub.priceChange.since) }) }]),
    ...account(s.accountId, s.kind === 'income' ? 'into' : 'from'),
    ...account(s.toAccountId, 'to'),
    ...fields.flatMap((f): DetailRow[] => {
      const v = s.values[f.id];
      if (v === undefined) return [];
      const option = v.type === 'list' ? f.options?.find((o) => o.id === v.optionId) : undefined;
      const text = v.type === 'list' ? option?.label : v.type === 'bool' ? t(v.value ? 'upcoming.yes' : 'upcoming.no') : v.type === 'date' ? formatDate(v.value) : String(v.value);
      if (text === undefined) return [];
      const contact = f.role === 'contact' && option !== undefined ? entityPath(ws, 'contact', option.id) : null;
      const href = option === undefined ? undefined : f.role === 'contact' ? (contact ?? undefined) : hrefFor({ type: 'category', fieldId: f.id, id: option.id }, ws);
      return [{ id: f.id, label: f.label, value: text, ...(href === undefined ? {} : { href: hrefOf(href) }) }];
    }),
    ...(s.debtId === null ? [] : [{ id: 'debt', label: t('upcoming.fact.debt'), value: debts?.find((d) => d.id === s.debtId)?.name ?? t('upcoming.fact.debt.settled'), ...(debtPath === null ? {} : { href: hrefOf(debtPath) }) }]),
    ...(s.amountIsEstimate ? [] : [{ id: 'mode', label: t('upcoming.fact.mode'), value: t(`upcoming.mode.${s.mode}`) }]),
    ...(s.rule.weekend === 'keep' ? [] : [{ id: 'weekend', label: t('upcoming.fact.weekend'), value: t(`upcoming.weekend.${s.rule.weekend}`) }]),
    {
      id: 'notes',
      label: t('upcoming.fact.notes'),
      value: <EditableField label={t('upcoming.fact.notes')} value={s.notes} placeholder={t('upcoming.fact.notes.add')} type="multiline" onSave={(notes) => cuadra.schedules.update(s.id, { notes })} />,
    },
  ];
  return (
    <>
      <DetailData rows={rows} />
      {sub === undefined || over ? null : (
        <Switch
          label={sub.status === 'trial' && sub.trial !== null ? t('upcoming.trial.until', { date: words.long(sub.trial.endsOn) }) : t('upcoming.trial.set')}
          checked={onTrial.shown('trial', sub.status === 'trial')}
          onChange={(on) => void onTrial.ask('trial', on)}
        />
      )}
      {sub === undefined || sub.chargedAfter.length === 0 ? null : (
        <Banner tone="warn">{t('subscriptions.after', { date: words.short(sub.chargedAfter.at(-1)!.date) })}</Banner>
      )}
    </>
  );
}

function History({ s, currency }: { s: ScheduleDetail; currency: ReturnType<typeof useCurrency> }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const unskip = useCuadraMutation((c, dueDate: IsoDate) => c.schedules.unskip(s.id, dueDate), {
    successToast: (_, dueDate) => ({ key: 'upcoming.toast.unskipped', params: { date: words.long(dueDate) } }),
    undo: (c, o) => c.schedules.skip(s.id, o.dueDate),
  });
  if (s.occurrences.length === 0) return null;
  const over = s.status === 'ended' || s.status === 'finished';
  const row = (o: ScheduleOccurrence) => {
    const to = o.transactionId === null ? null : hrefFor({ type: 'movement', id: o.transactionId }, ws);
    return (
      <ListItem
        key={o.dueDate}
        title={formatDate(o.dueDate)}
        voided={o.voided}
        muted={o.status === 'skipped'}
        {...(o.status === 'skipped' ? { meta: t('upcoming.skipped') } : {})}
        {...(o.amountMinor === null ? {} : { trailing: <AmountText minor={o.amountMinor} currency={currency} neutral /> })}
        {...(o.status === 'skipped' && !over ? { control: <IconButton icon={Undo2} label={t('upcoming.unskip', { date: words.long(o.dueDate) })} onClick={() => unskip.mutate(o.dueDate)} /> } : {})}
        {...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to) })}
      />
    );
  };
  return (
    <DetailSection
      title={t(`upcoming.history.${s.kind}`)}
      {...(s.occurrences.length > SHOWN
        ? { action: <Button size="sm" variant="ghost" onClick={() => go(movementsHref(ws, { scheduleId: s.id, period: { preset: 'all' } }))}>{t('upcoming.history.all')}</Button> }
        : {})}
    >
      <List label={t(`upcoming.history.${s.kind}`)}>{s.occurrences.slice(0, SHOWN).map(row)}</List>
    </DetailSection>
  );
}

/** Pausar, terminar y lo propio de una suscripción. Todo con vuelta atrás. */
function useActions(s: ScheduleDetail, sub: SubscriptionView | undefined): { main: DetailAction[]; more: MenuItem[] } {
  const t = useT();
  const act = useReversible();
  const cuadra = useCuadra();
  const money = useMoneyFormat();
  const canSubscribe = useModule('subscriptions');
  const { id, description: name } = s;
  const { schedules, subscriptions } = cuadra;
  /** Sin `back`, deshace la propia acción: vuelve a su fecha de antes, y lo que se omitió de paso deja de estarlo. */
  const run = (key: string, now: () => Promise<Mutation<unknown>>, back?: () => Promise<unknown>, params: Record<string, string> = {}) => () =>
    void act(
      async () => {
        const { auditActionId: done } = await now();
        return back ?? (() => (done === null ? Promise.resolve() : schedules.undo(done)));
      },
      { key: `upcoming.toast.${key}`, params: { name, ...params } },
    );
  const pause = { id: 'pause', label: t('upcoming.pause'), icon: Pause, onSelect: run('paused', () => schedules.pause(id), () => schedules.resume(id)) };
  const resume = { id: 'resume', label: t('upcoming.resume'), icon: Play, onSelect: run('resumed', () => schedules.resume(id)) };
  const end = { id: 'end', label: t('upcoming.end'), icon: Ban, onSelect: run('ended', () => schedules.end(id), () => schedules.reopen(id)) };
  const reopen = { id: 'reopen', label: t('upcoming.reopen'), icon: RotateCcw, onSelect: run('reopened', () => schedules.reopen(id)) };

  if (sub !== undefined) {
    const cancel = { id: 'cancel', label: t('upcoming.sub.cancel'), icon: Ban, onSelect: run('cancelled', () => subscriptions.cancel(id), () => subscriptions.resume(id), { amount: money(sub.yearlyMinor) }) };
    const again = { id: 'again', label: t('upcoming.sub.resume'), icon: RotateCcw, onSelect: run('reopened', () => subscriptions.resume(id)) };
    const unmark = { id: 'unmark', label: t('upcoming.sub.unmark'), icon: Unlink, onSelect: run('unmarked', () => subscriptions.unmark(id), () => subscriptions.mark(id)) };
    if (s.status === 'ended') return { main: [again], more: [] };
    return { main: [cancel], more: [...(s.status === 'paused' ? [resume] : s.status === 'active' ? [pause] : []), unmark] };
  }
  if (s.status === 'ended') return { main: [reopen], more: [] };
  if (s.status === 'finished') return { main: [end], more: [] };
  const mark = { id: 'mark', label: t('upcoming.sub.mark'), icon: Repeat2, onSelect: run('marked', () => subscriptions.mark(id), () => subscriptions.unmark(id)) };
  return { main: [s.status === 'paused' ? resume : pause], more: [end, ...(canSubscribe && s.kind === 'expense' ? [mark] : [])] };
}
