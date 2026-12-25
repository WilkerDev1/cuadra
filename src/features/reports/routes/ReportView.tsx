// /e/:wsId/informes/:id  (resumido | detallado | id de una vista guardada). DESIGN 10.12.
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ChevronLeft, Save, SlidersHorizontal } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { ExportButton } from '../../../app/data/ExportButton';
import { useAccounts, useFields, useViews, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useGo } from '../../../app/registry/navigation';
import { isDomainError } from '../../../core';
import type { ReportRecipe } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, Dialog, EmptyState, Field, Input, Sheet, Skeleton } from '../../../ui';
import { ConfigForm } from '../ConfigForm';
import {
  PRESET_IDS,
  applyParams,
  configToParams,
  configToRecipe,
  defaultConfig,
  isPresetId,
  presetIdOf,
  recipeForSave,
  recipeToConfig,
  sameConfig,
  type ReportConfig,
} from '../model';
import { ReportPaper, documentTitle, paperZoom, isEmptyReport, PAPER_MIN_FIT_PX } from '../ReportPaper';
import { Given } from '../Cover';
import { useDelivery, useReportDoc } from '../useReport';
import '../reports.css';


export function Component() {
  const t = useT('reports');
  const tAll = useT();
  const wsId = useWorkspaceId();
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const go = useGo();
  const cuadra = useCuadra();
  const views = useViews('report');
  const accounts = useAccounts();
  const fields = useFields();
  const [configOpen, setConfigOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const wide = atLeast(useBreakpoint(), 'wide');
  const stageRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [narrow, setNarrow] = useState(false);

  // En tableta la hoja es una Carta a escala, no una tabla apilada: se mide el escenario y se reduce.
  useEffect(() => {
    const el = stageRef.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const inner = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setZoom(paperZoom(inner, rootPx));
      setNarrow(inner < PAPER_MIN_FIT_PX);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const preset = isPresetId(id);
  const view = preset ? undefined : views.data?.find((v) => v.id === id);
  const baseConfig: ReportConfig | null = preset ? defaultConfig(PRESET_IDS[id]) : view === undefined ? null : recipeToConfig(view.recipe);
  const config = baseConfig === null ? null : applyParams(baseConfig, params);

  const recipe: ReportRecipe | null = useMemo(() => {
    if (config === null || baseConfig === null) return null;
    const base = view !== undefined && config.form === baseConfig.form ? view.recipe : cuadra.reports.preset(config.form, config.period);
    return configToRecipe(config, base);
  }, [config, baseConfig, view, cuadra]);

  const report = useReportDoc(wsId, recipe);
  // El documento puede ser enorme (12 meses de detalle): la configuración responde primero y la hoja se pinta después.
  const doc = useDeferredValue(report.data);
  // «Ver todas las fechas» solo se ofrece si hay algo en otra fecha.
  const any = useCuadraQuery(queryDefs.transactions(wsId, { period: { preset: 'all' } }, { limit: 1 }));
  const elsewhere =
    doc !== undefined && isEmptyReport(doc) && config !== null && !('preset' in config.period && config.period.preset === 'all') && (any.data?.items.length ?? 0) > 0;
  const dirty = view !== undefined && config !== null && baseConfig !== null && !sameConfig(config, baseConfig);

  const change = (next: ReportConfig) => {
    if (baseConfig === null) return;
    if (preset && next.form !== PRESET_IDS[id]) {
      const qs = configToParams({ ...next }, defaultConfig(next.form)).toString();
      go(`/e/${wsId}/informes/${presetIdOf(next.form)}${qs === '' ? '' : `?${qs}`}`, { replace: true, viewTransition: false });
      return;
    }
    setParams(configToParams(next, baseConfig), { replace: true });
  };

  const title = doc === undefined ? t(config?.form === 'detailed' ? 'docTitle.detailed' : 'docTitle.summary') : documentTitle(t, doc);
  const { heading, stem, source, delivered } = useDelivery(doc, view?.name);

  // El PDF que sale de «Guardar como PDF» toma su nombre del título del documento.
  useEffect(() => {
    let previous = '';
    const before = () => {
      previous = document.title;
      document.title = stem;
    };
    const after = () => {
      if (previous !== '') document.title = previous;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, [stem]);

  const save = useCuadraMutation(
    (c, input: { name: string; recipe: ReportRecipe }) => c.views.save({ workspaceId: wsId, name: input.name, recipe: input.recipe }),
    { errorToast: false, successToast: (v) => ({ key: 'reports.cfg.saved', params: { name: v.name } }) },
  );
  const update = useCuadraMutation(
    (c, input: { id: string; recipe: ReportRecipe }) => c.views.update(input.id, { recipe: input.recipe }),
    { successToast: (v) => ({ key: 'reports.cfg.updated', params: { name: v.name } }) },
  );

  const listPath = `/e/${wsId}/informes`;

  if (!preset && views.isSuccess && view === undefined) {
    return (
      <div className="rep-wrap">
        <EmptyState
          message={t('notFound')}
          action={
            <Link to={listPath} className="rep-link">
              {t('notFound.action')}
            </Link>
          }
        />
      </div>
    );
  }

  const form =
    config === null ? null : <ConfigForm config={config} onChange={change} accounts={accounts.data ?? []} fields={fields.data ?? []} groupedBy={doc?.byField.map((b) => b.field.id) ?? []} />;
  const keep = (
    <div className="rep-keep">
      {dirty && view !== undefined && recipe !== null && config !== null ? (
        <Button variant="secondary" icon={Save} loading={update.isPending} onClick={() => update.mutate({ id: view.id, recipe: recipeForSave(config, recipe, view.recipe) })}>
          {t('cfg.update')}
        </Button>
      ) : null}
      <Button variant="ghost" {...(dirty ? {} : { icon: Save })} onClick={() => { setConfigOpen(false); setSaveOpen(true); }}>
        {t('cfg.save')}
      </Button>
    </div>
  );
  const back = (
    <Link to={listPath} className="rep-back" viewTransition>
      <ChevronLeft aria-hidden="true" />
      {t('back')}
    </Link>
  );

  return (
    <div className="rep-wrap">
      <div className="rep" data-wide={wide || undefined}>
        <aside className="rep-side" aria-label={t('configure.title')}>
          {back}
          {wide ? form : null}
          <div className="rep-side__out">
            <ExportButton source={source} variant="filled" disabled={doc === undefined} {...(wide ? { size: 'lg' as const } : {})} />
            {wide ? null : (
              <Button variant="secondary" icon={SlidersHorizontal} onClick={() => setConfigOpen(true)}>
                {t('configure')}
              </Button>
            )}
          </div>
          {delivered === undefined ? null : <Given paper={delivered} />}
          {wide ? keep : null}
        </aside>

        <div className="rep-stage" ref={stageRef} aria-busy={report.isFetching}>
          {report.isError ? (
            <Banner
              tone="warn"
              action={
                <Button variant="secondary" onClick={() => void report.refetch()}>
                  {t('list.retry')}
                </Button>
              }
            >
              {t('error')}
            </Banner>
          ) : doc === undefined ? (
            <Skeleton label={t('loading')} rows={6} />
          ) : (
            <>
              <ReportPaper doc={doc} title={heading} kindLine={view === undefined ? undefined : title} zoom={zoom} narrow={narrow} />
              {elsewhere ? (
                <Button className="rep-all" onClick={() => change({ ...config, period: { preset: 'all' } })}>
                  {t('doc.empty.all')}
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>

      {wide ? null : (
        <Sheet open={configOpen} onClose={() => setConfigOpen(false)} title={t('configure.title')} height="auto">
          {configOpen ? (
            <>
              {form}
              {keep}
            </>
          ) : null}
        </Sheet>
      )}

      <SaveDialog
        open={saveOpen}
        busy={save.isPending}
        suggested={view === undefined ? title : `${view.name} (copia)`}
        onClose={() => setSaveOpen(false)}
        onSave={async (name) => {
          if (config === null || recipe === null) return null;
          try {
            const saved = await save.mutateAsync({ name, recipe: recipeForSave(config, recipe, view?.recipe) });
            setSaveOpen(false);
            go(`/e/${wsId}/informes/${saved.value.id}`, { replace: true, viewTransition: false });
            return null;
          } catch (e) {
            return isDomainError(e) && e.code === 'duplicate_label' ? t('cfg.nameTaken') : errorMessage(e, tAll);
          }
        }}
      />
    </div>
  );
}

function SaveDialog({
  open,
  busy,
  suggested,
  onClose,
  onSave,
}: {
  open: boolean;
  busy: boolean;
  suggested: string;
  onClose: () => void;
  onSave: (name: string) => Promise<string | null>;
}) {
  const t = useT('reports');
  const [name, setName] = useState(suggested);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setName(suggested);
      setError(null);
    }
  }, [open, suggested]);
  const submit = async () => {
    if (name.trim() === '') {
      setError(t('cfg.nameError'));
      return;
    }
    setError(await onSave(name.trim()));
  };
  return (
    <Dialog open={open} onClose={onClose} title={t('cfg.saveTitle')} description={t('cfg.saveBody')} confirmLabel={t('cfg.saveConfirm')} confirmLoading={busy} onConfirm={() => void submit()}>
      <Field label={t('cfg.name')} error={error ?? undefined}>
        <Input
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void submit();
            }
          }}
        />
      </Field>
    </Dialog>
  );
}
