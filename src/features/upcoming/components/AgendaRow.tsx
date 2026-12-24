// Una cosa de la agenda: su cara, qué es, de dónde sale y cuánto, con su respuesta en la propia fila.
import { useState } from 'react';
import { X } from 'lucide-react';
import { useLinkNoted } from '../../../app/data/answers';
import { itemPath } from '../../../app/data/agendaPath';
import { blockText } from '../../../app/data/blockText';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { ForecastItem, NotedDate, ScheduleAgendaItem } from '../../../core';
import { useT } from '../../../i18n';
import { Button, cx, IconButton, ListItem } from '../../../ui';
import { blockOf, refOf } from '../logic/agenda';
import { useReply } from './answer';
import { ItemAmount } from './ItemAmount';
import { useItemMark } from './ItemMark';
import { useWords } from './words';

const SOURCE: Partial<Record<ScheduleAgendaItem['source'], string>> = { card: 'upcoming.source.card', bonus: 'upcoming.source.bonus', transaction: 'upcoming.source.transaction', invoice: 'upcoming.source.invoice' };

/** De dónde sale o a quién toca: lo que no dice ya el nombre. */
export function useFrom(): (item: ForecastItem) => string | undefined {
  const t = useT();
  const accounts = useAccounts({ includeArchived: true }).data;
  return (item) => {
    const said = SOURCE[item.source];
    if (said !== undefined) return t(said, { n: item.invoice?.number ?? '' });
    if (item.source === 'debt') return t(item.kind === 'income' ? 'contacts.side.owed' : 'contacts.side.owe');
    // De lo que se mueve entre cuentas, a dónde va; el dinero de un san no está en ninguna que se vea.
    const id = item.kind === 'transfer' && item.san !== true ? item.toAccountId : item.san === true && item.netMinor > 0 ? item.toAccountId : item.accountId;
    return accounts?.find((a) => a.id === id)?.name;
  };
}

export interface AgendaRowProps {
  item: ForecastItem;
  /** Un movimiento ya anotado que parece ser este. */
  noted?: NotedDate | undefined;
  /** Con su ficha abierta al lado. */
  selected?: boolean;
  /** Dice también cuándo: donde ningún rótulo lo dice. */
  dated?: boolean;
  /** Con su respuesta en la fila. Lo de dentro de semanas la tiene en su ficha: ahí un botón por fila estorba. */
  answers?: boolean;
}

export function AgendaRow({ item, noted, selected = false, dated = false, answers = true }: AgendaRowProps) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const mark = useItemMark();
  const from = useFrom();
  const link = useLinkNoted();
  const reply = useReply(item);
  const [other, setOther] = useState(false);
  const path = itemPath(item, ws);
  const block = blockOf(item);
  const same = other ? undefined : noted;
  const facts = [dated ? words.short(item.date) : undefined, from(item)].filter((x) => x !== undefined && x !== '');
  const meta =
    block !== null ? <span className="ui-row__cell" data-tone="warn">{blockText(t, block)}</span>
    : same !== undefined ? <span className="ui-row__cell">{t('upcoming.noted', { amount: words.money(same.transaction.amountMinor), date: words.short(same.transaction.date) })}</span>
    : facts.length === 0 ? undefined : <span className="ui-row__cell">{facts.join(' · ')}</span>;

  const control =
    !answers ? undefined
    : same !== undefined ? (
      <span className="up-answer">
        <Button size="sm" variant="secondary" loading={link.isPending} onClick={() => link.mutate({ ...refOf(item), transactionId: same.transaction.id })} aria-label={t('upcoming.noted.yes', { name: item.description })}>
          {t('upcoming.ideas.yes')}
        </Button>
        <IconButton size="sm" icon={X} label={t('upcoming.noted.no', { name: item.description })} onClick={() => setOther(true)} />
      </span>
    ) : reply === null ? undefined : (
      <Button size="sm" variant="secondary" loading={reply.busy} onClick={reply.run} aria-label={reply.name}>{reply.word}</Button>
    );

  return (
    <ListItem
      rowId={item.key}
      className={cx('ui-row-swipe--wide', 'ui-row-swipe--c1', meta === undefined && 'ui-row-swipe--bare')}
      stacked
      wrap
      lead={mark(item)}
      title={item.description}
      meta={meta ?? <span className="ui-row__cell" data-empty="" />}
      trailing={<ItemAmount item={item} />}
      selected={selected}
      {...(control === undefined ? {} : { control })}
      {...(path === null ? {} : { href: hrefOf(path), onOpen: () => go(path) })}
    />
  );
}
