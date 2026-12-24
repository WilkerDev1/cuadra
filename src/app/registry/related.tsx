import type { Currency, Id, IsoDate, Minor } from '../../core';
import { useT } from '../../i18n';
import { formatDate } from '../../i18n/format';
import { AmountText, DetailSection, List, ListItem } from '../../ui';
import { entityIcon, entityPath, type EntityKind } from './entities';
import { hrefOf } from './links';
import { useGo } from './navigation';

/** Lo mismo que devuelve `RelatedService.of(kind, id)`. */
export interface RelatedItem {
  kind: EntityKind;
  id: Id;
  /** Su nombre propio: «Pago de la luz», «Distribuidora Norte». */
  label: string;
  /** Con signo si es un movimiento; en lo demás no se colorea. */
  amountMinor?: Minor;
  date?: IsoDate;
  /** Ya traducido: «Pagada», «Vence el 30 dic». */
  state?: string;
}

export interface RelatedProps {
  wsId: Id;
  items: readonly RelatedItem[];
  currency: Currency;
}

/** El estado primero: es lo que se busca y lo último que se debe cortar. Qué es ya lo dice el icono; con letra, si no hay más. */
export function relatedMeta(item: RelatedItem, t: ReturnType<typeof useT>): string {
  const facts = [item.state, item.date === undefined ? undefined : formatDate(item.date)].filter((x) => x !== undefined && x !== '');
  return (facts.length > 0 ? facts : [t(`common.entity.${item.kind}`)]).join(' · ');
}

/** Lo que tiene que ver con lo que se está mirando, igual en toda ficha. Sin nada, no se enseña. */
export function Related({ wsId, items, currency }: RelatedProps) {
  const t = useT();
  const go = useGo();
  if (items.length === 0) return null;
  return (
    <DetailSection title={t('common.related.title')}>
      <List label={t('common.related.title')}>
        {items.map((item) => {
          const path = entityPath(wsId, item.kind, item.id);
          return (
            <div role="listitem" key={`${item.kind}:${item.id}`} className="ui-related">
              <ListItem
                wrap
                icon={entityIcon(item.kind)}
                title={item.label}
                meta={relatedMeta(item, t)}
                {...(item.amountMinor === undefined
                  ? {}
                  : { trailing: <AmountText minor={Math.abs(item.amountMinor)} {...(item.kind === 'transaction' ? { kind: item.amountMinor < 0 ? 'expense' : 'income' } : {})} currency={currency} /> })}
                {...(path === null ? {} : { href: hrefOf(path), onOpen: () => go(path), chevron: true })}
              />
            </div>
          );
        })}
      </List>
    </DetailSection>
  );
}
