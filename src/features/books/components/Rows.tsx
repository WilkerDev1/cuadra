// Un libro en el teléfono: las mismas secciones que la tabla, en renglones sobre la misma hoja.
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';
import type { Currency, Minor } from '../../../core';
import { formatDate } from '../../../i18n/format';
import { AmountText, cx } from '../../../ui';

export interface BookRow {
  key: string;
  name: string;
  meta?: string | undefined;
  minor: Minor | null;
  /** Lo que cambió, o de qué lado queda. */
  note?: ReactNode;
  href: string | null;
  strong?: boolean;
  muted?: boolean;
}
export interface BookSection {
  key: string;
  title: string;
  tint?: string | undefined;
  total?: { minor: Minor; href: string | null } | undefined;
  rows: readonly BookRow[];
  /** Una parte de otra: su título es más pequeño. */
  inner?: boolean;
}

/** Lo que va por orden de fecha, con un título por día. */
export function byDay<T extends { date: string }>(list: readonly T[], row: (item: T) => BookRow): BookSection[] {
  const days = new Map<string, BookRow[]>();
  for (const x of list) {
    const now = days.get(x.date);
    if (now === undefined) days.set(x.date, [row(x)]);
    else now.push(row(x));
  }
  return [...days].map(([date, rows]) => ({ key: date, title: formatDate(date), rows }));
}

export function BookRows({ label, sections, currency }: { label: string; sections: readonly BookSection[]; currency: Currency }) {
  const figure = (minor: Minor) => <AmountText minor={minor} currency={currency} size="table" symbol={false} neutral />;
  const line = (href: string | null, className: string, inside: ReactNode) => (href === null ? <div className={className}>{inside}</div> : <Link className={cx(className, 'ui-state')} to={href} viewTransition>{inside}</Link>);
  return (
    <ul className="lb-rows" aria-label={label}>
      {sections.map((s) => (
        <li key={s.key} className={cx('lb-rows__part', s.inner === true && 'is-inner')} style={s.tint === undefined ? undefined : ({ '--part': s.tint } as CSSProperties)}>
          {s.title === '' ? null : line(s.total?.href ?? null, 'lb-rows__head', <><h3>{s.title}</h3>{s.total === undefined ? null : figure(s.total.minor)}</>)}
          {s.rows.length === 0 ? null : (
            <ul>
              {s.rows.map((r) => (
                <li key={r.key}>
                  {line(r.href, cx('lb-row', r.strong === true && 'is-strong', r.muted === true && 'is-muted'), (
                    <>
                      <span className="lb-row__name">{r.name}{r.meta === undefined ? null : <small>{r.meta}</small>}</span>
                      <span className="lb-row__value num">{r.minor === null ? null : figure(r.minor)}{r.note === undefined ? null : <small>{r.note}</small>}</span>
                    </>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
