import { ChevronDown } from 'lucide-react';
import { Fragment, useState, type CSSProperties } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import type { Currency, Figure } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { cx } from '../../../ui';
import { lineTitle, shareText, TINT, type StatementBlock, type StatementGroup } from '../model';
import { openHref } from '../open';
import { Cell, RowName } from './Figure';
import { BookRows, type BookRow, type BookSection } from './Rows';

export interface StatementProps {
  /** Nombre accesible de la tabla. */
  caption: string;
  blocks: readonly StatementBlock[];
  currency: Currency;
  /** Cabecera de la columna de ahora y, si se compara, la de antes. */
  now: string;
  before: string | null;
}

/** Un estado como tabla contable: código, cuenta, la cifra, la de antes y el cambio. Los grupos se pliegan. */
export function StatementTable({ caption, blocks, currency, now, before, paper = false }: StatementProps & { /** Para imprimir: sin enlaces ni nada que tocar. */ paper?: boolean }) {
  const t = useT();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) => setClosed((c) => new Set(c.has(key) ? [...c].filter((k) => k !== key) : [...c, key]));
  const figures = (f: Figure) => (
    <>
      <Cell minor={f.minor} currency={currency} />
      {before === null ? null : (
        <>
          <Cell minor={f.compareMinor} currency={currency} className="lb-was" />
          <Cell minor={f.changeMinor} currency={currency} className="lb-was lb-diff" />
          <td className="is-end lb-was lb-share num">{f.changeShare === null ? '' : shareText(f.changeShare, getLocale())}</td>
        </>
      )}
    </>
  );
  const groupRows = (g: StatementGroup, level: 0 | 1) => {
    const folded = closed.has(g.key);
    const title = t(g.title);
    const bare = g.lines.length === 0 && g.groups.length === 0;
    return (
      <Fragment key={g.key}>
        <tr className={cx('lb-title', `lb-l${level}`)}>
          <td className="lb-code" />
          <th scope="row" {...(folded || bare ? {} : { colSpan: before === null ? 2 : 5 })}>
            {paper || bare ? (
              title
            ) : (
              <button type="button" className="lb-fold" aria-expanded={!folded} onClick={() => toggle(g.key)}>
                <ChevronDown aria-hidden="true" />
                {title}
              </button>
            )}
          </th>
          {folded || bare ? figures(g.total) : null}
        </tr>
        {folded || bare ? null : (
          <>
            {g.groups.map((x) => groupRows(x, 1))}
            {g.lines.map((l) => (
              <tr key={l.key} className={cx('lb-line', `lb-l${level + 1}`)}>
                <td className="lb-code num">{l.account?.code}</td>
                <th scope="row">
                  <RowName open={l.open} paper={paper}>{lineTitle(l, t)}</RowName>
                </th>
                {figures(l)}
              </tr>
            ))}
            {/* Con una sola línea, el total es la misma cifra. En el papel sale igual: se lee línea a línea contra otro. */}
            {g.lines.length === 1 && !paper ? null : (
              <tr className={cx('lb-close', `lb-l${level}`)}>
                <td className="lb-code" />
                <th scope="row">
                  <RowName open={g.total.open} paper={paper}>{t(g.close)}</RowName>
                </th>
                {figures(g.total)}
              </tr>
            )}
          </>
        )}
      </Fragment>
    );
  };
  return (
    <table className={cx('lb-table lb-table--statement', before !== null && 'lb-table--compare')}>
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr>
          <th scope="col" className="lb-code">{t('books.col.code')}</th>
          <th scope="col" className="lb-main">{t('books.col.account')}</th>
          <th scope="col" className="is-end">{now}</th>
          {before === null ? null : (
            <>
              <th scope="col" className="is-end lb-was">{before}</th>
              <th scope="col" className="is-end lb-was lb-diff">{t('books.col.change')}</th>
              <th scope="col" className="is-end lb-was lb-share">
                <span aria-hidden="true">%</span>
                <span className="visually-hidden">{t('books.col.share')}</span>
              </th>
            </>
          )}
        </tr>
      </thead>
      {blocks.map((b) => (
        <tbody key={b.key} {...(paper || TINT[b.key] === undefined ? {} : { className: 'lb-tinted', style: { '--part': TINT[b.key] } as CSSProperties })}>
          {b.type === 'group' ? (
            groupRows(b, 0)
          ) : (
            <tr className={cx('lb-figure', `lb-rule-${b.rule}`)}>
              <td className="lb-code" />
              <th scope="row">
                <RowName open={b.figure.open} paper={paper}>{t(b.title)}</RowName>
              </th>
              {figures(b.figure)}
            </tr>
          )}
        </tbody>
      ))}
    </table>
  );
}

/** El mismo estado en el teléfono: se lee de arriba abajo, con el cambio debajo de cada cifra. */
export function StatementList({ caption, blocks, currency, before }: Omit<StatementProps, 'now'>) {
  const t = useT();
  const ws = useWorkspaceId();
  const row = (key: string, name: string, f: Figure, strong = false): BookRow => ({
    key, name, minor: f.minor, strong, href: openHref(ws, f.open), note: before === null || f.changeShare === null || f.changeShare === 0 ? undefined : shareText(f.changeShare, getLocale()),
  });
  const group = (g: StatementGroup, inner = false): BookSection[] => [
    { key: g.key, title: t(g.title), tint: inner ? undefined : TINT[g.key], inner, total: { minor: g.total.minor, href: openHref(ws, g.total.open) }, rows: g.lines.map((l) => row(l.key, lineTitle(l, t), l)) },
    ...g.groups.flatMap((x) => group(x, true)),
  ];
  const sections = blocks.flatMap((b): BookSection[] => (b.type === 'group' ? group(b) : [{ key: b.key, title: '', rows: [row(b.key, t(b.title), b.figure, true)] }]));
  return <BookRows label={caption} sections={sections} currency={currency} />;
}
