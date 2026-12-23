import { ChevronDown } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { Currency, Figure } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { AmountText, cx, List, ListGroup, ListItem } from '../../../ui';
import { lineTitle, shareText, type StatementBlock, type StatementGroup } from '../model';
import { openHref } from '../open';
import { Cell, RowName } from './Figure';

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
        <tbody key={b.key}>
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
  const go = useGo();
  const row = (key: string, title: string, f: Figure, strong = false) => {
    const href = openHref(ws, f.open);
    return (
      <ListItem
        key={key}
        title={strong ? <strong>{title}</strong> : title}
        name={title}
        trailing={<AmountText minor={f.minor} currency={currency} symbol={false} neutral />}
        {...(before === null || f.changeShare === null || f.changeShare === 0 ? {} : { trailingMeta: shareText(f.changeShare, getLocale()) })}
        {...(href === null ? {} : { href: hrefOf(href), onOpen: () => go(href) })}
      />
    );
  };
  const group = (g: StatementGroup) => (
    <Fragment key={g.key}>
      {g.groups.map(group)}
      {g.lines.length === 0 ? null : (
        <ListGroup label={t(g.title)} {...(g.lines.length === 1 ? {} : { total: <AmountText minor={g.total.minor} currency={currency} symbol={false} neutral /> })}>
          {g.lines.map((l) => row(l.key, lineTitle(l, t), l))}
        </ListGroup>
      )}
      {g.groups.length === 0 ? null : (
        <div role="listitem">
          <List>{row(g.key, t(g.close), g.total, true)}</List>
        </div>
      )}
    </Fragment>
  );
  return (
    <div className="lb-list" role="list" aria-label={caption}>
      {blocks.map((b) =>
        b.type === 'group' ? (
          group(b)
        ) : (
          <div key={b.key} role="listitem">
            <List>{row(b.key, t(b.title), b.figure, true)}</List>
          </div>
        ),
      )}
    </div>
  );
}
