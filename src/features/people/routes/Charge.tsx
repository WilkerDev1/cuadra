// Fiar: persona, monto, listo. O quedar debiéndole a alguien (`?lado=owe`): el mismo gesto del otro lado. Con `?deuda=`,
// se suma a esa.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarClock, CalendarDays, StickyNote, Tag } from 'lucide-react';
import { useFields, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { OptionPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useAskedFor, useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { addDays, afterCharge, type Id } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { DateField, Input, Skeleton } from '../../../ui';
import { MoneyForm, type Extra } from '../components/MoneyForm';
import { PersonPick } from '../components/PersonPick';
import { PersonLine } from '../components/PersonLine';
import { afterText, creditText, netPending } from '../logic/people';
import { useListField } from '../use';
import '../people.css';

export function Component() {
  return <Charge key={useAskedFor()} />;
}

function Charge() {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const money = useMoneyFormat();
  const sheet = useSheet();
  const { setTitle } = sheet;
  const [params] = useSearchParams();
  const debtId = params.get('deuda');
  const debt = useCuadraQuery({ ...queryDefs.debt(ws, debtId ?? ''), enabled: debtId !== null }).data;
  const fixed = params.get('persona') ?? debt?.contactId ?? null;
  const side = debt?.side ?? (params.get('lado') === 'owe' ? 'owe' : 'owed');
  const [picked, setWho] = useState<Id | null>(null);
  const who = picked ?? fixed;
  const [note, setNote] = useState('');
  const [date, setDate] = useState(today);
  const [due, setDue] = useState<string | null>(null);
  const category = useListField('category');
  const fieldsPending = useFields().isPending;
  const sale = side === 'owed' ? category?.options.find((o) => o.key === 'ventas' && o.active)?.id : undefined;
  const [chosen, setChosen] = useState<Id | null | undefined>(undefined);
  const categoryId = chosen === undefined ? (sale ?? null) : chosen;
  const asked = useCuadraQuery({ ...queryDefs.contact(ws, who ?? ''), enabled: who !== null });
  const contact = asked.data;

  const title = t(debtId !== null ? 'debts.add' : side === 'owed' ? 'contacts.charge.title' : 'contacts.owe.title');
  useEffect(() => {
    setTitle(title);
    return () => setTitle(null);
  }, [setTitle, title]);

  // Sin decir cuándo vence, sale de los días para pagar que tenga la persona.
  const usual = debtId !== null || contact?.creditDays == null ? null : addDays(date, contact.creditDays);
  const dueDate = due ?? usual;
  const save = useCuadraMutation(
    async (c, amountMinor: number) => {
      const line = { amountMinor, date, ...(note.trim() === '' ? {} : { note: note.trim() }), ...(categoryId === null ? {} : { categoryOptionId: categoryId }) };
      if (debtId !== null) {
        const r = await c.debts.addCharge(debtId, line);
        return { ...r, value: { ...r.value, leftMinor: r.value.debt.balanceMinor } };
      }
      const r = await c.debts.chargeContact({ workspaceId: ws, side, contactId: who!, ...line, ...(dueDate === null ? {} : { dueDate }) });
      // Con quien quedó en el libro: si su ficha se juntó con otra mientras tanto, `who` ya no tiene nada.
      const all = await c.debts.totals(ws, { contactId: r.value.debt.contactId! });
      return { ...r, value: { ...r.value, leftMinor: side === 'owed' ? all.owedMinor : all.oweMinor } };
    },
    {
      successToast: (r, amount) => ({ key: side === 'owed' ? 'contacts.toast.charged' : 'contacts.toast.owed', params: { amount: money(amount), name: contact?.name ?? r.debt.name, balance: money(Math.max(r.leftMinor, 0)) } }),
      undo: (c, r) => c.debts.voidEntry(r.entry.id),
    },
  );

  if (debtId !== null && debt === undefined) return <Skeleton rows={4} />;
  if (who === null && debtId === null) {
    return (
      <div className="ppl-pick">
        <PersonPick layout="inline" side={side} value={null} onChange={(id) => setWho(id)} />
      </div>
    );
  }
  // Sin su ficha no se sabe cuánto debe: mejor esperar que decir «No te debe nada». Y sin las categorías, un Enter rápido
  // lo anotaba sin la de ventas.
  if (fieldsPending || (who !== null && contact === undefined && !asked.isError)) return <Skeleton rows={4} />;
  const extras: Extra[] = [
    { id: 'note', label: t(side === 'owed' ? 'contacts.note.owed' : 'contacts.note.owe'), value: note.trim() === '' ? t('contacts.note.short') : note, icon: StickyNote, field: <Input value={note} maxLength={200} autoComplete="off" onChange={(e) => { setNote(e.currentTarget.value); sheet.setDirty(true); }} /> },
    { id: 'date', label: t('contacts.date'), value: date === today ? t('ui.date.today') : formatShortDate(date, today), icon: CalendarDays, half: debtId === null, field: <DateField value={date} today={today} posting onChange={(d) => d !== '' && setDate(d)} /> },
    ...(debtId !== null ? [] : [{ id: 'due', label: t('contacts.dueDate'), value: dueDate === null ? t('contacts.dueDate.none') : t('contacts.due.on', { date: formatShortDate(dueDate, today) }), icon: CalendarClock, half: true, field: <DateField value={dueDate ?? ''} today={today} min={date} future="ok" clearable onChange={(d) => setDue(d === '' ? null : d)} /> }]),
    ...(category === undefined
      ? []
      : [{ id: 'category', label: category.label, value: category.options.find((o) => o.id === categoryId)?.label ?? category.label, icon: Tag, field: <OptionPicker field={category} value={categoryId} onChange={setChosen} onClear={() => setChosen(null)} kinds={[side === 'owed' ? 'income' : 'expense']} /> }]),
  ];
  return (
    <MoneyForm
      submitLabel={t(debtId !== null ? 'debts.add.do' : side === 'owed' ? 'contacts.charge' : 'contacts.owe.do')}
      busy={save.isPending}
      extras={extras}
      onDirty={() => sheet.setDirty(true)}
      onSubmit={(amount) =>
        save.mutate(amount, {
          onSuccess: () => {
            sheet.setDirty(false);
            sheet.back();
          },
        })
      }
    >
      {(minor) => {
        // La libreta donde va a quedar: lo que tenga pagado de más en otra no descuenta lo de esta.
        const book = debt?.balanceMinor ?? contact?.debts.find((d) => d.id === contact.chargeTo[side])?.balanceMinor ?? 0;
        const own = { pendingMinor: Math.max(book, 0), creditMinor: Math.max(-book, 0) };
        const all = contact === undefined ? own : side === 'owed' ? { pendingMinor: contact.owedMinor, creditMinor: contact.owedCreditMinor } : { pendingMinor: contact.oweMinor, creditMinor: contact.oweCreditMinor };
        // Desde una deuda se habla de ella; desde la persona, de todo lo suyo. El límite siempre es de la persona.
        const now = debt === undefined ? all : own;
        const pending = netPending(now.pendingMinor, now.creditMinor);
        const limit = side === 'owed' ? (contact?.creditLimitMinor ?? null) : null;
        const typed = minor !== null && minor > 0 ? minor : null;
        const over = limit !== null && typed !== null && afterCharge(all, book, typed).pendingMinor > limit;
        const owes = pending < 0 ? creditText(side, money(-pending), t) : pending === 0 ? t(side === 'owed' ? 'contacts.owes.nothing' : 'contacts.owe.nothing') : t(side === 'owed' ? 'contacts.owes' : 'contacts.owe.amount', { amount: money(pending) });
        return (
          <PersonLine id={contact?.id ?? debt?.id ?? ''} name={contact?.name ?? debt?.name ?? '…'} {...(fixed === null ? { onChange: () => setWho(null) } : {})}>
            {over ? (
              <span data-over="">{t('contacts.limit.will', { amount: money(limit) })}</span>
            ) : (
              [owes, typed === null ? (limit === null ? null : t('contacts.limit.of', { amount: money(limit) })) : afterText(side, afterCharge(now, book, typed), money, t)].filter((x) => x !== null).join(' · ')
            )}
          </PersonLine>
        );
      }}
    </MoneyForm>
  );
}
