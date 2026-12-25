import { useVirtualizer } from '@tanstack/react-virtual';
import { EyeOff, Undo2 } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useCategoryIn } from '../../../app/data/categories';
import { useToday } from '../../../app/state/day';
import { canBring, valueOf, type AccountWithBalance, type Currency, type Field, type ImportPreviewRow, type IsoDate } from '../../../core';
import { useT } from '../../../i18n';
import { formatLongDay, formatShortDate } from '../../../i18n/format';
import { AmountText, ListItem, maskedAmount, MovementRow, useAmountsHidden, type ListItemProps } from '../../../ui';
import { byDay, shownCell } from '../logic';
import type { ForeignMoney } from '../source';

export interface RowsProps {
  rows: readonly ImportPreviewRow[];
  include: ReadonlySet<number>;
  fields: readonly Field[];
  accounts: readonly AccountWithBalance[];
  currency: Currency;
  /** La cuenta elegida: su nombre no se repite en cada fila. */
  accountId: string;
  onOpen: (row: ImportPreviewRow) => void;
  onInclude: (row: ImportPreviewRow, on: boolean) => void;
  /** Las filas en las que el saldo del papel deja de salir. */
  broken?: ReadonlySet<number>;
}

/** Las filas como quedarán en el libro. Solo se pintan las que se ven: veinte mil no pesan más que veinte. */
export function Rows({ rows, include, fields, accounts, currency, accountId, onOpen, onInclude, broken }: RowsProps) {
  const t = useT();
  const today = useToday();
  const mask = useAmountsHidden() ? maskedAmount(currency) : null;
  const items = useMemo(() => byDay(rows, include), [rows, include]);
  const list = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const scroller = () => list.current?.closest<HTMLElement>('.ui-sheet__body') ?? null;
  useLayoutEffect(() => {
    const el = list.current;
    const body = scroller();
    if (el === null || body === null) return;
    const measure = () => setMargin(Math.round(el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop));
    measure();
    const observer = new ResizeObserver(measure);
    for (const e of [body, ...(el.parentElement?.children ?? [])]) if (e !== el) observer.observe(e);
    return () => observer.disconnect();
  }, []);
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: scroller,
    estimateSize: (i) => (items[i]?.type === 'day' ? 48 : 64),
    overscan: 8,
    scrollMargin: margin,
    getItemKey: (i) => items[i]?.key ?? i,
  });
  const listFields = useMemo(() => fields.filter((f) => f.active && f.type === 'list').sort((a, b) => rank(a) - rank(b) || a.sortOrder - b.sortOrder), [fields]);
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name;

  const category = useCategoryIn();
  const metaOf = (r: ImportPreviewRow): string[] => {
    // Lo que no se puede traer dice solo por qué: detrás de «No se trae», en el teléfono no cabía.
    if (r.draft === null || !canBring(r)) return r.issues.map((i) => t(issueKey(i)));
    const out = include.has(r.index) ? [] : [t('import.row.out')];
    if (r.transfer !== null) return [...out, `${nameOf(r.transfer.fromAccountId) ?? ''} → ${nameOf(r.transfer.toAccountId) ?? ''}`];
    if (r.status === 'duplicate' && r.duplicateOf !== null) return [...out, t('import.row.known', { seq: r.duplicateOf.seq, date: formatShortDate(r.duplicateOf.date, today) })];
    const said = listFields.flatMap((f) => {
      const v2 = valueOf(r, f.id);
      if (v2 === null) return [];
      return 'label' in v2 ? [t('import.row.new', { label: v2.label })] : v2.value.type === 'list' ? [optionLabel(f, v2.value.optionId)] : [];
    });
    const doubt = r.issues[0];
    // De dónde sale lo propuesto se ve al abrir la fila; aquí, solo lo que pide una mirada.
    const why = listFields.map((f) => r.filled?.values[f.id]?.why).find((w) => w === 'expected' || w === 'alike');
    return [
      // Se dice con palabras: el color solo no basta.
      ...(broken?.has(r.index) === true ? [t('import.broken')] : []),
      ...out,
      ...said,
      ...(r.draft.accountId === accountId ? [] : [nameOf(r.draft.accountId) ?? '']),
      ...(doubt !== undefined && doubt !== 'opening_suspect' ? [t(issueKey(doubt))] : why === undefined ? [] : [t(`import.why.${why}`)]),
    ];
  };

  return (
    <div ref={list} role="list" aria-label={t('import.rows.label')} className="imp-rows" style={{ blockSize: v.getTotalSize() }}>
      {v.getVirtualItems().map((vi) => {
        const item = items[vi.index];
        if (item === undefined) return null;
        const at = { ref: v.measureElement, 'data-index': vi.index, role: 'listitem', className: 'imp-rows__at', style: { transform: `translateY(${vi.start - margin}px)` } };
        if (item.type === 'day')
          return (
            <div key={vi.key} {...at} className="imp-rows__at imp-rows__day">
              <span>{item.date === null ? t('import.rows.noDate') : dayLabel(item.date)}</span>
              {item.in + item.out === 0 ? null : <AmountText minor={Math.abs(item.in - item.out)} kind={item.in < item.out ? 'expense' : 'income'} currency={currency} size="row" />}
            </div>
          );
        const { row, place } = item;
        const inside = include.has(row.index);
        const actions = canBring(row)
          ? [inside ? { id: 'out', label: t('import.answer.leave'), icon: EyeOff, onSelect: () => onInclude(row, false) } : { id: 'in', label: t('import.answer.bring'), icon: Undo2, onSelect: () => onInclude(row, true) }]
          : [];
        return (
          <div key={vi.key} {...at} data-out={(!inside && row.status !== 'error') || undefined}>
            {foreignOf(row) !== undefined ? (
              <ForeignRow row={row} money={foreignOf(row)!} why={metaOf(row)} today={today} onOpen={() => onOpen(row)} place={place} />
            ) : row.draft === null ? (
              <ListItem title={row.raw.filter((x) => x.trim() !== '').map((x) => shownCell(x, mask)).join(' · ')} meta={metaOf(row).join(' · ')} onOpen={() => onOpen(row)} place={place} />
            ) : (
              <MovementRow
                title={row.draft.description}
                meta={metaOf(row)}
                category={row.transfer !== null || row.opening !== null ? null : category(row.draft.values ?? {})}
                kind={row.transfer !== null ? 'transfer' : row.opening !== null ? 'opening' : row.draft.kind}
                minor={row.draft.amountMinor}
                currency={currency}
                onOpen={() => onOpen(row)}
                actions={actions}
                place={place}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

const foreignOf = (row: ImportPreviewRow): ForeignMoney | undefined => ('money' in row ? (row.money as ForeignMoney | undefined) : undefined);

/** Lo de otra moneda: con su fecha como aquí y su cifra entera, en la suya. */
function ForeignRow({ row, money, why, today, onOpen, place }: { row: ImportPreviewRow; money: ForeignMoney; why: string[]; today: IsoDate; onOpen: () => void; place: NonNullable<ListItemProps['place']> }) {
  return (
    <ListItem
      title={row.raw[1] ?? ''}
      meta={[formatShortDate(money.date, today), ...why].join(' · ')}
      trailing={<AmountText minor={Math.abs(money.minor)} kind={money.minor < 0 ? 'expense' : 'income'} currency={{ code: money.currency, minorDigits: 2, symbol: money.currency === 'USD' ? 'US$' : money.currency }} size="row" />}
      onOpen={onOpen}
      place={place}
    />
  );
}

const rank = (f: Field): number => (f.role === 'category' ? 0 : f.role === 'contact' ? 1 : 2);
export const optionLabel = (f: Field, id: string): string => f.options.find((o) => o.id === id)?.label ?? '';
const dayLabel = (iso: IsoDate): string => {
  const text = formatLongDay(iso, { year: true });
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
};

/** Los avisos con frase propia; los demás dicen que hay que mirar. */
const SAID = new Set([
  'unparseable_date', 'amount_empty', 'empty', 'both_amounts', 'unknown_account', 'account_archived', 'description_required', 'not_a_number', 'too_many_decimals', 'too_large', 'text_too_long', 'zero_amount', 'far_date',
  'before_opening', 'possible_duplicate', 'duplicate_in_file', 'option_inactive', 'invalid_value', 'field_inactive', 'period_closed', 'foreign_currency', 'total_row', 'title_row', 'voided_row', 'other_side',
  'date_from_above', 'date_assumed', 'unclear_kind', 'pending', 'reconciled', 'opening_exists',
]);
export const issueKey = (issue: string): string => `import.issue.${SAID.has(issue) ? issue : 'other'}`;
