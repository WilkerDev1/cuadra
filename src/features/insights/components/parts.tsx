// Una parte de la cifra: su color, su distintivo y su renglón. El mismo color en la capa, en la cinta y en el renglón.
import type { CSSProperties, ReactNode } from 'react';
import { ArrowDown, ArrowUp, Ellipsis } from 'lucide-react';
import { useCategories } from '../../../app/data/categories';
import { useAccounts, useCurrency, useMoneyFormat } from '../../../app/data/hooks';
import type { Field, GroupBy, TxKind } from '../../../core';
import { useT } from '../../../i18n';
import { formatPeriod, getLocale } from '../../../i18n/format';
import { AccountMark, AmountText, categoryLook, CategoryMark, cx, KindBadge, PersonMark, personTint, TintMark, type Tint } from '../../../ui';
import type { Part } from '../model/look';
import { shortPeriodLabel } from '../model/series';
import type { Measure, TimeUnit } from '../model/state';

/** Lo que no la lleva puesta y lo que se junta al final no tienen color propio. */
export const PLAIN = 'var(--c-outline)';

export interface PartLook {
  tint: string;
  mark: ReactNode;
}

const TINT: Record<string, Tint> = { cash: 2, bank: 1, card: 5, savings: 4, wallet: 7, other: 8 };
const initial = (label: string) => label.trim().slice(0, 1).toLocaleUpperCase(getLocale());

/** Cómo se ve cada grupo de una dimensión. */
export function usePartLook(by: GroupBy | null, fields: readonly Field[]): (part: Pick<Part, 'key' | 'label'>) => PartLook {
  const categories = useCategories();
  const accounts = useAccounts({ includeArchived: true }).data;
  const role = by?.by === 'field' ? fields.find((f) => f.id === by.fieldId)?.role : null;
  return ({ key, label }) => {
    if (key === null) return { tint: PLAIN, mark: <TintMark tint={8} soft icon={Ellipsis} size="var(--lead)" /> };
    if (by?.by === 'kind') return { tint: key === 'income' ? 'var(--c-in)' : 'var(--tint-8)', mark: <KindBadge kind={key as TxKind} iconOnly size="mark" /> };
    if (by?.by === 'account') {
      const type = accounts?.find((a) => a.id === key)?.type ?? 'other';
      // Dos cuentas del mismo tipo no van del mismo color.
      const same = (accounts ?? []).filter((a) => a.type === type).findIndex((a) => a.id === key);
      return { tint: `var(--tint-${((TINT[type]! - 1 + Math.max(0, same) * 3) % 8) + 1})`, mark: <AccountMark type={type} /> };
    }
    const category = categories.get(key);
    if (category !== undefined) return { tint: categoryLook(category).tint, mark: <CategoryMark category={category} /> };
    if (role === 'contact') return { tint: `var(--tint-${personTint(key)})`, mark: <PersonMark id={key} name={label} /> };
    const n = personTint(key);
    return { tint: `var(--tint-${n})`, mark: <TintMark tint={n} soft size="var(--lead)">{initial(label)}</TintMark> };
  };
}

/** Un monto o cuántos movimientos, según lo que se cuente. */
export function Value({ value, measure, className }: { value: number; measure: Measure; className?: string }) {
  const currency = useCurrency();
  if (measure === 'count') return <span className={cx('num', className)}>{new Intl.NumberFormat(getLocale()).format(value)}</span>;
  return <AmountText minor={value} currency={currency} symbol={false} neutral {...(className === undefined ? {} : { className })} />;
}

/** El mismo valor, dicho en una frase. */
export function useSaid(measure: Measure): (value: number, opts?: { short?: boolean }) => string {
  const t = useT();
  const money = useMoneyFormat();
  const { symbol = '' } = useCurrency();
  return (value, opts) => (measure === 'count' ? (opts?.short === true ? new Intl.NumberFormat(getLocale()).format(value) : t('insights.count.value', { n: value })) : opts?.short === true ? money(value, { compact: true }).replace(symbol, '') : money(value));
}

/** La cifra entera y sin la moneda, para escribirla encima de su columna. */
export function useSaidExact(measure: Measure): (value: number) => string {
  const money = useMoneyFormat();
  const { symbol = '' } = useCurrency();
  return (value) => (measure === 'count' ? new Intl.NumberFormat(getLocale()).format(value) : money(value).replace(symbol, '').trim());
}

/** Desde aquí el nombre no cabe en dos renglones con la comparación a su lado. */
const LONG_NAME = 32;

export interface PartRowProps {
  label: string;
  mark?: ReactNode;
  value: number;
  measure: Measure;
  /** Cuánto cambió, si es de lo que más. */
  diff?: number | null;
  inactive?: boolean;
  strong?: boolean;
  /** Su largo detrás del renglón, de 0 a 1: el dibujo es la propia lista. */
  bar?: number;
  onOpen: () => void;
}

/** Un renglón que se abre: distintivo, nombre, cuánto cambió y cuánto es. */
export function PartRow({ label, mark, value, measure, diff = null, inactive = false, strong = false, bar, onOpen }: PartRowProps) {
  const t = useT();
  const up = (diff ?? 0) > 0;
  return (
    <button type="button" className={cx('ins-row', inactive && 'is-inactive', strong && 'is-strong')} data-long={label.length > LONG_NAME || undefined} onClick={onOpen}>
      {bar === undefined ? null : <span className="ins-row__bar" aria-hidden="true" data-down={value < 0 || undefined} style={{ '--w': `${bar * 100}%` } as CSSProperties} />}
      {mark === undefined ? null : <span className="ins-row__mark">{mark}</span>}
      <span className="ins-row__name">
        <span>{label}</span>
      </span>
      <span className="ins-row__value">
        <Value value={value} measure={measure} />
        {diff === null || diff === 0 ? null : (
          <small>
            {up ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
            <span className="visually-hidden">{t(up ? 'insights.more' : 'insights.less')} </span>
            <Value value={Math.abs(diff)} measure={measure} />
          </small>
        )}
      </span>
    </button>
  );
}

/** «noviembre 2026», «T4 2026», «24 nov», «semana del 1 dic». */
export function stepName(t: ReturnType<typeof useT>, key: string, unit: TimeUnit): string {
  if (unit === 'month') return formatPeriod(`${key}-01`, 'month');
  if (unit === 'year') return key;
  if (unit === 'quarter') return `T${key.slice(6)} ${key.slice(0, 4)}`;
  return unit === 'week' ? t('insights.week', { day: shortPeriodLabel(key, 'day', false) }) : shortPeriodLabel(key, 'day', false);
}
