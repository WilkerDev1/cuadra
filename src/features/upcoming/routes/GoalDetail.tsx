// La ficha de un apartado: cuánto hay, meter y sacar, y cada línea que lo formó. Sus datos se cambian en el sitio.
import { useState, type FormEvent } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { ArrowDownToLine, ArrowUpFromLine, CircleCheck, RotateCcw } from 'lucide-react';
import { AccountPicker } from '../../../app/data/pickers';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { EditableField } from '../../../app/data/EditableField';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useToday } from '../../../app/state/day';
import { isOpenAccount, type GoalDetail, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, Button, ctrlEnterSaves, Detail, DetailData, DetailSection, Field, FieldGroup, focusFirstInvalid, List, ListItem, Skeleton, type DetailRow } from '../../../ui';
import { useGoalWords } from '../components/goals';
import { Vessel } from '../components/Jar';
import { GoalMark } from '../components/looks';
import { TryPace } from '../components/TryPace';
import { useAmountField, useWords } from '../components/words';
import { putHint } from '../logic/goal';
import '../upcoming.css';

type Way = 'put' | 'take';
const WAY: Record<string, Way> = { apartar: 'put', sacar: 'take' };
const SHOWN = 24;

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { goalId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.goal(ws, goalId));
  if (q.isPending) return <Skeleton rows={6} />;
  if (q.data === undefined || q.data.workspaceId !== ws) return <Banner tone="info">{t('upcoming.goal.missing')}</Banner>;
  return <Goal key={q.data.id} g={q.data} />;
}

function Goal({ g }: { g: GoalDetail }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const words = useWords();
  const currency = useCurrency();
  const cuadra = useCuadra();
  const act = useReversible();
  const amount = useAmountField();
  const [params, setParams] = useSearchParams();
  const way = WAY[params.get('mover') ?? ''];
  const setWay = (w: Way | undefined, minor?: Minor) => setParams(w === undefined ? {} : { mover: w === 'put' ? 'apartar' : 'sacar', ...(minor === undefined ? {} : { monto: String(minor) }) }, { replace: true });
  const asked = Number(params.get('monto'));
  const [pace, setPace] = useState<Minor | null>(null);
  const allAccounts = useAccounts({ includeArchived: true });
  const accounts = allAccounts.data ?? [];
  const account = accounts.find((a) => a.id === g.accountId);
  const closed = g.state === 'closed';
  const say = useGoalWords();
  const { goals } = cuadra;
  const toggle = (key: string, now: () => Promise<unknown>, back: () => Promise<unknown>) => () => void act(async () => { await now(); return back; }, { key: `upcoming.toast.${key}`, params: { name: g.name } });

  const rows: DetailRow[] = closed
    ? account === undefined ? [] : [{ id: 'account', label: t('upcoming.goal.where'), value: account.name, href: hrefOf(hrefFor({ type: 'account', id: account.id }, ws)) }]
    : [
        {
          id: 'target', label: t('upcoming.goal.target'),
          value: (
            <EditableField
              label={t('upcoming.goal.target')} type="decimal" value={amount.text(g.targetMinor ?? 0)} placeholder={t('upcoming.goal.target.add')}
              {...(g.targetMinor === null ? {} : { display: <AmountText minor={g.targetMinor} currency={currency} neutral /> })}
              say={(v) => words.money(amount.readOrZero(v) ?? 0)}
              validate={(v) => (amount.readOrZero(v) === null ? t('upcoming.form.bad.amount') : null)}
              onSave={(v) => { const minor = amount.readOrZero(v); return goals.update(g.id, minor === null || minor === 0 ? { targetMinor: null, targetDate: null } : { targetMinor: minor }); }}
            />
          ),
        },
        ...(g.targetMinor === null ? [] : [{
          id: 'date', label: t('upcoming.goal.by'),
          value: <EditableField label={t('upcoming.goal.by')} type="date" today={today} value={g.targetDate ?? ''} placeholder={t('upcoming.goal.by.add')} {...(g.targetDate === null ? {} : { display: formatDate(g.targetDate) })} say={(v) => formatDate(v)} onSave={(v) => goals.update(g.id, { targetDate: v === '' ? null : v })} />,
        }]),
        ...(g.dueThisMonthMinor === null || g.monthlyMinor === null ? [] : [{ id: 'month', label: t('upcoming.goal.thisMonth'), value: t(g.dueThisMonthMinor === 0 ? 'upcoming.goal.thisMonth.done' : 'upcoming.goal.thisMonth.left', { amount: words.money(g.dueThisMonthMinor), put: words.money(g.thisMonthMinor) }) }]),
        {
          id: 'account', label: t('upcoming.goal.where'),
          value: (
            <EditableField
              label={t('upcoming.goal.where')} value={g.accountId} display={account?.name ?? ''} say={(id) => accounts.find((a) => a.id === id)?.name ?? ''} onSave={(id) => goals.update(g.id, { accountId: id })}
              editor={({ save }) => <AccountPicker label={t('upcoming.goal.where')} autoFocus accounts={accounts.filter((a) => (isOpenAccount(a) && a.type !== 'card') || a.id === g.accountId)} value={g.accountId} onChange={save} create={false} />}
            />
          ),
        },
        { id: 'name', label: t('upcoming.goal.name'), value: <EditableField label={t('upcoming.goal.name')} value={g.name} validate={(v) => (v === '' ? t('upcoming.goal.bad.name') : null)} onSave={(name) => goals.update(g.id, { name })} /> },
      ];

  return (
    <Detail
      badge={<GoalMark goal={g} />}
      kind={t('upcoming.goal.inside')}
      title={g.name}
      amount={<AmountText minor={g.savedMinor} currency={currency} size="l" neutral />}
      meta={say(g)}
      {...(closed || (g.targetMinor === null && g.savedMinor === 0) ? {} : { media: <Vessel g={g} paceMinor={pace ?? g.paceMinor} /> })}
      actions={
        closed
          ? [{ id: 'reopen', label: t('upcoming.goal.reopen'), icon: RotateCcw, onSelect: toggle('goalReopened', () => goals.reopen(g.id), () => goals.close(g.id)) }]
          : [
              { id: 'put', label: t('upcoming.goal.put'), icon: ArrowDownToLine, onSelect: () => setWay('put') },
              ...(g.savedMinor > 0 ? [{ id: 'take', label: t('upcoming.goal.take'), icon: ArrowUpFromLine, onSelect: () => setWay('take') }] : []),
            ]
      }
      more={closed ? [] : [{ id: 'close', label: t('upcoming.goal.close'), icon: CircleCheck, onSelect: toggle('goalClosed', () => goals.close(g.id), () => goals.reopen(g.id)) }]}
    >
      {/* Con la cuenta a la vista: la propuesta y lo disponible salen de ella. */}
      {way === undefined || closed || allAccounts.isPending ? null : <Move key={`${way}${asked}`} g={g} way={way} available={account?.availableMinor ?? 0} {...(way === 'put' && Number.isSafeInteger(asked) && asked > 0 ? { asked } : {})} onDone={() => setWay(undefined)} />}
      {closed || way !== undefined ? null : <TryPace g={g} paceMinor={pace} onPace={setPace} onPut={(minor) => setWay('put', minor)} />}
      <DetailData rows={rows} />
      {g.moves.length === 0 ? null : (
        <DetailSection title={t('upcoming.goal.moves')}>
          <List label={t('upcoming.goal.moves')}>
            {g.moves.slice(0, SHOWN).map((m) => (
              <ListItem key={m.id} title={t(m.amountMinor < 0 ? 'upcoming.goal.took' : 'upcoming.goal.putDone')} meta={[words.short(m.date), m.note].filter((x) => x !== '').join(' · ')} trailing={<AmountText minor={m.amountMinor} currency={currency} neutral />} />
            ))}
          </List>
        </DetailSection>
      )}
    </Detail>
  );
}

/** Meter o sacar: un monto y listo. No mueve dinero de cuenta, solo dice que ya tiene dueño. */
function Move({ g, way, available, asked, onDone }: { g: GoalDetail; way: Way; available: Minor; /** Lo que se probó en «¿Y si apartas más?». */ asked?: Minor; onDone: () => void }) {
  const t = useT();
  const today = useToday();
  const words = useWords();
  const [minor, setMinor] = useState<Minor | null>(() => (way === 'put' ? (asked ?? putHint(g, Math.max(0, available))) || null : null));
  const [bad, setBad] = useState(false);
  const move = useCuadraMutation(
    async (c, amountMinor: Minor) => {
      const input = { amountMinor, date: today };
      return { ...(way === 'put' ? await c.goals.put(g.id, input) : await c.goals.take(g.id, input)), value: input };
    },
    {
      successToast: ({ amountMinor }) => ({ key: `upcoming.toast.${way}`, params: { name: g.name, amount: words.money(amountMinor) } }),
      undo: (c, input) => (way === 'put' ? c.goals.take(g.id, input) : c.goals.put(g.id, input)),
      errorToast: false,
    },
  );
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const missing = minor === null || minor <= 0;
    setBad(missing);
    if (missing) return focusFirstInvalid(e.currentTarget);
    move.mutate(minor, { onSuccess: onDone });
  };
  const error = bad ? t('upcoming.form.bad.amount') : move.error === null ? undefined : errorMessage(move.error, t);
  return (
    <form className="up-due" onSubmit={save} onKeyDown={ctrlEnterSaves} noValidate aria-label={t(`upcoming.goal.${way}`)}>
      <FieldGroup>
        <Field lead label={t(way === 'put' ? 'upcoming.goal.howPut' : 'upcoming.goal.howTake')} help={t(way === 'put' ? 'upcoming.goal.canPut' : 'upcoming.goal.canTake', { amount: words.money(way === 'put' ? Math.max(0, available) : g.savedMinor) })} {...(error === undefined ? {} : { error })}>
          <MoneyInput value={minor} autoFocus onFocus={(e) => e.currentTarget.select()} onChange={setMinor} />
        </Field>
      </FieldGroup>
      <div className="up-due__do">
        <Button type="submit" variant="filled" loading={move.isPending}>{t(`upcoming.goal.${way}`)}</Button>
        <Button variant="secondary" onClick={onDone}>{t('upcoming.cancel')}</Button>
      </div>
    </form>
  );
}
