// Fiar: persona, monto, listo. O quedar debiéndole a alguien (`?lado=owe`): el mismo gesto del otro lado. Con `?deuda=`,
// se suma a esa.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarClock, CalendarDays, StickyNote, Tag } from 'lucide-react';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { OptionPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { addDays, type Id } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, DateField, Input, List, ListItem, Skeleton } from '../../../ui';
import { MoneyForm, type Extra } from '../components/MoneyForm';
import { PersonPick } from '../components/PersonPick';
import { WhoLine } from '../components/WhoLine';
import { sideWord, useListField } from '../use';
import '../people.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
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
  const sale = side === 'owed' ? category?.options.find((o) => o.key === 'ventas' && o.active)?.id : undefined;
  const [chosen, setChosen] = useState<Id | null | undefined>(undefined);
  const categoryId = chosen === undefined ? (sale ?? null) : chosen;
  const contact = useCuadraQuery({ ...queryDefs.contact(ws, who ?? ''), enabled: who !== null }).data;

  const title = t(debtId !== null ? 'debts.add' : side === 'owed' ? 'contacts.charge.title' : 'contacts.owe.title');
  useEffect(() => {
    setTitle(title);
    return () => setTitle(null);
  }, [setTitle, title]);

  // Sin decir cuándo vence, sale de los días para pagar que tenga la persona.
  const usual = debtId !== null || contact?.creditDays == null ? null : addDays(date, contact.creditDays);
  const dueDate = due ?? usual;
  const save = useCuadraMutation(
    (c, amountMinor: number) => {
      const line = { amountMinor, date, ...(note.trim() === '' ? {} : { note: note.trim() }), ...(categoryId === null ? {} : { categoryOptionId: categoryId }) };
      if (debtId !== null) return c.debts.addCharge(debtId, line);
      return c.debts.chargeContact({ workspaceId: ws, side, contactId: who!, ...line, ...(dueDate === null ? {} : { dueDate }) });
    },
    {
      successToast: (r, amount) => ({ key: side === 'owed' ? 'contacts.toast.charged' : 'contacts.toast.owed', params: { amount: money(amount), name: contact?.name ?? r.debt.name, balance: money(r.debt.balanceMinor) } }),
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
  const extras: Extra[] = [
    { id: 'note', label: t(side === 'owed' ? 'contacts.note.owed' : 'contacts.note.owe'), value: note.trim() === '' ? t('contacts.note.short') : note, icon: StickyNote, field: <Input value={note} maxLength={200} autoComplete="off" onChange={(e) => { setNote(e.currentTarget.value); sheet.setDirty(true); }} /> },
    { id: 'date', label: t('contacts.date'), value: date === today ? t('ui.date.today') : formatShortDate(date, today), icon: CalendarDays, field: <DateField value={date} today={today} quick onChange={(d) => d !== '' && setDate(d)} /> },
    ...(debtId !== null ? [] : [{ id: 'due', label: t('contacts.dueDate'), value: dueDate === null ? t('contacts.dueDate.none') : t('contacts.due.on', { date: formatShortDate(dueDate, today) }), icon: CalendarClock, field: <DateField value={dueDate ?? ''} today={today} min={date} future="ok" quick={false} onChange={(d) => setDue(d === '' ? null : d)} /> }]),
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
      {debt === undefined ? (
        <WhoLine contact={contact} side={side} {...(fixed === null ? { onChange: () => setWho(null) } : {})} />
      ) : (
        <List>
          <ListItem wrap title={debt.name} trailing={<AmountText minor={Math.max(debt.balanceMinor, 0)} currency={currency} neutral />} trailingMeta={sideWord(debt.side)} />
        </List>
      )}
    </MoneyForm>
  );
}
