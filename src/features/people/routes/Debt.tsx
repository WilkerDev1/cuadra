// La ficha de una deuda: lo que falta, abonarla, ponerle plazos y cerrarla.
import { useState } from 'react';
import { useParams } from 'react-router';
import { BadgeCheck, CalendarClock, CirclePlus, HeartHandshake, Handshake, RotateCcw, Wallet } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { EditableField } from '../../../app/data/EditableField';
import { EntityHistory } from '../../../app/record/ChangeHistory';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { debtSettled, useMoment } from '../../../app/moments';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useOpenDetail } from '../../../app/registry/inspector';
import { Related } from '../../../app/registry/related';
import { useToday } from '../../../app/state/day';
import type { DebtDetail } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, Button, DateField, Detail, DetailData, DetailSection, DoubleRule, Meter, Skeleton, type DetailAction, type DetailRow, type MenuItem } from '../../../ui';
import { DebtLines } from '../components/AccountLines';
import { PayMore, usePayMore } from '../components/PayMore';
import { OwnRoad } from '../components/Road';
import { creditText, dueText } from '../logic/people';
import { sideWord, usePlace } from '../use';
import '../people.css';

export function Component() {
  const t = useT();
  const { debtId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.debt(useWorkspaceId(), debtId));
  if (q.isError) return <Banner tone="info">{t('contacts.gone')}</Banner>;
  return q.data === undefined ? <Skeleton rows={8} /> : <Card d={q.data} />;
}

const LINES = 8;

function Card({ d }: { d: DebtDetail }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const { go } = usePlace();
  const cuadra = useCuadra();
  const [whole, setWhole] = useState(false);
  const money = useMoneyFormat();
  const currency = useCurrency();
  const related = useCuadraQuery(queryDefs.relations(ws, { type: 'debt', id: d.id })).data?.related ?? [];
  const contact = related.find((r) => r.ref.type === 'contact');
  const closed = d.settledAt !== null;
  const plan = useCuadraQuery(queryDefs.debtOutlook(ws)).data?.plans.find((p) => p.debtId === d.id);
  const push = usePayMore(plan === undefined ? [] : [plan]);
  // Con la lista al lado, su barra y lo de poner más están allí: aquí va lo que ella no dice.
  const beside = useOpenDetail() !== null;
  const closedThrough = useCuadraQuery(queryDefs.closing(ws)).data?.closing?.throughDate ?? null;
  const left = closed ? 0 : Math.max(d.balanceMinor, 0);
  // Se acaba de pagar delante de ti: la cuenta se cierra con su doble raya, y no hace falta un aviso.
  const done = useMoment('debt_settled', d.id);
  const pay = useCuadraMutation((c) => c.debts.settle(d.id, 'paid').then((r) => ({ ...r, value: d })), {
    moment: () => debtSettled(d.id),
    successToast: { key: 'debts.toast.paid', params: { name: d.name } },
    undo: (c) => c.debts.reopen(d.id),
  });
  const forgive = useCuadraMutation((c) => c.debts.settle(d.id, 'forgiven').then((r) => ({ ...r, value: d })), {
    successToast: { key: 'debts.toast.forgiven', params: { name: d.name, amount: money(left) } },
    undo: (c) => c.debts.reopen(d.id),
  });
  const reopen = useCuadraMutation((c) => c.debts.reopen(d.id).then((r) => ({ ...r, value: d })), {
    successToast: { key: 'debts.toast.reopened', params: { name: d.name } },
    undo: (c) => c.debts.settle(d.id, d.settledAs ?? 'paid'),
  });

  const add: DetailAction = { id: 'add', label: t('debts.add.do'), icon: CirclePlus, onSelect: () => go(`personas/fiar?deuda=${d.id}`) };
  const actions: DetailAction[] = closed
    ? [{ id: 'reopen', label: t('debts.reopen'), icon: RotateCcw, loading: reopen.isPending, onSelect: () => reopen.mutate(undefined) }]
    : left > 0
      ? [{ id: 'pay', label: t(d.side === 'owed' ? 'contacts.collect' : 'contacts.pay'), icon: Wallet, onSelect: () => go(`personas/cobrar?deuda=${d.id}`) }, add]
      : [{ id: 'close', label: t('debts.close'), icon: BadgeCheck, loading: pay.isPending, onSelect: () => pay.mutate(undefined) }, add];
  const more: MenuItem[] =
    left === 0
      ? []
      : [
          // Con plazos puestos, se cambian donde están: en su fijo, que sale abajo.
          ...(d.scheduleIds.length > 0 ? [] : [{ id: 'plan', label: t('debts.plan'), icon: CalendarClock, onSelect: () => go(`deudas/${d.id}/plazos`) }]),
          { id: 'forgive', label: t(d.side === 'owed' ? 'debts.forgive' : 'debts.forgiven'), icon: HeartHandshake, onSelect: () => forgive.mutate(undefined) },
        ];
  const meta = closed ? t(`debts.closedOn.${d.settledAs ?? 'paid'}`, { date: formatDate(d.settledAt!.slice(0, 10)) }) : d.balanceMinor < 0 ? creditText(d.side, money(-d.balanceMinor), t) : left === 0 ? t('debts.zero') : dueText(d.nextDueDate, today, t);
  const rows: DetailRow[] = [
    ...(plan === undefined ? [] : [
      { id: 'quota', label: t('debts.coming.owe'), value: <AmountText minor={plan.quotaMinor} currency={currency} neutral /> },
      ...(plan.interestMinor === null || plan.interestMinor === 0 ? [] : [{ id: 'interest', label: t('debts.interest'), value: <AmountText minor={plan.interestMinor} currency={currency} neutral /> }]),
    ]),
    ...(contact === undefined ? [] : [{ id: 'contact', label: t('contacts.one'), value: contact.label, href: hrefOf(hrefFor(contact.ref, ws)) }]),
    // Si la fecha es la de sus facturas, se cambia en ellas.
    ...(closed || (d.dueDate === null && d.nextDueDate !== null)
      ? []
      : [{
          id: 'due', label: t('contacts.dueDate'),
          value: (
            <EditableField
              label={t('contacts.dueDate')} value={d.dueDate ?? ''} {...(d.dueDate === null ? {} : { display: formatDate(d.dueDate) })} placeholder={t('contacts.dueDate.none')}
              say={(v) => formatDate(v)}
              editor={({ save }) => <DateField value={d.dueDate ?? ''} today={today} future="ok" quick={false} clearable onChange={save} />}
              onSave={(v) => cuadra.debts.update(d.id, { dueDate: v === '' ? null : v })}
            />
          ),
        }]),
    { id: 'notes', label: t('contacts.notes'), value: <EditableField label={t('contacts.notes')} type="multiline" value={d.notes} placeholder={t('contacts.notes.add')} onSave={(notes) => cuadra.debts.update(d.id, { notes })} /> },
  ];
  return (
    <Detail
      badge={<Handshake aria-hidden="true" className="ppl-badge" />}
      kind={sideWord(d.side)}
      title={<EditableField label={t('contacts.name')} value={d.name} validate={(v) => (v === '' ? t('contacts.name.missing') : null)} onSave={(name) => cuadra.debts.update(d.id, { name })} />}
      amount={
        <span className="ppl-total">
          <AmountText minor={left} currency={currency} size="l" neutral animate />
          {closed && d.settledAs !== 'forgiven' ? <DoubleRule animate={done === 'play'} /> : null}
        </span>
      }
      {...(meta === null ? {} : { meta })}
      actions={actions}
      more={more}
      {...(plan !== undefined && !beside
        ? { media: <OwnRoad p={plan} preview={push.preview}><PayMore state={push} /></OwnRoad> }
        : d.paidMinor > 0 && d.chargedMinor > 0
        ? { media: <Meter label={t(d.side === 'owed' ? 'debts.collected' : 'debts.paid')} value={d.paidMinor / d.chargedMinor} detail={t('contacts.limit.used', { amount: money(d.paidMinor), limit: money(d.chargedMinor) })} /> }
        : {})}
    >
      {d.entries.length === 0 ? null : (
        <DetailSection title={t('contacts.account')}>
          <DebtLines debtId={d.id} lines={whole ? d.entries.toReversed() : d.entries.slice(-LINES).toReversed()} currency={currency} label={t('contacts.account')} locked={closed} closedThrough={closedThrough} />
          {whole || d.entries.length <= LINES ? null : <Button variant="ghost" onClick={() => setWhole(true)}>{t('contacts.seeAll', { n: d.entries.length })}</Button>}
        </DetailSection>
      )}
      <DetailData rows={rows} label={t('contacts.facts')} />
      <Related wsId={ws} currency={currency} items={related.flatMap((r) => (r.ref.type !== 'schedule' ? [] : [{ kind: 'schedule' as const, id: r.ref.id, label: r.label, ...(r.amountMinor === null ? {} : { amountMinor: r.amountMinor }), ...(r.date === null ? {} : { date: r.date }), ...(r.voided ? { state: t('debts.planOver') } : {}) }]))} />
      <EntityHistory entityType="debt" id={d.id} />
    </Detail>
  );
}
