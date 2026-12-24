// Lo que dice el banco: el saldo y su fecha. Es el mismo formulario al empezar a conciliar, al corregirlo y al traer un
// archivo que no trae saldo.
import { useState } from 'react';
import type { Direction, IsoDate, Minor } from '../../core';
import { useT } from '../../i18n';
import { ButtonGroup, DateField, Field } from '../../ui';
import { MoneyInput } from './MoneyInput';
import './bankSays.css';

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
    <div className="bank-says__amount">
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
    <div className="bank-says">
      <Balance card={card} first value={says.closing} onChange={(closing) => onChange({ ...says, closing })} error={asked && says.closing === null ? t('reconciliation.start.noAmount') : undefined} />
      <Field label={t('reconciliation.start.date')} error={error ?? undefined}>
        <DateField value={says.date} today={today} max={today} min={min} onChange={(date) => onChange({ ...says, date })} />
      </Field>
      {says.opening === undefined ? null : <Balance card={card} label={t('reconciliation.start.opening')} value={says.opening} onChange={(opening) => onChange({ ...says, opening })} />}
    </div>
  );
}
