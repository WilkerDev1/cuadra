// Lo que dice el banco: el saldo y su fecha. Al empezar a mano y al corregirlo es el mismo formulario.
import { useState } from 'react';
import { MoneyInput } from '../../../app/data/MoneyInput';
import type { IsoDate, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { Button, DateField, Field, Sheet, SheetSave } from '../../../ui';
import { typedBalance } from '../logic/desk';
import type { Desk } from './useDesk';

export interface Says {
  /** Tal como se escribe: en una tarjeta, lo que se debe. */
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

export function BankSays({ card, says, onChange, today, min, asked, error }: BankSaysProps) {
  const t = useT();
  return (
    <div className="rec-says">
      <Field label={t(card ? 'reconciliation.start.owed' : 'reconciliation.start.balance')} error={asked && says.closing === null ? t('reconciliation.start.noAmount') : undefined}>
        <MoneyInput value={says.closing} autoFocus data-autofocus="" onChange={(closing) => onChange({ ...says, closing })} />
      </Field>
      <Field label={t('reconciliation.start.date')} error={error ?? undefined}>
        <DateField value={says.date} today={today} max={today} min={min} onChange={(date) => onChange({ ...says, date })} />
      </Field>
      {says.opening === undefined ? null : (
        <Field label={t('reconciliation.start.opening')}>
          <MoneyInput value={says.opening} onChange={(opening) => onChange({ ...says, opening })} />
        </Field>
      )}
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
