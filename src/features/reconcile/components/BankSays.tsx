// Lo que dice el banco: el saldo y su fecha. Al empezar a mano y al corregirlo es el mismo formulario.
import { useState } from 'react';
import { MoneyInput } from '../../../app/data/MoneyInput';
import type { Direction, IsoDate, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { Button, ButtonGroup, DateField, Field, Sheet, SheetSave } from '../../../ui';
import { typedBalance } from '../logic/desk';
import type { Desk } from './useDesk';

export interface Says {
  /** Como se dice: en una tarjeta, lo que se debe, y en negativo lo que está a favor. */
  closing: Minor | null;
  date: IsoDate | '';
  /** El saldo con que empieza el archivo. Solo se corrige. */
  opening?: Minor | null;
}

/** Falta el saldo: se lleva allí. */
export const focusBalance = (form: HTMLFormElement): void => form.querySelector<HTMLElement>('[data-autofocus]')?.focus();

export interface BankSaysProps {
  card: boolean;
  says: Says;
  onChange: (says: Says) => void;
  today: IsoDate;
  min?: IsoDate | undefined;
  /** Se intentó seguir sin saldo. */
  asked: boolean;
  /** Lo que no aceptó el núcleo, dicho en palabras. */
  error?: string | null;
}

/**
 * El monto sin signo y, en cuanto hay cifra, hacia qué lado: «Tengo» o «Debo», como en la ficha de la cuenta. Una tarjeta
 * empieza debiendo.
 */
function Balance({ card, label, value, onChange, error, first }: { card: boolean; label?: string; value: Minor | null; onChange: (value: Minor | null) => void; error?: string | undefined; first?: boolean }) {
  const t = useT();
  const [against, setAgainst] = useState(() => (value ?? 0) < 0);
  const side: Direction = card !== against ? 'out' : 'in';
  const signed = (amount: Minor | null, minus: boolean): Minor | null => (amount === null ? null : minus ? -amount || 0 : amount);
  const name = label ?? t(card && !against ? 'reconciliation.start.owed' : 'reconciliation.start.balance');
  return (
    <div className="rec-says__amount">
      <Field label={name} error={error}>
        <MoneyInput
          signed
          value={value === null ? null : Math.abs(value)}
          {...(first === true ? { autoFocus: true, 'data-autofocus': '' } : {})}
          onChange={(amount, _ok, minus) => {
            // Un menos escrito es «al revés de lo normal»: en una tarjeta, a favor.
            if (minus) setAgainst(true);
            onChange(signed(amount, minus || against));
          }}
        />
      </Field>
      {value === null && !against ? null : (
        <ButtonGroup<Direction>
          fullWidth
          label={label === undefined ? t('accounts.opening.direction') : `${t('accounts.opening.direction')} (${label})`}
          value={side}
          onChange={(next) => {
            const flipped = (next === 'out') !== card;
            setAgainst(flipped);
            onChange(signed(value === null ? null : Math.abs(value), flipped));
          }}
          options={[
            { value: 'in', label: t('accounts.opening.positive') },
            { value: 'out', label: t('accounts.opening.negative') },
          ]}
        />
      )}
    </div>
  );
}

export function BankSays({ card, says, onChange, today, min, asked, error }: BankSaysProps) {
  const t = useT();
  return (
    <div className="rec-says">
      <Balance card={card} first value={says.closing} onChange={(closing) => onChange({ ...says, closing })} error={asked && says.closing === null ? t('reconciliation.start.noAmount') : undefined} />
      <Field label={t('reconciliation.start.date')} error={error ?? undefined}>
        <DateField value={says.date} today={today} max={today} min={min} onChange={(date) => onChange({ ...says, date })} />
      </Field>
      {says.opening === undefined ? null : <Balance card={card} label={t('reconciliation.start.opening')} value={says.opening} onChange={(opening) => onChange({ ...says, opening })} />}
    </div>
  );
}

/** Corregir lo que dice el banco, sin salir de la mesa. */
export function FixSheet({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const t = useT();
  const { card, today } = desk;
  const { closingMinor, openingMinor, throughDate, source } = desk.view.statement;
  const [says, setSays] = useState<Says>(() => ({ closing: typedBalance(closingMinor, card), date: throughDate, ...(source === 'manual' ? {} : { opening: openingMinor === null ? null : typedBalance(openingMinor, card) }) }));
  const [asked, setAsked] = useState(false);
  const save = (form: HTMLFormElement) => {
    setAsked(true);
    if (says.closing === null) return focusBalance(form);
    if (says.date === '') return;
    const closing = typedBalance(says.closing, card);
    const opening = says.opening === undefined ? undefined : says.opening === null ? null : typedBalance(says.opening, card);
    const next = { ...(closing === closingMinor ? {} : { closingMinor: closing }), ...(opening === undefined || opening === openingMinor ? {} : { openingMinor: opening }), ...(says.date === throughDate ? {} : { throughDate: says.date }) };
    if (Object.keys(next).length === 0) return onClose();
    void desk.update(next).then((ok) => ok && onClose());
  };
  return (
    <Sheet open onClose={onClose} title={t('reconciliation.start.title')} height="auto">
      <form
        className="rec-form"
        onSubmit={(e) => {
          e.preventDefault();
          save(e.currentTarget);
        }}
      >
        <BankSays card={card} says={says} onChange={setSays} today={today} asked={asked} />
        <SheetSave>
          <Button type="submit" variant="primary" size="lg" fullWidth loading={desk.busy === 'all'}>
            {t('reconciliation.start.save')}
          </Button>
        </SheetSave>
      </form>
    </Sheet>
  );
}
