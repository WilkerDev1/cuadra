// Lo ya resuelto, plegado en una línea cada cosa: se abre para mirar o para soltar una pareja.
import { Undo2, Unlink } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { StatementLineView } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Disclosure, IconButton, KindBadge, ListItem, LongList, normalizeForSearch, type ListItemProps } from '../../../ui';
import { setAside } from '../logic/desk';
import { BookRow } from './BookRow';
import type { Desk } from './useDesk';
import { useRowName } from './useRowName';

export function Folds({ desk, editable }: { desk: Desk; editable: boolean }) {
  const t = useT();
  const { view: v, kept } = desk;
  const matched = v.lines.filter((l) => l.state === 'matched');
  const ignored = v.lines.filter((l) => l.state === 'ignored');
  const marked = setAside(v, kept);
  if (matched.length + ignored.length + marked.length === 0) return null;
  return (
    <div className="rec-folds">
      {matched.length === 0 ? null : (
        <Disclosure label={t('reconciliation.fold.matched', { count: matched.length })}>
          <LongList items={matched} keyOf={(l) => l.id} label={t('reconciliation.fold.matched', { count: matched.length })}>
            {(line, place) => <PairRow desk={desk} line={line} editable={editable} place={place} />}
          </LongList>
        </Disclosure>
      )}
      {marked.length === 0 ? null : (
        <Disclosure label={t('reconciliation.fold.marked', { count: marked.length })}>
          <LongList items={marked} keyOf={(m) => m.id} label={t('reconciliation.fold.marked', { count: marked.length })}>
            {(movement, place) => <BookRow desk={desk} movement={movement} checked editable={editable} place={place} />}
          </LongList>
        </Disclosure>
      )}
      {ignored.length === 0 ? null : (
        <div id="rec-ignored">
          <Disclosure label={t('reconciliation.fold.ignored', { count: ignored.length })}>
            <LongList items={ignored} keyOf={(l) => l.id} label={t('reconciliation.fold.ignored', { count: ignored.length })}>
              {(line, place) => <OutRow desk={desk} line={line} editable={editable} place={place} />}
            </LongList>
          </Disclosure>
        </div>
      )}
    </div>
  );
}

interface RowProps {
  desk: Desk;
  line: StatementLineView;
  editable: boolean;
  place: ListItemProps['place'];
}

/** Una línea con su pareja, nombrada en la misma fila. */
export function PairRow({ desk, line, editable, place }: RowProps) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const name = useRowName(desk.today)(line.description, line.date, line.amountMinor);
  const pair = line.movements.filter((m) => !m.voided);
  const first = pair[0];
  const to = first === undefined ? null : hrefFor({ type: 'movement', id: first.id }, ws);
  const names = pair.map((m) => m.description).filter((n) => normalizeForSearch(n) !== normalizeForSearch(line.description));
  // Anotado después de la fecha de la conciliación (con ese día ya cerrado): a esa fecha el libro aún no lo tenía.
  const later = first !== undefined && first.date > desk.view.statement.throughDate ? [t('reconciliation.row.later', { date: formatShortDate(first.date, desk.today) })] : [];
  return (
    <ListItem
      title={line.description}
      lead={<KindBadge kind={first?.kind === 'transfer' ? 'transfer' : line.amountMinor < 0 ? 'expense' : 'income'} iconOnly size="mark" />}
      meta={[formatShortDate(line.date, desk.today), ...names, ...later].join(' · ')}
      trailing={<AmountText minor={line.amountMinor} currency={currency} kind={line.amountMinor < 0 ? 'expense' : 'income'} />}
      {...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to) })}
      wrap
      {...(place === undefined ? {} : { place })}
      {...(editable ? { control: <IconButton icon={Unlink} label={`${t('reconciliation.do.release')}: ${name}`} onClick={() => void desk.release(line)} /> } : {})}
    />
  );
}

/** Una línea que se dejó fuera, con el porqué. */
export function OutRow({ desk, line, editable, place }: RowProps) {
  const t = useT();
  const currency = useCurrency();
  const name = useRowName(desk.today)(line.description, line.date, line.amountMinor);
  return (
    <ListItem
      title={line.description}
      lead={<KindBadge kind={line.amountMinor < 0 ? 'expense' : 'income'} iconOnly size="mark" />}
      meta={[formatShortDate(line.date, desk.today), line.ignoredReason].filter(Boolean).join(' · ')}
      trailing={<AmountText minor={line.amountMinor} currency={currency} kind={line.amountMinor < 0 ? 'expense' : 'income'} />}
      wrap
      {...(place === undefined ? {} : { place })}
      {...(editable ? { control: <IconButton icon={Undo2} label={`${t('reconciliation.do.bringBack')}: ${name}`} onClick={() => void desk.bringBack(line)} /> } : {})}
    />
  );
}
