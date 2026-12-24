// Un movimiento del libro que el banco pasó o no: la casilla lo marca, y tocar la fila también. La flecha abre su ficha.
import { ChevronRight } from 'lucide-react';
import { memo } from 'react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { StatementMovement } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { IconButton, MovementRow, type ListItemProps } from '../../../ui';
import type { Desk } from './useDesk';
import { useRowName } from './useRowName';

export interface BookRowProps {
  desk: Desk;
  movement: StatementMovement;
  checked: boolean;
  editable: boolean;
  /** Marcarlo (o quitarle la marca) deja la diferencia en cero. */
  solves?: boolean;
  place?: ListItemProps['place'];
}

/** Solo se repinta la fila que cambia. */
const same = (a: BookRowProps, b: BookRowProps): boolean =>
  a.movement === b.movement && a.checked === b.checked && a.editable === b.editable && a.solves === b.solves && a.place === b.place && a.desk.today === b.desk.today;

export const BookRow = memo(function BookRow({ desk, movement: m, checked, editable, solves = false, place }: BookRowProps) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const name = useRowName(desk.today)(m.description, m.date, m.amountMinor);
  const open = () => go(hrefFor({ type: 'movement', id: m.id }, ws));
  const toggle = () => void desk.mark(m.id, !checked);
  return (
    <MovementRow
      rowId={m.id}
      title={m.description}
      name={name}
      meta={[formatShortDate(m.date, desk.today), solves ? t('reconciliation.hint.here') : null]}
      kind={m.kind === 'transfer' || m.kind === 'opening' ? m.kind : m.amountMinor < 0 ? 'expense' : 'income'}
      minor={Math.abs(m.amountMinor)}
      currency={currency}
      wrap
      {...(place === undefined ? {} : { place })}
      {...(solves ? { className: 'rec-book rec-solves' } : { className: 'rec-book' })}
      {...(editable
        ? {
            mark: { checked, picking: true, onToggle: toggle },
            onOpen: toggle,
            control: <IconButton icon={ChevronRight} label={t('reconciliation.book.open', { name })} onClick={open} />,
          }
        : { onOpen: open })}
    />
  );
}, same);
