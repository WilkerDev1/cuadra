// La lista: cada día es un capítulo, con su fecha y lo que entró y salió, y debajo sus movimientos. Con sitio, la fecha va
// en el margen y acompaña mientras se ve algo de ese día. Ordenada por otra cosa (el monto) no hay días: cada fila dice el suyo.
import type { RefObject } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronDown } from 'lucide-react';
import type { Currency, Id, IsoDate, Minor, TransactionRow } from '../../../core';
import { categoryIn } from '../../../app/data/categories';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useOpenDetail } from '../../../app/registry/inspector';
import { hrefOf } from '../../../app/registry/links';
import { useToday } from '../../../app/state/day';
import { useTokenPx, useVirtualDays } from '../../../app/state/useVirtualDays';
import { useT } from '../../../i18n';
import { formatMonthName, formatShortDate, formatWeekday } from '../../../i18n/format';
import { AmountText, IconButton, ListItem, MovementRow } from '../../../ui';
import { placeOf, type DayItem, type RowItem } from '../logic/days';
import type { LedgerListProps } from './LedgerView';
import { categoryOf, useRowActions, useRowText } from './rowParts';

/** Lo que entró y lo que salió ese día. Un día con solo transferencias o saldos iniciales no dice nada. */
export function DaySums({ day, currency }: { day: DayItem; currency: Currency }) {
  const t = useT();
  const one = (way: 'in' | 'out', minor: Minor) => {
    if (minor === 0) return null;
    const Arrow = way === 'in' ? ArrowDownLeft : ArrowUpRight;
    return (
      <span data-way={way}>
        <Arrow aria-hidden="true" />
        <span className="visually-hidden">{t(`ledger.${way}`)} </span>
        <AmountText minor={minor} currency={currency} neutral symbol={false} />
      </span>
    );
  };
  return day.inMinor === 0 && day.outMinor === 0 ? null : (
    <p className="lg-day__sums">
      {one('in', day.inMinor)}
      {one('out', day.outMinor)}
    </p>
  );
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

const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** «24», y al lado «Hoy», «Lunes», y el mes si no es el de hoy. */
function DayName({ date, today }: { date: IsoDate; today: IsoDate }) {
  const t = useT();
  const away = Date.parse(date) - Date.parse(today);
  const name = away === 0 ? t('ledger.day.today') : away === -86_400_000 ? t('ledger.day.yesterday') : capital(formatWeekday(date));
  const month = date.slice(0, 7) === today.slice(0, 7) ? null : date.slice(0, 4) === today.slice(0, 4) ? formatMonthName(Number(date.slice(5, 7))) : formatShortDate(date, today).replace(/^\d+\s/, '');
  return (
    <h2 className="lg-day__name">
      <strong>{Number(date.slice(8))}</strong>
      <span>
        {name}
        {month === null ? null : <small> {month}</small>}
      </span>
    </h2>
  );
}

export function LedgerDays({ items, ctx, entering, selection, keys, openParts, onToggleParts, onOpen, onEnd, onVoid, beside }: LedgerListProps & { onVoid: (row: TransactionRow) => void; /** La fecha, en el margen. */ beside: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const detail = useOpenDetail();
  const px = useTokenPx({ row: 'var(--row-h)', day: beside ? 'var(--s-5)' : 'var(--ctl-h)', above: 'var(--sticky-top)' });
  const { v, margin, blocks } = useVirtualDays(items, { ref: keys.ref, ...px, onEnd });
  keys.scrollTo.current = (i) => v.scrollToIndex(i);
  const text = useRowText();
  const actions = useRowActions(onVoid);
  const pathOf = (row: TransactionRow) => `/e/${ws}/movimientos/${row.id}`;
  const flat = items[0]?.type !== 'day';

  return (
    <div ref={keys.ref as RefObject<HTMLDivElement | null>} role="list" aria-label={t('ledger.list.label')} className="lg-vlist" data-beside={(beside && !flat) || undefined} style={{ blockSize: v.getTotalSize() }} {...selection.listProps}>
      {blocks.map((block) => {
        const head = items[block.day];
        return (
          <div key={head?.key ?? 'todo'} className="lg-block" style={{ insetBlockStart: block.start, blockSize: block.size }}>
            {block.seen.map((vi) => {
              const item = items[vi.index];
              if (item === undefined) return null;
              // En el margen, la cabecera no ocupa alto: lo que se cuenta de ella es el aire entre un día y otro.
              if (item.type === 'day')
                return (
                  <div key={vi.key} role="listitem" className="lg-day" {...(beside ? {} : { ref: v.measureElement, 'data-index': vi.index })}>
                    <DayName date={item.date} today={today} />
                    <DaySums day={item} currency={ctx.currency} />
                  </div>
                );
              const { row } = item;
              const place = placeOf(items, vi.index);
              const at = { ref: v.measureElement, 'data-index': vi.index, role: 'listitem', style: { insetBlockStart: vi.start - margin - block.start } };
              if (item.type === 'part')
                return (
                  <div key={vi.key} {...at} className="lg-item">
                    <ListItem
                      className="lg-part-row"
                      title={categoryOf(row, ctx.fields) ?? t('ledger.parts.uncategorized')}
                      trailing={<AmountText minor={row.amountMinor} kind={row.kind} currency={ctx.currency} symbol={false} voided={row.status === 'voided'} />}
                      place={place}
                      href={hrefOf(pathOf(row))}
                      onOpen={() => onOpen(row)}
                      selected={detail === pathOf(row)}
                    />
                  </div>
                );
              return (
                <div key={vi.key} {...at} className="lg-item">
                  <MovementRow
                    {...(row.id === entering ? { className: 'ui-enter' } : {})}
                    flow
                    symbol={false}
                    title={text.title(row)}
                    meta={[flat ? formatShortDate(row.date, today) : null, ...text.meta(item, ctx)]}
                    kind={row.kind}
                    category={item.parts === undefined ? categoryIn(row.values, ctx.fields) : null}
                    minor={row.kind === 'opening' && row.direction === 'out' ? -row.amountMinor : row.amountMinor}
                    currency={ctx.currency}
                    voided={row.status === 'voided'}
                    {...(ctx.singleAccount && row.runningMinor !== null && row.status === 'active' ? { trailingMeta: <AmountText minor={row.runningMinor} currency={ctx.currency} neutral symbol={false} /> } : {})}
                    rowId={row.id}
                    mark={selection.mark(row.id)}
                    selected={detail === pathOf(row)}
                    place={place}
                    href={hrefOf(pathOf(row))}
                    onOpen={() => onOpen(row)}
                    {...(item.parts === undefined ? { actions: actions(row) } : { control: <PartsToggle item={item} open={openParts.has(row.id)} onToggle={onToggleParts} /> })}
                  />
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
