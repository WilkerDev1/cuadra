import type { ContactSummary, DebtSide } from '../../../core';
import { useMoneyFormat } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { Button, List, ListItem } from '../../../ui';
import { limitState } from '../logic/people';

/** Con quién y cuánto lleva: lo que hay que saber antes de fiarle más. */
export function WhoLine({ contact, side, onChange }: { contact: ContactSummary | undefined; side: DebtSide; onChange?: () => void }) {
  const t = useT();
  const money = useMoneyFormat();
  const pending = contact === undefined ? 0 : side === 'owed' ? contact.owedMinor : contact.oweMinor;
  const limit = contact === undefined || side === 'owe' ? null : limitState(contact);
  const meta = [pending === 0 ? t(side === 'owed' ? 'contacts.owes.nothing' : 'contacts.owe.nothing') : t(side === 'owed' ? 'contacts.owes' : 'contacts.owe.amount', { amount: money(pending) }), limit === null ? null : t('contacts.limit.of', { amount: money(limit.limitMinor) })];
  return (
    <List>
      <ListItem
        wrap
        title={contact?.name ?? '…'}
        meta={contact === undefined ? undefined : meta.filter((x) => x !== null).join(' · ')}
        {...(onChange === undefined ? {} : { control: <Button size="sm" variant="ghost" onClick={onChange}>{t('contacts.change')}</Button> })}
      />
    </List>
  );
}
