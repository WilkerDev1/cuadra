// /e/:wsId/informes — resumido, detallado y los informes guardados, cada uno con la hoja que sale. DESIGN 10.12.
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Trash2 } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useViews, useWorkspaceId } from '../../../app/data/hooks';
import { useUiStore } from '../../../app/state/uiStore';
import type { DateRange, SavedView } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Banner, Button, Dialog, Menu, PageHeader } from '../../../ui';
import { configToRecipe, defaultConfig, recipeToConfig, type ReportRecipe } from '../model';
import { ReportShelf, ReportThumb } from '../ReportThumb';
import '../reports.css';

function periodText(range: DateRange, t: (k: string, p?: Record<string, string>) => string): string {
  if ('preset' in range) return t(`ui.period.${range.preset}`);
  const from = range.from === undefined ? '…' : formatDate(range.from);
  const to = range.to === undefined ? '…' : formatDate(range.to);
  return t('ui.period.range', { from, to });
}

export function Component() {
  const t = useT('reports');
  const tAll = useT();
  const wsId = useWorkspaceId();
  const cuadra = useCuadra();
  const pushToast = useUiStore((s) => s.pushToast);
  const views = useViews('report');
  const [removing, setRemoving] = useState<SavedView<'report'> | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/e/${wsId}/informes`;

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

  const presets = useMemo(
    () => (['summary', 'detailed'] as const).map((form) => ({ form, recipe: configToRecipe(defaultConfig(form), cuadra.reports.preset(form, defaultConfig(form).period)) })),
    [cuadra],
  );
  return (
    <div className="rep-wrap rep-wrap--list">
      <PageHeader title={t('title')} />

      <ReportShelf label={t('title')}>
        {presets.map(({ form, recipe }) => (
          <Tile key={form} to={`${base}/${form === 'summary' ? 'resumido' : 'detallado'}`} name={t(`list.${form}`)} meta={t(`list.${form}.hint`)} recipe={recipe} />
        ))}
      </ReportShelf>

      {/* Sin ninguno guardado la sección no sale: se guarda desde un informe abierto. */}
      {!views.isError && (views.data === undefined || views.data.length === 0) ? null : (
        <section className="rep-saved" aria-labelledby="rep-saved-title">
          <h2 id="rep-saved-title" className="t-title">
            {t('list.saved')}
          </h2>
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
          ) : (
            <ReportShelf label={t('list.saved')}>
              {views.data!.map((v) => {
                const cfg = recipeToConfig(v.recipe);
                return (
                  <Tile
                    key={v.id} to={`${base}/${v.id}`} name={v.name} recipe={v.recipe}
                    meta={t('list.meta', { form: t(`form.${cfg.form}`), period: periodText(cfg.period, tAll) })}
                  >
                    <Menu label={t('list.actions', { name: v.name })} items={[{ id: 'remove', label: t('list.remove'), icon: Trash2, tone: 'danger', onSelect: () => setRemoving(v) }]} />
                  </Tile>
                );
              })}
            </ReportShelf>
          )}
        </section>
      )}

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

/** Un informe: su hoja y su nombre. Toda la pieza lo abre. */
function Tile({ to, name, meta, recipe, children }: { to: string; name: string; meta: string; recipe: ReportRecipe; children?: ReactNode }) {
  return (
    <li className="rep-tile">
      <ReportThumb recipe={recipe} name={name} />
      <div className="rep-tile__foot">
        <p className="rep-tile__text">
          <Link to={to} className="rep-tile__name">
            {name}
          </Link>
          <span>{meta}</span>
        </p>
        {children}
      </div>
    </li>
  );
}
