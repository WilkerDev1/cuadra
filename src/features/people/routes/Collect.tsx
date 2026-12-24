// Cobrar o pagar, entero o una parte: a una persona, una deuda o una factura. Llega con lo que falta ya puesto.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarDays, Handshake, StickyNote, TrendingDown, Wallet } from 'lucide-react';
import { useAccounts, useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { AccountPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useProposed } from '../../../app/proposals/useProposed';
import { useAskedFor, useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { isOpenAccount, type DebtSide, type DebtStatus, type Id, type IsoDate, type Minor } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Banner, DateField, EmptyState, Input, PersonMark, Select, Skeleton } from '../../../ui';
import { MoneyForm, type Extra } from '../components/MoneyForm';
import { PersonPick } from '../components/PersonPick';
import { PersonLine } from '../components/PersonLine';
import { balanceAfter, dueText } from '../logic/people';
import '../people.css';

/** Primero la que vence antes: es la que se cobra. */
const byDue = (a: DebtStatus, b: DebtStatus) => (a.nextDueDate ?? '9999').localeCompare(b.nextDueDate ?? '9999') || a.createdAt.localeCompare(b.createdAt);

export function Component() {
  return <Collect key={useAskedFor()} />;
}

function Collect() {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const today = useToday();
  const { setTitle } = useSheet();
  const [params] = useSearchParams();
  const side: DebtSide = params.get('lado') === 'owe' ? 'owe' : 'owed';
  const invoiceId = params.get('factura');
  const [target, setTarget] = useState<{ contact: Id | null; debt: Id | null }>({ contact: params.get('persona'), debt: params.get('deuda') });
  const all = useCuadraQuery({ ...queryDefs.debts(ws), enabled: invoiceId === null });
  const invoice = useCuadraQuery({ ...queryDefs.invoice(ws, invoiceId ?? ''), enabled: invoiceId !== null });
  const chosen = all.data?.find((d) => d.id === target.debt);
  const mine = chosen?.side ?? side;
  const title = t(invoiceId !== null || mine === 'owed' ? 'contacts.collect.title' : 'contacts.pay.title');
  useEffect(() => {
    setTitle(title);
    return () => setTitle(null);
  }, [setTitle, title]);

  if (all.isError || invoice.isError) return <Banner tone="error">{t('contacts.gone')}</Banner>;
  if (invoiceId !== null) {
    if (invoice.data === undefined) return <Skeleton rows={4} />;
    const i = invoice.data;
    if (i.pendingMinor <= 0) return <EmptyState message={t('invoices.nothingPending', { number: i.number ?? '' })} />;
    return <Pay side="owed" subject={{ type: 'invoice', id: i.id, number: i.number }} who={i.contact?.id ?? i.id} name={i.contact?.name ?? t('invoices.numbered', { kind: t('invoices.kind.invoice'), number: i.number ?? '' })} meta={t('invoices.numbered', { kind: t('invoices.kind.invoice'), number: i.number ?? '' })} pendingMinor={i.pendingMinor} />;
  }
  if (all.data === undefined) return <Skeleton rows={4} />;
  const open = all.data.filter((d) => d.settledAt === null && d.balanceMinor > 0).sort(byDue);
  const theirs = target.debt !== null ? open.filter((d) => d.id === target.debt) : target.contact === null ? [] : open.filter((d) => d.contactId === target.contact && d.side === side);
  if (target.contact === null && target.debt === null) {
    const loose = open.filter((d) => d.contactId === null && d.side === side);
    if (!open.some((d) => d.side === side)) return <EmptyState kind="clear" message={t(side === 'owed' ? 'contacts.none.owed' : 'contacts.none.owe')} />;
    return (
      <div className="ppl-pick">
        <PersonPick
          layout="inline" onlyPending side={side} value={null}
          hint={(id) => dueText(open.find((d) => d.contactId === id && d.side === side)?.nextDueDate ?? null, today, t)}
          extra={loose.map((d) => ({ value: `d:${d.id}`, label: d.name, mark: <PersonMark id={d.id} name={d.name} />, uses: 1, detail: <AmountText minor={d.balanceMinor} currency={currency} neutral /> }))}
          onChange={(id) => setTarget(id.startsWith('d:') ? { contact: null, debt: id.slice(2) } : { contact: id, debt: null })}
        />
      </div>
    );
  }
  if (theirs.length === 0) return <EmptyState kind="clear" message={t(mine === 'owed' ? 'contacts.owes.nothing' : 'contacts.owe.nothing')} />;
  return <Debts side={mine} debts={theirs} named={target.contact === null} />;
}

/** Con varias deudas se dice a cuál va; con una, no hay nada que elegir. `named`: se llegó desde una deuda, que se dice. */
function Debts({ side, debts, named }: { side: DebtSide; debts: readonly DebtStatus[]; named: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const [picked, setPicked] = useState(debts[0]!.id);
  const debt = debts.find((d) => d.id === picked) ?? debts[0]!;
  const which: Extra[] = debts.length === 1 ? [] : [{ id: 'debt', label: t('debts.which'), value: debt.name, icon: Handshake, field: <Select value={debt.id} onChange={setPicked} options={debts.map((d) => ({ value: d.id, label: d.name, hint: dueText(d.nextDueDate, today, t) ?? undefined }))} /> }];
  // Se le cobra a la persona, no a su libreta.
  const who = useCuadraQuery({ ...queryDefs.contact(ws, debt.contactId ?? ''), enabled: debt.contactId !== null });
  const { pending, proposed, onSaved } = useProposed();
  if (pending || (debt.contactId !== null && who.data === undefined && !who.isError)) return <Skeleton rows={4} />;
  const asked = proposed?.things.find((x) => x.entityId === debt.id);
  const name = who.data?.name ?? debt.name;
  const meta = [named && name !== debt.name ? debt.name : null, dueText(debt.nextDueDate, today, t)].filter((x) => x !== null).join(' · ');
  return <Pay key={debts.length} side={side} subject={{ type: 'debt', debt }} who={debt.contactId ?? debt.id} name={name} meta={meta === '' ? null : meta} pendingMinor={debt.balanceMinor} first={which} {...(asked === undefined ? {} : { start: { minor: asked.minor, date: asked.date, accountId: asked.accountId }, onSaved })} />;
}

type Subject = { type: 'debt'; debt: DebtStatus } | { type: 'invoice'; id: Id; number: number | null };
type Paid = { transactionId: Id | null; leftMinor: Minor };

interface PayProps {
  side: DebtSide;
  subject: Subject;
  who: Id;
  name: string;
  meta: string | null;
  pendingMinor: Minor;
  first?: readonly Extra[];
  /** Con qué llega puesto, si no es con lo que falta: lo que propone una IA. */
  start?: { minor: Minor | null; date: IsoDate | null; accountId: Id | null };
  onSaved?: () => void;
}

function Pay({ side, subject, who, name, meta, pendingMinor, first = [], start, onSaved }: PayProps) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const sheet = useSheet();
  const all = useAccounts();
  const accounts = (all.data ?? []).filter((a) => isOpenAccount(a));
  const usualQuery = useCuadraQuery(queryDefs.captureDefaults(ws));
  const defaults = usualQuery.data;
  const [picked, setPicked] = useState<Id | null>(start?.accountId ?? null);
  const [date, setDate] = useState(start?.date ?? today);
  const [note, setNote] = useState('');
  const [toDebt, setToDebt] = useState<Minor | null>(null);
  const usual = [picked, ...(defaults?.accountIds ?? [])].find((id) => id !== null && accounts.some((a) => a.id === id));
  const accountId = usual ?? accounts.find((a) => a.type === 'cash')?.id ?? accounts[0]?.id ?? null;
  const save = useCuadraMutation(
    async (c, amountMinor: Minor) => {
      const input = { accountId: accountId!, amountMinor, date, ...(note.trim() === '' ? {} : { note: note.trim() }) };
      if (subject.type === 'invoice') {
        const r = await c.invoices.collect(subject.id, input);
        return { ...r, value: { transactionId: r.value.payments.at(-1)?.transactionId ?? null, leftMinor: r.value.pendingMinor } satisfies Paid };
      }
      const r = await c.debts.addPayment(subject.debt.id, { ...input, ...(toDebt === null || toDebt >= amountMinor ? {} : { principalMinor: toDebt }) });
      return { ...r, value: { transactionId: r.value.transaction?.id ?? null, leftMinor: r.value.debt.balanceMinor } satisfies Paid };
    },
    {
      // Lo que falta. Si quedó en cero, el hecho del libro dice eso en su lugar.
      successToast: (r, amount) => ({ key: side === 'owed' ? 'contacts.toast.collected' : 'contacts.toast.paid', params: { amount: money(amount), name, balance: money(Math.max(r.leftMinor, 0)) } }),
      undo: async (c, r) => {
        if (r.transactionId !== null) await c.transactions.void(r.transactionId, tGlobal('contacts.undoReason'));
      },
    },
  );
  // Sin la cuenta de siempre puesta, un Enter rápido cobraba en otra.
  if (all.isPending || usualQuery.isPending) return <Skeleton rows={4} />;
  if (accounts.length === 0) return <EmptyState message={t('contacts.noAccount')} />;
  const loan = subject.type === 'debt' && (side === 'owe' || subject.debt.scheduleIds.length > 0);
  const extras: Extra[] = [
    ...first,
    { id: 'account', label: t(side === 'owed' ? 'contacts.account.in' : 'contacts.account.out'), value: accounts.find((a) => a.id === accountId)?.name ?? '', icon: Wallet, field: <AccountPicker accounts={accounts} value={accountId} onChange={setPicked} /> },
    { id: 'date', label: t('contacts.date'), value: date === today ? t('ui.date.today') : formatShortDate(date, today), icon: CalendarDays, field: <DateField value={date} today={today} posting onChange={(d) => d !== '' && setDate(d)} /> },
    { id: 'note', label: t('contacts.note'), value: note.trim() === '' ? t('contacts.note.short') : note, icon: StickyNote, field: <Input value={note} maxLength={200} autoComplete="off" onChange={(e) => setNote(e.currentTarget.value)} /> },
    ...(loan ? [{ id: 'principal', label: t('debts.principal'), value: toDebt === null ? t('debts.principal.all') : t('debts.principal.some', { amount: money(toDebt) }), icon: TrendingDown, field: <MoneyInput value={toDebt} onChange={(m) => setToDebt(m)} placeholder={t('debts.principal.all')} /> }] : []),
  ];
  /** De lo entregado, lo que baja la cuenta: en un préstamo, solo el capital. */
  const toward = (m: Minor | null): Minor | null => (m !== null && toDebt !== null && toDebt < m ? toDebt : m);
  return (
    <MoneyForm
      propose={start?.minor ?? pendingMinor}
      hint={(m) => {
        // Pagar de más se puede: se dice antes a dónde va la diferencia.
        const down = toward(m);
        return down === null || down <= pendingMinor ? null : t(`contacts.over.${subject.type === 'invoice' ? 'invoice' : side}`);
      }}
      submitLabel={t(side === 'owed' ? 'contacts.collect' : 'contacts.pay')}
      busy={save.isPending}
      extras={extras}
      onDirty={() => sheet.setDirty(true)}
      onSubmit={(amount) =>
        save.mutate(amount, {
          onSuccess: () => {
            sheet.setDirty(false);
            onSaved?.();
            sheet.back();
          },
        })
      }
    >
      {(minor) => {
        const down = toward(minor);
        const left = down === null || down <= 0 || down >= pendingMinor ? null : balanceAfter(pendingMinor, down);
        return (
          <PersonLine id={who} name={name} aside={<AmountText minor={pendingMinor} currency={currency} neutral />}>
            {[meta ?? t(side === 'owed' ? 'contacts.side.owed' : 'contacts.side.owe'), left === null ? null : t('contacts.after', { amount: money(left) })].filter((x) => x !== null).join(' · ')}
          </PersonLine>
        );
      }}
    </MoneyForm>
  );
}
