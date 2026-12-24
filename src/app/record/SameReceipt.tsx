// Los demás movimientos que van en la misma factura, en la ficha de cada uno, con cómo separarlos.
import type { Companion, Currency, Id } from '../../core';
import { useT } from '../../i18n';
import { formatDate } from '../../i18n/format';
import { AmountText, Button, DetailSection, List, ListItem } from '../../ui';
import { useCuadra } from '../data/CuadraProvider';
import { useWorkspaceId } from '../data/hooks';
import { queryDefs } from '../data/queryDefs';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useReversible } from '../data/useReversible';
import { hrefFor, hrefOf } from '../registry/links';
import { useGo } from '../registry/navigation';

export function SameReceipt({ transactionId, currency }: { transactionId: Id; currency: Currency }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const cuadra = useCuadra();
  const act = useReversible();
  const data = useCuadraQuery(queryDefs.companionsOf(ws, transactionId)).data;
  if (data == null) return null;
  const separate = (item: Companion, from: Element) => {
    // La fila se va con su botón: el foco pasa antes al título de la ficha, que se queda.
    from.closest('.ui-sheet, .inspector')?.querySelector<HTMLElement>('h1[tabindex], h2[tabindex]')?.focus({ preventScroll: true });
    void act(async () => {
      const key = (l: object) => JSON.stringify(Object.values(l));
      const before = (await cuadra.vouchers.get(data.voucherId)).links;
      const stays = new Set((await cuadra.vouchers.unlink(data.voucherId, item.target)).value.links.map(key));
      // Puede haberse ido más de uno: los que entraron juntos salen juntos.
      const gone = before.filter((l) => !stays.has(key(l))).map((l) =>
        l.transactionId !== null ? { transactionId: l.transactionId } : l.debtEntryId !== null ? { debtEntryId: l.debtEntryId } : { invoiceId: l.invoiceId! });
      return () => cuadra.vouchers.link(data.voucherId, gone);
    }, { key: 'taxes.toast.separated' });
  };
  return (
    <DetailSection title={t('taxes.same.title')}>
      <List label={t('taxes.same.title')}>
        {data.items.map((item) => {
          const path = hrefFor(item.ref, ws);
          return (
            <div role="listitem" key={'transactionId' in item.target ? item.ref.id : JSON.stringify(item.target)}>
              <ListItem
                title={item.label}
                meta={formatDate(item.date)}
                trailing={<AmountText minor={item.amountMinor} currency={currency} neutral />}
                href={hrefOf(path)}
                onOpen={() => go(path)}
                {...(data.closed ? {} : { control: <Button size="sm" aria-label={t('taxes.same.splitName', { name: item.label })} onClick={(e) => separate(item, e.currentTarget)}>{t('taxes.same.split')}</Button> })}
              />
            </div>
          );
        })}
      </List>
    </DetailSection>
  );
}
