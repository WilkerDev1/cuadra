import { Plus } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useCurrency } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Button, EmptyState, List, ListItem, Skeleton } from '../../../ui';
import { booksDefs, useBook, type Range } from '../data';
import { Failed, Frame } from './Frame';

/** Los asientos hechos a mano en el periodo. Los anulados siguen a la vista. */
export function Adjustments({ range }: { range: Range }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const query = useBook(booksDefs.adjustments(ws, range));
  const add = (
    <Button variant="filled" icon={Plus} onClick={() => go(resolveTo('workspace', 'asientos/nuevo', ws))}>
      {t('books.adjust.new')}
    </Button>
  );
  const rows = query.data;
  return (
    <Frame book="adjustments" action={rows === undefined || rows.length === 0 ? null : add}>
      {query.isError ? (
        <Failed retry={() => void query.refetch()} />
      ) : rows === undefined ? (
        <Skeleton rows={4} />
      ) : rows.length === 0 ? (
        <EmptyState message={t('books.adjust.empty')} action={add} />
      ) : (
        <List label={t('books.name.adjustments')}>
          {rows.map((a) => {
            const href = hrefFor({ type: 'journal', id: a.id }, ws);
            return (
              <ListItem
                key={a.id}
                title={a.memo}
                meta={t('books.adjust.meta', { number: a.number, date: formatDate(a.date) })}
                trailing={<AmountText minor={a.totalMinor} currency={currency} neutral voided={a.voidedAt !== null} />}
                voided={a.voidedAt !== null}
                href={hrefOf(href)}
                onOpen={() => go(href)}
              />
            );
          })}
        </List>
      )}
    </Frame>
  );
}
