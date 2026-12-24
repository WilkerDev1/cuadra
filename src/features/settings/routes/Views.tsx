// ajustes/vistas: las guardadas en Movimientos, Resumen e Informes. Al tocar una se abre lo suyo; del asa se ordenan.
import { Bookmark, ChartColumnBig, Copy, ExternalLink, FileText, Filter, PieChart, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { describeFilter, type Account, type Currency, type Field, type Id, type SavedView, type TxFilter, type Warning } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useAccounts, useFields, useSetting, useViews, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { useReversible } from '../../../app/data/useReversible';
import { resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { Start, type StartItem } from '../../../app/registry/start';
import { AutoText, FoldRow, SettingGroup, SettingsPage, SortGrip, useSortable } from '../../../app/settings';
import { useT } from '../../../i18n';
import { Button, FEW, FieldGroup } from '../../../ui';
import { Gate } from '../components/Load';
import { labelKey } from '../lib/fieldRules';
import '../settings.css';

type Kind = 'filter' | 'summary' | 'report';
const KIND: Record<Kind, { icon: LucideIcon; path: (id: Id) => string }> = {
  filter: { icon: Bookmark, path: (id) => `movimientos?vista=${encodeURIComponent(id)}` },
  summary: { icon: PieChart, path: (id) => `resumen?vista=${encodeURIComponent(id)}` },
  report: { icon: FileText, path: (id) => `informes/${encodeURIComponent(id)}` },
};

export function Component() {
  const t = useT('settings');
  const filters = useViews('filter');
  const summaries = useViews('summary');
  const reports = useViews('report');
  const fields = useFields({ includeInactive: true });
  const accounts = useAccounts({ includeArchived: true });
  const currency = useWorkspace().data?.currency;
  const [locale] = useSetting('locale');
  const ws = useWorkspaceId();
  // Lo que aún no tiene ninguna, por si se quiere una: se guarda en su pantalla.
  const places: Array<{ kind: Kind; views: unknown[] | undefined; item: StartItem }> = [
    { kind: 'filter', views: filters.data, item: { id: 'filter', label: t('views.kind.filter'), icon: Filter, tint: 6, to: resolveTo('workspace', 'movimientos', ws) } },
    { kind: 'summary', views: summaries.data, item: { id: 'summary', label: t('views.kind.summary'), icon: ChartColumnBig, tint: 3, to: resolveTo('workspace', 'resumen', ws) } },
    { kind: 'report', views: reports.data, item: { id: 'report', label: t('views.kind.report'), icon: FileText, tint: 5, to: resolveTo('workspace', 'informes', ws) } },
  ];
  const total = places.reduce((sum, p) => sum + (p.views?.length ?? 0), 0);
  const missing = places.filter((p) => p.views?.length === 0).map((p) => p.item);
  const ctx = { fields: fields.data ?? [], accounts: accounts.data ?? [], ...(currency === undefined ? {} : { currency }), ...(locale === undefined ? {} : { locale }) };
  return (
    <SettingsPage section="views">
      <Gate queries={[filters, summaries, reports, fields, accounts]}>
        <ViewsOf kind="filter" views={toRows(filters.data)} ctx={ctx} />
        <ViewsOf kind="summary" views={toRows(summaries.data)} ctx={ctx} />
        <ViewsOf kind="report" views={toRows(reports.data)} ctx={ctx} />
        {total === 0 ? (
          <Start ask={t('views.start')} said={t('views.none')} items={missing} />
        ) : total <= FEW && missing.length > 0 ? (
          <Start ask={t('views.more')} items={missing} more />
        ) : null}
      </Gate>
    </SettingsPage>
  );
}

/** Lo que esta pantalla necesita de una vista, sea del tipo que sea. */
interface ViewRow {
  id: string;
  name: string;
  warnings: Warning[];
  filter: TxFilter;
}
type AnyView = Pick<SavedView, 'id' | 'name' | 'warnings'> & { recipe: { filter: TxFilter } };
const toRows = (views: readonly AnyView[] | undefined): ViewRow[] => (views ?? []).map((v) => ({ id: v.id, name: v.name, warnings: v.warnings, filter: v.recipe.filter }));
/** Le falta un campo o una opción que ya no existe: enseña menos de lo que dice. Un campo apagado sigue filtrando bien. */
const isBroken = (view: ViewRow) => view.warnings.some((w) => w.code === 'field_missing' || w.code === 'option_missing');

function ViewsOf({ kind, views, ctx }: { kind: Kind; views: ViewRow[]; ctx: { fields: Field[]; accounts: Account[]; currency?: Currency; locale?: string } }) {
  const t = useT('settings');
  const ws = useWorkspaceId();
  const go = useGo();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const [open, setOpen] = useState<string | null>(null);
  const sort = useSortable({
    items: views,
    onOrder: (next) =>
      reversible(async () => {
        await cuadra.views.reorder(ws, kind, next);
        return () => cuadra.views.reorder(ws, kind, views.map((v) => v.id));
      }),
  });
  if (views.length === 0) return null;
  const { icon: Icon, path } = KIND[kind];

  const rename = (view: ViewRow, name: string) =>
    reversible(
      async () => {
        await cuadra.views.update(view.id, { name });
        return () => cuadra.views.update(view.id, { name: view.name });
      },
      { key: 'settings.views.renamed', params: { name } },
    );
  const duplicate = (view: ViewRow) =>
    reversible(async () => {
      const { value } = await cuadra.views.duplicate(view.id);
      setOpen(value.id);
      return () => cuadra.views.remove(value.id);
    });
  const remove = (view: ViewRow) =>
    reversible(
      async () => {
        await cuadra.views.remove(view.id);
        return () => cuadra.views.restore(view.id);
      },
      { key: 'settings.views.deleted', params: { name: view.name } },
    );

  return (
    <>
      <SettingGroup title={t(`views.kind.${kind}`)}>
        {sort.items.map((view) => (
          <FoldRow
            key={view.id}
            lead={isBroken(view) ? <TriangleAlert aria-hidden="true" className="ajfold__icon ajfold__warn" /> : <Icon aria-hidden="true" className="ajfold__icon" />}
            title={view.name}
            hint={isBroken(view) ? t('views.warn') : describeFilter(view.filter, ctx).join(' · ') || t('views.noFilters')}
            open={open === view.id}
            onOpen={(on) => setOpen(on ? view.id : null)}
            sort={sort.itemProps(view.id)}
            {...(views.length > 1 ? { control: <SortGrip bind={sort.grip(view.id)} /> } : {})}
          >
            <FieldGroup>
              <AutoText
                label={t('field.name')}
                value={view.name}
                check={(v) => (v === '' ? t('new.nameRequired') : views.some((o) => o.id !== view.id && labelKey(o.name) === labelKey(v)) ? t('views.duplicateName') : null)}
                onSave={(name) => rename(view, name)}
              />
            </FieldGroup>
            <div className="set-actions">
              <Button variant="secondary" icon={ExternalLink} onClick={() => go(`/e/${ws}/${path(view.id)}`)}>
                {t('views.open')}
              </Button>
              <Button variant="secondary" icon={Copy} onClick={() => void duplicate(view)}>
                {t('views.duplicate')}
              </Button>
              <Button variant="danger" icon={Trash2} onClick={() => void remove(view)}>
                {t('views.delete')}
              </Button>
            </div>
          </FoldRow>
        ))}
      </SettingGroup>
      {sort.status}
    </>
  );
}
