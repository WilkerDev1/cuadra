// La lista en pantallas estrechas: filas por día, con su neto en una cabecera que se queda arriba.
import type { RefObject } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Id, TransactionRow } from '../../../core';
import { hrefOf } from '../../../app/registry/links';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import { useTokenPx, useVirtualDays } from '../../../app/state/useVirtualDays';
import { useT } from '../../../i18n';
import { formatDayTitle } from '../../../i18n/format';
import { AmountText, IconButton, ListItem, MovementRow, cx } from '../../../ui';
import { placeOf, type DayItem, type RowItem } from '../logic/days';
import type { LedgerListProps } from './LedgerView';
import { categoryIn } from '../../../app/data/categories';
import { categoryOf, useRowActions, useRowText } from './rowParts';

export function DayTotal({ day, currency }: { day: DayItem; currency: LedgerListProps['ctx']['currency'] }) {
  // Un día con solo transferencias o saldos iniciales no tiene neto que mostrar.
  if (day.inMinor === 0 && day.outMinor === 0) return null;
  return <AmountText minor={Math.abs(day.netMinor)} kind={day.netMinor < 0 ? 'expense' : 'income'} neutral currency={currency} />;
}

/** Desplegar una compra dividida en su sitio. */
export function PartsToggle({ item, open, onToggle }: { item: RowItem; open: boolean; onToggle: (id: Id) => void }) {
  const t = useT();
  return (
    <IconButton
      className="lg-parts"
      icon={ChevronDown}
      label={t('ledger.parts.show', { n: item.parts?.length ?? 0 })}
      aria-expanded={open}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(item.row.id);
      }}
    />
  );
}

export function LedgerRows({ items, ctx, entering, selection, keys, openParts, onToggleParts, onOpen, onEnd, onVoid }: LedgerListProps & { onVoid: (row: TransactionRow) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const px = useTokenPx({ row: 'var(--row-h)', day: 'var(--ctl-h)', above: 'var(--sticky-top)' });
  const { v, virtual, margin, active } = useVirtualDays(items, { ref: keys.ref, ...px, onEnd });
  keys.scrollTo.current = (i) => v.scrollToIndex(i);
  const text = useRowText();
  const actions = useRowActions(onVoid);
  const href = (row: TransactionRow) => hrefOf(`/e/${ws}/movimientos/${row.id}`);

  return (
    <div ref={keys.ref as RefObject<HTMLDivElement | null>} role="list" aria-label={t('ledger.list.label')} className="lg-vlist" style={{ blockSize: v.getTotalSize() }} {...selection.listProps}>
      {virtual.map((vi) => {
        const item = items[vi.index];
        if (item === undefined) return null;
        const stuck = vi.index === active;
        const at = { ref: v.measureElement, 'data-index': vi.index, role: 'listitem', ...(stuck ? {} : { style: { transform: `translateY(${vi.start - margin}px)` } }) };
        if (item.type === 'day')
          return (
            <div key={vi.key} {...at} className={cx('lg-day', stuck ? 'lg-day--stuck' : 'lg-abs')}>
              <h2>{formatDayTitle(item.date, today)}</h2>
              <DayTotal day={item} currency={ctx.currency} />
            </div>
          );
        const { row } = item;
        const place = placeOf(items, vi.index);
        if (item.type === 'part')
          return (
            <div key={vi.key} {...at} className="lg-abs lg-item">
              <ListItem
                className="lg-part-row"
                title={categoryOf(row, ctx.fields) ?? t('ledger.parts.uncategorized')}
                trailing={<AmountText minor={row.amountMinor} kind={row.kind} currency={ctx.currency} voided={row.status === 'voided'} />}
                place={place}
                href={href(row)}
                onOpen={() => onOpen(row)}
              />
            </div>
          );
        return (
          <div key={vi.key} {...at} className="lg-abs lg-item">
            <MovementRow
              {...(row.id === entering ? { className: 'ui-enter' } : {})}
              title={text.title(row)}
              meta={text.meta(item, ctx)}
              kind={row.kind}
              category={item.parts === undefined ? categoryIn(row.values, ctx.fields) : null}
              minor={row.kind === 'opening' && row.direction === 'out' ? -row.amountMinor : row.amountMinor}
              currency={ctx.currency}
              voided={row.status === 'voided'}
              {...(ctx.singleAccount && row.runningMinor !== null && row.status === 'active' ? { trailingMeta: <AmountText minor={row.runningMinor} currency={ctx.currency} neutral /> } : {})}
              rowId={row.id}
              mark={selection.mark(row.id)}
              place={place}
              href={href(row)}
              onOpen={() => onOpen(row)}
              {...(item.parts === undefined ? { actions: actions(row) } : { control: <PartsToggle item={item} open={openParts.has(row.id)} onToggle={onToggleParts} /> })}
            />
          </div>
        );
      })}
    </div>
  );
}
