// La lista a lo ancho: una tabla densa con las columnas que caben (`logic/columns`) y el día pegado bajo sus cabeceras.
import { useMemo, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router';
import { categoryIn } from '../../../app/data/categories';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useChangeContext } from '../../../app/record/ChangeHistory';
import type { FieldOption } from '../../../core';
import { useOpenDetail } from '../../../app/registry/inspector';
import { useToday } from '../../../app/state/day';
import { useTokenPx, useVirtualDays } from '../../../app/state/useVirtualDays';
import { useT } from '../../../i18n';
import { formatDayTitle, formatShortDate } from '../../../i18n/format';
import { AmountText, CategoryMark, RowMark, cx } from '../../../ui';
import { columnsFor, type Column } from '../logic/columns';
import { padSeq, type LedgerItem } from '../logic/days';
import type { FilterSection } from './FilterSheet';
import { DaySums, PartsToggle } from './LedgerDays';
import type { LedgerListProps } from './LedgerView';
import { categoryOf, fieldText, RowAmount, useRowText } from './rowParts';

export function LedgerTable({ items, ctx, entering, selection, ids, keys, openParts, onToggleParts, onOpen, onEnd, width, onFilter }: LedgerListProps & { width: number; onFilter?: (section: FilterSection) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const change = useChangeContext();
  const text = useRowText();
  const detail = useOpenDetail();
  const px = useTokenPx({ row: 'var(--row-h-dense)', day: 'var(--ctl-h)', above: 'calc(var(--sticky-top) + var(--ctl-h))' });
  const { v, virtual, margin, active } = useVirtualDays(items, { ref: keys.ref, ...px, onEnd });
  keys.scrollTo.current = (i) => v.scrollToIndex(i);

  const filled = useMemo(() => new Set(items.flatMap((it) => (it.type === 'day' ? [] : Object.keys(it.row.values)))), [items]);
  const flat = items[0]?.type !== 'day';
  const columns = useMemo(() => columnsFor({ width, single: ctx.singleAccount, dated: flat, fields: ctx.fields, filled }), [width, ctx.singleAccount, flat, ctx.fields, filled]);
  // Todo menos la casilla: cuando no se enseña, cada fila pierde la misma celda y las columnas no se corren.
  const span = columns.length + 1;
  const marked = ids.filter((id) => selection.has(id)).length;

  // Lo que queda fuera de la vista, en una fila vacía arriba y otra abajo. La cabecera del día que toca puede venir
  // suelta delante de lo que se ve: ocupa su alto y se descuenta.
  const [head, next] = virtual;
  const loose = head !== undefined && next !== undefined && head.index === active && next.index > head.index + 1;
  const first = loose ? next : head;
  const before = first === undefined ? 0 : Math.max(0, first.start - margin - (loose ? head.size : 0));
  const after = Math.max(0, v.getTotalSize() - ((virtual.at(-1)?.end ?? margin) - margin));
  const pad = (key: string, blockSize: number) =>
    blockSize > 0 ? (
      <tr key={key} aria-hidden="true" className="lg-t__pad">
        <td className="ui-table__mark" />
        <td colSpan={span} style={{ blockSize }} />
      </tr>
    ) : null;

  /** La cabecera va corta: «Comprobante (NCF o factura)» se queda en «Comprobante», y entero al señalarlo. */
  const name = (c: Column) => (c.key === 'field' ? c.field.label : t(`ledger.col.${c.key}`));
  const short = (c: Column) => name(c).replace(/\s*\([^)]*\)$/, '');
  /** Una columna que se puede filtrar abre su filtro. */
  const section = (c: Column): FilterSection | null => (onFilter === undefined ? null : c.key === 'field' ? c.field.id : c.key === 'account' || c.key === 'amount' ? c.key : null);

  const cell = (c: Column, item: Extract<LedgerItem, { type: 'row' | 'part' }>): ReactNode => {
    const { row } = item;
    switch (c.key) {
      case 'field':
        if (c.field.role !== 'category') return fieldText(row, c.field, change);
        if (item.type === 'row' && item.parts !== undefined) return t('ledger.parts.count', { n: item.parts.length });
        return <Category option={categoryIn(row.values, [c.field])} />;
      case 'account':
        return text.accounts(row, ctx);
      case 'date':
        return formatShortDate(row.date, today);
      case 'seq':
        return padSeq(row.seq);
      case 'amount':
        return <RowAmount row={row} currency={ctx.currency} size="table" symbol={false} />;
      case 'balance':
        return row.runningMinor === null || row.status === 'voided' || item.type === 'part' ? null : <AmountText minor={row.runningMinor} currency={ctx.currency} size="table" neutral symbol={false} />;
    }
  };
  const row = (item: Extract<LedgerItem, { type: 'row' | 'part' }>, key: string | number | bigint, index: number) => {
    const { row: r } = item;
    const to = `/e/${ws}/movimientos/${r.id}`;
    const part = item.type === 'part';
    const sub = part ? '' : text.sub(r, ctx);
    return (
      <tr
        key={key}
        ref={v.measureElement}
        data-index={index}
        aria-rowindex={index + 2}
        {...(part ? {} : { 'data-row': r.id })}
        data-marked={(!part && selection.has(r.id)) || undefined}
        data-voided={r.status === 'voided' || undefined}
        aria-selected={detail === to || undefined}
        className={cx('is-clickable', part && 'lg-t__part', r.id === entering && 'ui-enter')}
        onClick={() => onOpen(r)}
      >
        <td className="ui-table__mark">{part ? null : <RowMark {...selection.mark(r.id)} name={text.title(r)} />}</td>
        <td>
          <span className="lg-t__what">
            <Link className="lg-t__link truncate" to={to} aria-current={detail === to ? 'page' : undefined} onClick={(e) => openHere(e, () => onOpen(r))}>
              {part ? (categoryOf(r, ctx.fields) ?? t('ledger.parts.uncategorized')) : text.title(r)}
            </Link>
            {sub === '' ? null : <span className="lg-t__sub truncate">{sub}</span>}
            {r.status === 'voided' ? <span className="ui-row__void">{t('ui.kind.voided')}</span> : null}
            {item.type === 'row' && item.parts !== undefined ? (
              <span className="ui-row__control">
                <PartsToggle item={item} open={openParts.has(r.id)} onToggle={onToggleParts} />
              </span>
            ) : null}
          </span>
        </td>
        {columns.map((c) => (
          <td key={c.key === 'field' ? c.field.id : c.key} className={cx('truncate', (c.key === 'amount' || c.key === 'balance' || c.key === 'seq') && 'is-end num')}>
            {cell(c, item)}
          </td>
        ))}
      </tr>
    );
  };

  return (
    <div className="ui-table-wrap ui-table-wrap--static lg-table">
      <table className="ui-table ui-table--dense lg-t" aria-rowcount={items.length + 1} data-picking={selection.active || undefined} {...selection.listProps}>
        <caption className="visually-hidden">{t('ledger.list.label')}</caption>
        <colgroup>
          <col className="lg-t__markcol" />
          <col />
          {columns.map((c) => (
            <col key={c.key === 'field' ? c.field.id : c.key} style={{ inlineSize: `${c.width}rem` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="ui-table__mark">
              <label className="ui-mark">
                <input
                  type="checkbox"
                  className="ui-check"
                  ref={(el) => {
                    if (el !== null) el.indeterminate = marked > 0 && marked < ids.length;
                  }}
                  checked={ids.length > 0 && marked === ids.length}
                  aria-label={t('ui.mark.all')}
                  onChange={selection.toggleAll}
                />
              </label>
            </th>
            <th scope="col">{t('ledger.col.concept')}</th>
            {columns.map((c) => {
              const at = section(c);
              return (
                <th key={c.key === 'field' ? c.field.id : c.key} scope="col" className={cx((c.key === 'amount' || c.key === 'balance' || c.key === 'seq') && 'is-end')}>
                  {at === null ? (
                    short(c)
                  ) : (
                    <button type="button" className="lg-t__by truncate" aria-haspopup="dialog" title={t('ledger.filter.by', { name: name(c) })} onClick={() => onFilter?.(at)}>
                      {short(c)}
                    </button>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody ref={keys.ref as RefObject<HTMLTableSectionElement | null>}>
          {virtual.map((vi, n) => {
            const item = items[vi.index];
            if (item === undefined) return null;
            const line =
              item.type === 'day' ? (
                <tr key={vi.key} ref={v.measureElement} data-index={vi.index} className={cx('lg-t__day', vi.index === active && 'lg-t__day--stuck')} aria-rowindex={vi.index + 2}>
                  <td className="ui-table__mark" />
                  <th scope="rowgroup" colSpan={span}>
                    <span>
                      <span>{formatDayTitle(item.date, today)}</span>
                      <DaySums day={item} currency={ctx.currency} />
                    </span>
                  </th>
                </tr>
              ) : (
                row(item, vi.key, vi.index)
              );
            return n === (loose ? 1 : 0) ? [pad('before', before), line] : line;
          })}
          {pad('after', after)}
        </tbody>
      </table>
    </div>
  );
}

/** Con Ctrl, ⌘ o Mayús, el navegador abre el enlace a su manera; si no, la fila. */
function openHere(e: MouseEvent, open: () => void) {
  e.stopPropagation();
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  open();
}

/** La categoría en su columna, con su icono. */
function Category({ option }: { option: FieldOption | null }) {
  return option === null ? null : (
    <span className="lg-t__cat">
      <CategoryMark category={option} size="sm" />
      <span className="truncate">{option.label}</span>
    </span>
  );
}
