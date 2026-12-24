import { Plus } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { Link } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useAnalysisPeriod } from '../../../app/data/period';
import { resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useT } from '../../../i18n';
import { Button, cx, Skeleton } from '../../../ui';
import { booksDefs, useBook } from '../data';
import { chartGroups, TINT, type ChartRow } from '../model';
import { Frame } from './Frame';
import { BookRows } from './Rows';

/** El catálogo, por clases. Se enseña lo que se usa; el resto, con «Ver sin usar». */
export function Chart() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const { to } = useAnalysisPeriod();
  const compact = useBreakpoint() === 'compact';
  const [all, setAll] = useState(false);
  const catalog = useBook(booksDefs.catalog(ws)).data;
  const links = useBook(booksDefs.links(ws)).data;
  const trial = useBook(booksDefs.trial(ws, { from: null, to })).data;
  const add = (
    <Button variant="filled" icon={Plus} onClick={() => go(resolveTo('workspace', 'libros/cuentas/nueva', ws))}>
      {t('books.chart.new')}
    </Button>
  );
  if (catalog === undefined || links === undefined || trial === undefined) return <Frame book="chart" action={add}><Skeleton rows={8} /></Frame>;
  const groups = chartGroups(catalog, links, new Set(trial.rows.map((r) => r.accountId)), all);
  const hidden = groups.reduce((n, g) => n + g.hidden, 0);
  const shown = groups.filter((g) => g.rows.length > 0);
  const hrefTo = (r: ChartRow) => resolveTo('workspace', `libros/cuentas/${r.account.id}`, ws);
  // Una cuenta de dinero se llama igual en los dos sitios: repetir el nombre no dice nada.
  const from = ({ account, sources }: ChartRow) => sources.filter((s) => s.label !== account.name).map((s) => s.label).join(', ');
  return (
    <Frame book="chart" action={add}>
      {compact ? (
        <BookRows
          label={t('books.name.chart')}
          currency={currency}
          sections={shown.map((g) => ({
            key: g.class,
            title: t(`books.class.${g.class}`),
            tint: TINT[g.class],
            rows: g.rows.map((r) => ({
              key: r.account.id, name: r.account.name, minor: null, note: r.account.code, muted: r.account.archivedAt !== null, href: hrefTo(r),
              meta: r.account.archivedAt !== null ? t('books.chart.archived') : from(r) === '' ? undefined : t('books.chart.from', { names: from(r) }),
            })),
          }))}
        />
      ) : (
          <table className="lb-table lb-table--chart">
            <caption className="visually-hidden">{t('books.name.chart')}</caption>
            <thead>
              <tr>
                <th scope="col" className="lb-code">{t('books.col.code')}</th>
                <th scope="col" className="lb-main">{t('books.col.account')}</th>
                <th scope="col">{t('books.chart.receives')}</th>
              </tr>
            </thead>
            {shown.map((g) => (
              <tbody key={g.class} className="lb-tinted" style={{ '--part': TINT[g.class] } as CSSProperties}>
                <tr className="lb-title lb-l0">
                  <td className="lb-code" />
                  <th scope="rowgroup" colSpan={2}><span>{t(`books.class.${g.class}`)}</span></th>
                </tr>
                {g.rows.map((r) => (
                  <tr key={r.account.id} className={cx('lb-line', r.account.archivedAt !== null && 'is-archived')}>
                    <td className="lb-code num">{r.account.code}</td>
                    <th scope="row"><Link className="lb-name lb-open" to={hrefTo(r)} viewTransition>{r.account.name}</Link></th>
                    <td className="lb-against">{r.account.archivedAt !== null ? t('books.chart.archived') : from(r)}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
      )}
      {all || hidden === 0 ? null : <Button className="lb-more" onClick={() => setAll(true)}>{t('books.chart.all', { n: hidden })}</Button>}
    </Frame>
  );
}
