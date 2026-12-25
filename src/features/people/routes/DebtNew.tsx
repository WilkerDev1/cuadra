// Una deuda nueva: un préstamo que te hicieron, uno que hiciste o algo que quedó pendiente. Fiar tiene su propio camino.
import { useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useAccounts, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useAskedFor, useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { isOpenAccount, type DebtSide, type Id, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { Button, ButtonGroup, DateField, Field, FieldGroup, Input, Select, SheetSave } from '../../../ui';
import { PersonPick } from '../components/PersonPick';
import { usePlace } from '../use';
import '../people.css';

type Wrong = 'who' | 'amount';

export function Component() {
  return <DebtNew key={useAskedFor()} />;
}

function DebtNew() {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const sheet = useSheet();
  const { go } = usePlace();
  const [params] = useSearchParams();
  const accounts = (useAccounts().data ?? []).filter((a) => isOpenAccount(a));
  // «Me deben» de entrada; «Debo» solo cuando se llega desde lo que debes.
  const [side, setSide] = useState<DebtSide>(params.get('lado') === 'owe' ? 'owe' : 'owed');
  const [who, setWho] = useState<Id | null>(params.get('persona'));
  const [what, setWhat] = useState(params.get('que') ?? '');
  const [amount, setAmount] = useState<Minor | null>(null);
  const [accountId, setAccount] = useState<Id | ''>('');
  const [date, setDate] = useState(today);
  const [due, setDue] = useState('');
  const [wrong, setWrong] = useState<Wrong[]>([]);
  const amountField = useRef<HTMLInputElement>(null);
  // Al abrir se escribe en el primer hueco que falta: el nombre, o el monto si ya se sabe de quién o de qué es.
  const [known] = useState(() => who !== null || what !== '');
  const money = useMoneyFormat();
  const person = useCuadraQuery({ ...queryDefs.contact(ws, who ?? ''), enabled: who !== null }).data;
  /** Lo que ya hay pendiente con quien se eligió, de un lado y del otro. */
  const already = who === null || person === undefined ? [] : [
    ...(person.owedMinor > 0 ? [t('contacts.owes', { amount: money(person.owedMinor) })] : []),
    ...(person.oweMinor > 0 ? [t('contacts.owe.amount', { amount: money(person.oweMinor) })] : []),
  ];
  const touched = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    sheet.setDirty(true);
  };
  const create = useCuadraMutation(
    (c) =>
      c.debts.create({
        workspaceId: ws, side, contactId: who,
        ...(what.trim() === '' ? {} : { name: what.trim() }),
        ...(due === '' ? {} : { dueDate: due }),
        initial: accountId === '' ? { amountMinor: amount!, date } : { amountMinor: amount!, date, accountId },
      }),
    { successToast: (d) => ({ key: 'debts.toast.created', params: { name: d.name } }) },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const bad: Wrong[] = [];
    if (who === null && what.trim() === '') bad.push('who');
    if (amount === null || amount <= 0) bad.push('amount');
    setWrong(bad);
    if (bad[0] === 'who') document.getElementById('debt-who')?.focus();
    else if (bad[0] === 'amount') amountField.current?.focus();
    if (bad.length > 0) return;
    create.mutate(undefined, {
      onSuccess: (r) => {
        sheet.setDirty(false);
        go(`deudas/${r.value.id}${params.get('plazos') === null ? '' : '/plazos'}`, true);
      },
    });
  };
  return (
    <form className="ppl-form" noValidate onSubmit={submit}>
      <ButtonGroup label={t('debts.side')} options={[{ value: 'owed', label: t('debts.side.owed') }, { value: 'owe', label: t('debts.side.owe') }]} value={side} onChange={touched(setSide)} fullWidth />
      <FieldGroup>
        <Field id="debt-who" label={t('contacts.who')} {...(wrong.includes('who') ? { error: t('debts.who.missing') } : already.length === 0 ? {} : { help: already.join(' · ') })}>
          <PersonPick autoFocus={!known} side={side} value={who} onChange={(id) => { touched(setWho)(id); setWrong(wrong.filter((w) => w !== 'who')); }} onClear={() => setWho(null)} />
        </Field>
        <Field label={t('debts.what')}>
          <Input value={what} maxLength={120} autoComplete="off" placeholder={t('debts.what.placeholder')} onChange={(e) => touched(setWhat)(e.currentTarget.value)} />
        </Field>
        <Field lead label={t('contacts.amount')} {...(wrong.includes('amount') ? { error: t('contacts.amount.missing') } : {})}>
          <MoneyInput ref={amountField} autoFocus={known} value={amount} onChange={(m) => { touched(setAmount)(m); setWrong(wrong.filter((w) => w !== 'amount')); }} />
        </Field>
        <Field label={t(side === 'owe' ? 'debts.moved.in' : 'debts.moved.out')}>
          <Select value={accountId} onChange={touched(setAccount)} options={[{ value: '', label: t('debts.moved.none') }, ...accounts.map((a) => ({ value: a.id, label: a.name }))]} />
        </Field>
        <Field label={t('contacts.date')} half>
          <DateField value={date} today={today} posting onChange={(d) => d !== '' && touched(setDate)(d)} />
        </Field>
        <Field label={t('contacts.dueDate')} half>
          <DateField value={due} today={today} min={date} future="ok" clearable onChange={touched(setDue)} />
        </Field>
      </FieldGroup>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={create.isPending}>{t('debts.create')}</Button>
      </SheetSave>
    </form>
  );
}
