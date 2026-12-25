// Crear o editar una cuenta: nombre, tipo y el saldo con el que empezó.
import { useState, type FormEvent } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { accountTypeFromName } from '../../../app/data/accountType';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useCurrency, useTransaction, useWorkspaceId } from '../../../app/data/hooks';
import { groupedText, MoneyInput } from '../../../app/data/MoneyInput';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { bornOf, useProposed, type Proposed } from '../../../app/proposals/useProposed';
import { entityPath } from '../../../app/registry/entities';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import type { AccountType, AccountWithBalance, Direction, IsoDate, Lock, Minor, Transaction } from '../../../core';
import { useT } from '../../../i18n';
import { amountExample } from '../../../i18n/format';
import { ACCOUNT_ICON, Banner, Button, ButtonGroup, ctrlEnterSaves, DateField, Field, FieldAction, FieldGroup, Input, SheetSave, Shelf, Skeleton } from '../../../ui';
import { TYPE_ORDER } from '../logic/accounts';
import '../accounts.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { accountId } = useParams();
  const accounts = useAccounts({ includeArchived: true });
  const account = accounts.data?.find((a) => a.id === accountId);
  const openingId = account?.openingTransactionId ?? null;
  const opening = useTransaction(openingId).data;
  const locks = useCuadraQuery({ ...queryDefs.relations(ws, { type: 'movement', id: openingId ?? '' }), enabled: openingId !== null }).data?.locks;
  // «Cambiar» en una propuesta: llega con lo propuesto puesto.
  const { pending, proposed, onSaved } = useProposed();
  if (pending) return <Skeleton rows={4} />;
  if (accountId === undefined) return <Form sent={sentOf(proposed)} onSent={onSaved} />;
  if (accounts.isPending || (openingId !== null && (opening === undefined || locks === undefined))) return <Skeleton rows={4} />;
  if (account === undefined) return <Banner tone="info">{t('accounts.page.missing')}</Banner>;
  return <Form key={account.id} account={account} opening={opening?.status === 'active' ? opening : undefined} lock={locks?.find((l) => l.op === 'amount' || l.op === 'date')} sent={sentOf(proposed, account)} onSent={onSaved} />;
}

type Sent = Partial<{ name: string; type: AccountType; amount: Minor; direction: Direction; date: IsoDate }>;

/** Lo que propone una IA para esta cuenta: la nueva entera, o lo que cambia de la que ya está. */
function sentOf(p: Proposed | null, account?: AccountWithBalance): Sent {
  if (p === null) return {};
  const born = bornOf<{ name: string; type: AccountType; opening: Draft['opening'] }>(p, /^audit\.account\.create$/)?.born;
  if (born !== undefined) return { name: born.name, type: born.type, ...(born.opening === null ? {} : { amount: born.opening.amountMinor, direction: born.opening.direction, date: born.opening.date }) };
  if (account === undefined) return {};
  // Una cuenta que aún no tenía saldo inicial: el que se propone ponerle.
  const first = bornOf<{ amountMinor: Minor; direction: Direction; date: IsoDate }>(p, /^audit\.opening\.create$/)?.born;
  if (first !== undefined) return { amount: first.amountMinor, direction: first.direction, date: first.date };
  const opening = account.openingTransactionId;
  const changed = {
    name: p.changeOf(account.id, 'name'),
    type: p.changeOf(account.id, 'type'),
    ...(opening === null ? {} : { amount: p.changeOf(opening, 'amount_minor'), direction: p.changeOf(opening, 'direction'), date: p.changeOf(opening, 'date') }),
  };
  return Object.fromEntries(Object.entries(changed).filter(([, v]) => v !== undefined)) as Sent;
}

interface Draft {
  name: string;
  type: AccountType;
  opening: { amountMinor: number; direction: Direction; date: IsoDate } | null;
}

function Form({ account, opening, lock, sent, onSent }: { account?: AccountWithBalance; opening?: Transaction | undefined; lock?: Lock | undefined; sent: Sent; onSent: () => void }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const today = useToday();
  const currency = useCurrency();
  // Desde una pieza de Cuentas llega con la clase (y a veces el nombre) ya puestos.
  const [asked] = useSearchParams();
  const [name, setName] = useState(sent.name ?? account?.name ?? asked.get('nombre') ?? '');
  const [picked, setType] = useState<AccountType | null>(sent.type ?? account?.type ?? TYPE_ORDER.find((x) => x === asked.get('tipo')) ?? null);
  const type = picked ?? accountTypeFromName(name);
  // `ok: false`: hay algo escrito que no es un monto.
  const [money, setMoney] = useState<{ minor: Minor | null; ok: boolean }>({ minor: sent.amount ?? opening?.amountMinor ?? null, ok: true });
  const written = money.minor !== null || !money.ok;
  const [side, setDirection] = useState<Direction | null>(sent.direction ?? opening?.direction ?? null);
  const direction = side ?? (type === 'card' ? 'out' : 'in');
  const [date, setDate] = useState(sent.date ?? opening?.date ?? today);
  const [error, setError] = useState<{ field: 'name' | 'amount' | 'form'; message: string } | null>(null);

  const create = useCuadraMutation(
    (c, d: Draft) => c.accounts.create({ workspaceId: ws, name: d.name, type: d.type, ...(d.opening === null ? {} : { opening: d.opening }) }),
    { successToast: (a) => ({ key: 'accounts.toast.created', params: { name: a.name } }), errorToast: false },
  );
  const update = useCuadraMutation(
    async (c, d: Draft) => {
      const saved = await c.accounts.update(account!.id, { name: d.name, type: d.type });
      if (d.opening !== null) await c.transactions.setOpening(account!.id, d.opening);
      return saved;
    },
    {
      successToast: 'accounts.toast.saved',
      undo: async (c) => {
        await c.accounts.update(account!.id, { name: account!.name, type: account!.type });
        if (opening !== undefined) await c.transactions.setOpening(account!.id, { amountMinor: opening.amountMinor, direction: opening.direction, date: opening.date });
      },
      errorToast: false,
    },
  );

  const blocker = lock?.ref?.type === 'statement' ? entityPath(ws, 'reconciliation', lock.ref.id) : lock?.ref?.type === 'closing' ? entityPath(ws, 'closing', lock.ref.id) : null;
  const touched = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    sheet.setDirty(true);
  };
  const fail = (field: 'name' | 'amount' | 'form', message: string) => {
    setError({ field, message });
    document.getElementById(`acc-${field}`)?.focus();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (name.trim() === '') return fail('name', t('errors.name_required'));
    let next: Draft['opening'] = null;
    if (lock === undefined && (written || opening !== undefined)) {
      if (!money.ok) return fail('amount', t('accounts.error.not_a_number', { example: amountExample(currency.minorDigits) }));
      // Vaciarlo es decir que empezó en cero.
      const amountMinor = money.minor ?? 0;
      const same = opening === undefined ? amountMinor === 0 : amountMinor === opening.amountMinor && direction === opening.direction && date === opening.date;
      if (!same) next = { amountMinor, direction, date };
    }
    const draft = { name: name.trim(), type, opening: next };
    const onError = (err: unknown) => fail('form', errorMessage(err, t));
    if (account === undefined) {
      create.mutate(draft, { onError, onSuccess: (r) => { onSent(); sheet.setDirty(false); go(`/e/${ws}/cuentas/${r.value.id}`, { replace: true }); } });
    } else {
      update.mutate(draft, { onError, onSuccess: () => { onSent(); sheet.setDirty(false); sheet.back(); } });
    }
  };

  return (
    <form className="acc-form" onSubmit={submit} onKeyDown={ctrlEnterSaves} noValidate>
      {error?.field === 'form' ? (
        <div id="acc-form" tabIndex={-1}>
          <Banner tone="error">{error.message}</Banner>
        </div>
      ) : null}
      <FieldGroup>
        <Field id="acc-name" lead label={t('accounts.field.name')} error={error?.field === 'name' ? error.message : undefined}>
          <Input value={name} maxLength={60} placeholder={t('accounts.field.namePlaceholder')} autoComplete="off" autoFocus={account === undefined} enterKeyHint="next" onChange={(e) => touched(setName)(e.currentTarget.value)} />
        </Field>
        {/* Sin `onClear`: una cuenta siempre es de algún tipo, y tocar el marcado no lo cambia. */}
        <Shelf
          shape="row"
          label={t('accounts.field.type')}
          items={TYPE_ORDER.map((value) => {
            const Icon = ACCOUNT_ICON[value];
            return { value, label: t(`accounts.type.${value}`), mark: <Icon aria-hidden="true" /> };
          })}
          value={type}
          onChange={(v) => touched(setType)(v as AccountType)}
        />
        {lock !== undefined ? (
          <Field
            label={t('accounts.opening.amount')}
            lock={t(lock.code === 'period_closed' ? 'accounts.opening.lockedClosing' : 'accounts.opening.lockedStatement')}
            aside={blocker === null ? undefined : <FieldAction onClick={() => go(blocker)}>{t('accounts.opening.lockedOpen')}</FieldAction>}
          >
            <Input value={groupedText(opening?.amountMinor ?? null, currency)} inputMode="decimal" prefix={currency.symbol ?? currency.code} />
          </Field>
        ) : (
          <>
            <Field
              id="acc-amount"
              label={t(account !== undefined ? 'accounts.opening.amount' : direction === 'out' ? 'accounts.opening.owed' : 'accounts.opening.now')}
              aside={account === undefined ? t('accounts.opening.optional') : undefined}
              error={error?.field === 'amount' ? error.message : undefined}
            >
              {/* Un menos delante, escrito o pegado, es que se debe: el monto va en positivo y el sentido abajo. */}
              <MoneyInput value={money.minor} onChange={(minor, ok) => touched(setMoney)({ minor, ok })} onInput={(e) => /^\s*[-−(]/.test(e.currentTarget.value) && setDirection('out')} enterKeyHint="done" />
            </Field>
            {written ? (
              <>
                <Field label={t('accounts.opening.direction')}>
                  <ButtonGroup<Direction>
                    fullWidth
                    label={t('accounts.opening.direction')}
                    value={direction}
                    onChange={touched(setDirection)}
                    options={[
                      { value: 'in', label: t('accounts.opening.positive') },
                      { value: 'out', label: t('accounts.opening.negative') },
                    ]}
                  />
                </Field>
                <Field label={t('accounts.opening.date')}>
                  {/* Borrada a mano se queda la que había: sin fecha, el nombre se guardaba y el saldo no. */}
                  <DateField value={date} today={today} onChange={(d) => d !== '' && touched(setDate)(d)} />
                </Field>
              </>
            ) : null}
          </>
        )}
      </FieldGroup>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={create.isPending || update.isPending}>
          {t(account === undefined ? 'accounts.form.create' : 'accounts.form.save')}
        </Button>
      </SheetSave>
    </form>
  );
}
