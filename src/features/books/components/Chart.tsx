import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useAnalysisPeriod } from '../../../app/data/period';
import { hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useT } from '../../../i18n';
import { Button, cx, ListGroup, ListItem, Skeleton } from '../../../ui';
import { booksDefs, useBook } from '../data';
import { chartGroups, type ChartRow } from '../model';
import { Frame } from './Frame';

/** El catálogo, por clases. Se enseña lo que se usa; el resto, con «Ver sin usar». */
export function Chart() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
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
        <div className="lb-list" role="list" aria-label={t('books.name.chart')}>
          {shown.map((g) => (
            <ListGroup key={g.class} label={t(`books.class.${g.class}`)}>
              {g.rows.map((r) => (
                <ListItem
                  key={r.account.id}
                  lead={<span className="lb-codemark num">{r.account.code}</span>}
                  title={r.account.name}
                  {...(r.account.archivedAt !== null ? { meta: t('books.chart.archived') } : from(r) === '' ? {} : { meta: t('books.chart.from', { names: from(r) }) })}
                  muted={r.account.archivedAt !== null}
                  href={hrefOf(hrefTo(r))}
                  onOpen={() => go(hrefTo(r))}
                />
              ))}
            </ListGroup>
          ))}
        </div>
      ) : (
        <div className="lb-sheet">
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
              <tbody key={g.class}>
                <tr className="lb-title lb-l0">
                  <td className="lb-code" />
                  <th scope="rowgroup" colSpan={2}>{t(`books.class.${g.class}`)}</th>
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
        </div>
      )}
      {all || hidden === 0 ? null : <Button className="lb-more" onClick={() => setAll(true)}>{t('books.chart.all', { n: hidden })}</Button>}
    </Frame>
  );
}
