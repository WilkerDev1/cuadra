import { useState } from 'react';
import { typedBalance } from '../../../app/data/bankBalance';
import { BankSays, focusBalance, type Says } from '../../../app/data/BankSays';
import { useT } from '../../../i18n';
import { Button, Sheet, SheetSave } from '../../../ui';
import type { Desk } from './useDesk';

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
