import type { Currency, TransactionRow } from '../../../core';
import { useCategoryIn } from '../../../app/data/categories';
import { useAccounts } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import { formatShortDate } from '../../../i18n/format';
import { useT } from '../../../i18n';
import { List, MovementRow } from '../../../ui';
import { usePlace } from '../use';

/** Los últimos movimientos de alguien o de una deuda. Para verlos todos está Movimientos con su filtro. */
export function MoveList({ rows, currency, label }: { rows: readonly TransactionRow[]; currency: Currency; label: string }) {
  const t = useT();
  const today = useToday();
  const { go } = usePlace();
  const category = useCategoryIn();
  const accounts = useAccounts({ includeArchived: true }).data;
  return (
    <List label={label}>
      {rows.map((m) => (
        <MovementRow
          key={m.id}
          title={m.description === '' ? t(`ui.kind.${m.kind}`) : m.description}
          meta={[accounts?.find((a) => a.id === m.accountId)?.name]}
          kind={m.kind}
          category={category(m.values)}
          minor={m.amountMinor}
          currency={currency}
          voided={m.status === 'voided'}
          trailingMeta={formatShortDate(m.date, today)}
          onOpen={() => go(`movimientos/${m.id}`)}
        />
      ))}
    </List>
  );
}
