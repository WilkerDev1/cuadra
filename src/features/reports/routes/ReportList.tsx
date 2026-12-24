// /e/:wsId/informes — el estante: delante, el informe que toca entregar; detrás, los demás. DESIGN 10.12.
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Trash2 } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { ExportButton } from '../../../app/data/ExportButton';
import { useSpaceClock, useViews, useWorkspaceId } from '../../../app/data/hooks';
import { periodDates, periodText } from '../../../app/data/period';
import { useUiStore } from '../../../app/state/uiStore';
import type { ReportDocument, SavedView } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, Dialog, Menu, PageHeader } from '../../../ui';
import { Cover, Given, useWhen } from '../Cover';
import { byTurn, coverRecipe, shelfOf, type Paper } from '../model';
import { isEmptyReport } from '../ReportPaper';
import { FirstSheet } from '../ReportThumb';
import { useDelivery, useReportDoc } from '../useReport';
import '../reports.css';

export function Component() {
  const t = useT('reports');
  const tAll = useT();
  const wsId = useWorkspaceId();
  const cuadra = useCuadra();
  const clock = useSpaceClock();
  const pushToast = useUiStore((s) => s.pushToast);
  const views = useViews('report');
  const [removing, setRemoving] = useState<SavedView<'report'> | null>(null);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (removing === null) return;
    setBusy(true);
    try {
      await cuadra.views.remove(removing.id);
      pushToast({ message: 'reports.list.removed', params: { name: removing.name } });
      setRemoving(null);
    } catch (e) {
      pushToast({ message: 'common.error.toast', params: { message: errorMessage(e, tAll) }, tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  const ready = views.data !== undefined || views.isError;
  const papers = useMemo(() => (ready ? byTurn(shelfOf(views.data ?? [], (form, period) => cuadra.reports.preset(form, period), clock), clock) : []), [ready, views.data, cuadra, clock]);
  // Quien empezó este mes no tiene nada del anterior: delante va el primero que diga algo.
  const first = useReportDoc(wsId, papers[0] === undefined ? null : coverRecipe(papers[0].recipe)).data;
  const current = papers.find((p) => 'preset' in p.config.period && p.config.period.preset === 'this_month');
  const front = first !== undefined && isEmptyReport(first) && current !== undefined ? current : papers[0];
  const frontDoc = useReportDoc(wsId, front === undefined ? null : coverRecipe(front.recipe)).data;

  const to = (p: Paper) => `/e/${wsId}/informes/${p.path}`;
  const menu = (p: Paper) =>
    p.view === undefined ? null : <Menu label={t('list.actions', { name: p.view.name })} items={[{ id: 'remove', label: t('list.remove'), icon: Trash2, tone: 'danger', onSelect: () => setRemoving(p.view!) }]} />;

  return (
    <div className="rep-wrap rep-wrap--list">
      <PageHeader title={t('title')} />
      {views.isError ? (
        <Banner
          tone="warn"
          action={
            <Button variant="secondary" onClick={() => void views.refetch()}>
              {t('list.retry')}
            </Button>
          }
        >
          {t('list.error')}
        </Banner>
      ) : null}

      {front === undefined ? null : (
        <Front paper={front} doc={frontDoc} to={to(front)}>
          {menu(front)}
        </Front>
      )}
      <ul className="rep-shelf" aria-label={t('list.others')}>
        {papers.filter((p) => p !== front).map((p) => (
          <Cover key={p.path} paper={p} to={to(p)}>
            {menu(p)}
          </Cover>
        ))}
      </ul>

      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        variant="destructive"
        title={t('list.removeTitle', { name: removing?.name ?? '' })}
        description={t('list.removeBody')}
        confirmLabel={t('list.removeConfirm')}
        confirmLoading={busy}
        onConfirm={() => void remove()}
      />
    </div>
  );
}

/** El que toca: de cuándo es, cómo se llama, si ya salió, y su hoja de verdad. Tocar en cualquier parte lo abre. */
function Front({ paper, doc, to, children }: { paper: Paper; doc: ReportDocument | undefined; to: string; children: ReactNode }) {
  const t = useT('reports');
  const clock = useSpaceClock();
  const when = useWhen(paper);
  const { heading, source, delivered } = useDelivery(doc, paper.view?.name, paper.recipe);
  const dates = periodDates(paper.config.period, clock.today(), clock.rules);
  return (
    <article className="rep-front" style={when.style}>
      <div className="rep-front__text">
        <p className="rep-front__when">{periodText(dates.from, dates.to)}</p>
        <h2>
          <Link to={to} viewTransition>
            {heading === '' ? t(`docTitle.${paper.config.form}`) : heading}
          </Link>
        </h2>
        {delivered === undefined ? <p className="rep-front__due">{t('due')}</p> : <Given paper={delivered} />}
        <div className="rep-front__do">
          <ExportButton variant="filled" size="lg" source={source} disabled={doc === undefined} />
          {children}
        </div>
      </div>
      <FirstSheet doc={doc} title={heading} />
    </article>
  );
}
