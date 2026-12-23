// Qué se está viendo: el periodo, lo buscado y los criterios puestos, que se leen como una frase. Y las vistas guardadas.
import { useMemo, useState, type FormEvent } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import type { DateRange, SavedView, TxFilter } from '../../../core';
import { errorMessage } from '../../../app/data/errorMessage';
import { ExportButton } from '../../../app/data/ExportButton';
import { useMoneyFormat, useViews, useWorkspaceId } from '../../../app/data/hooks';
import { normalizeFilter, sameFilter } from '../../../app/data/txFilterUrl';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Button, Chip, Dialog, Field, FilterChips, Input, Menu, PeriodPicker } from '../../../ui';
import { filterChips } from '../logic/filterChips';
import { useCurrency, useExportSource, useFilterNames, useLookups } from '../data';
import { FilterSheet, type FilterSection } from './FilterSheet';
import { SearchBox } from './SearchBox';

const PRESETS = ['today', 'this_week', 'this_month', 'last_month', 'last_30_days', 'this_quarter', 'this_year', 'last_year', 'all'] as const;

export interface FilterBarProps {
  filter: TxFilter;
  setFilter: (f: TxFilter, how?: { replace?: boolean }) => void;
  defaultPeriod: DateRange;
  fixedAccountId?: string;
  /** Vistas guardadas (solo en Movimientos). */
  views?: boolean;
  /** Exportar aquí mismo, con este nombre. Sin él, lo pone la cabecera de la pantalla. */
  exportName?: string;
  /** La hoja de filtros, si también la abre otro: las cabeceras de la tabla. */
  sheet?: readonly [FilterSection | null, (section: FilterSection | null) => void];
}

export function FilterBar({ filter, setFilter, defaultPeriod, fixedAccountId, views = false, exportName, sheet }: FilterBarProps) {
  const t = useT();
  const currency = useCurrency();
  const today = useToday();
  const { accounts, fields } = useLookups();
  const own = useState<FilterSection | null>(null);
  const [section, setSection] = sheet ?? own;
  const money = useMoneyFormat();
  const names = useFilterNames(filter);
  const source = useExportSource();
  const chips = filterChips(filter, { accounts, fields, money, date: formatDate, t, names, ...(fixedAccountId === undefined ? {} : { fixedAccountId }) });
  const clear = () => setFilter({ period: filter.period ?? defaultPeriod, ...(fixedAccountId === undefined ? {} : { accountIds: [fixedAccountId] }) });

  return (
    <div className="lg-bar">
      <div className="lg-bar__row lg-scroll">
        <PeriodPicker value={filter.period ?? defaultPeriod} onChange={(p) => setFilter({ ...filter, period: p })} today={today} presets={PRESETS} />
        <Chip icon={SlidersHorizontal} onClick={() => setSection('all')} aria-haspopup="dialog" className="lg-filters">
          {t('ledger.filter.button')}
        </Chip>
        <SearchBox value={filter.text ?? ''} onChange={(text) => setFilter({ ...filter, text }, { replace: true })} />
        {exportName === undefined ? null : <ExportButton source={source(exportName, { filter })} className="lg-export" />}
        {views ? <SavedViews filter={filter} onPick={(f) => setFilter(f ?? { period: defaultPeriod })} /> : null}
      </div>
      {chips.length > 0 ? (
        <div className="lg-bar__row lg-scroll">
          <FilterChips
            filters={chips.map((c) => ({ id: c.id, label: c.lead, value: c.value, onOpen: () => setSection(sectionOf(c.id)), onRemove: () => setFilter(c.without) }))}
            onClear={clear}
          />
          {views ? <SaveView filter={filter} /> : null}
        </div>
      ) : null}
      <FilterSheet
        section={section}
        filter={filter}
        accounts={accounts}
        fields={fields}
        fixedAccount={fixedAccountId !== undefined}
        minorDigits={currency.minorDigits}
        onChange={(f) => setFilter(f, { replace: true })}
        onClear={clear}
        onClose={() => setSection(null)}
      />
    </div>
  );
}

/** Tocar un trozo de la frase abre los filtros por él. */
const SECTIONS: Partial<Record<string, FilterSection>> = { accountIds: 'account', amount: 'amount', kinds: 'kind', status: 'status', taxIds: 'taxes', incomplete: 'flags', receiptMissing: 'flags', hasAttachment: 'flags', reconciled: 'flags' };
const sectionOf = (chip: string): FilterSection => (chip.startsWith('field:') ? chip.slice('field:'.length) : (SECTIONS[chip] ?? 'all'));

// ── Vistas guardadas (filtros) ──────────────────────────────────────────────────────────

function viewFilter(view: SavedView<'filter'>): TxFilter {
  const f = view.recipe.filter;
  return normalizeFilter({ ...f, period: f.period ?? { preset: 'all' } });
}

/** Las vistas guardadas y la que se está viendo. */
function useSavedViews(filter: TxFilter) {
  const views = useViews('filter').data;
  return useMemo(() => ({ views: views ?? [], active: views?.find((v) => sameFilter(viewFilter(v), filter)) ?? null }), [views, filter]);
}

/** Tocar una la abre; tocar la que se está viendo la quita. */
function SavedViews({ filter, onPick }: { filter: TxFilter; onPick: (filter: TxFilter | null) => void }) {
  const t = useT();
  const { views, active } = useSavedViews(filter);
  const [dialog, setDialog] = useState<{ mode: 'rename' | 'remove'; view: SavedView<'filter'> } | null>(null);
  const rename = useCuadraMutation((c, input: { id: string; name: string }) => c.views.update(input.id, { name: input.name }), {
    successToast: 'ledger.views.renamed',
    errorToast: false,
  });
  const remove = useCuadraMutation(
    async (c, id: string) => {
      await c.views.remove(id);
      return { value: id, warnings: [], auditActionId: null };
    },
    { successToast: 'ledger.views.removed' },
  );

  if (views.length === 0) return null;
  return (
    <div className="lg-views" role="group" aria-label={t('ledger.views.label')}>
      <div className="lg-views__scroll lg-scroll">
        {views.map((v) => (
          <Chip key={v.id} selected={active?.id === v.id} onClick={() => onPick(active?.id === v.id ? null : viewFilter(v))}>
            {v.name}
          </Chip>
        ))}
      </div>
      {active === null ? null : (
        <Menu
          label={t('ledger.views.menu', { name: active.name })}
          items={[
            { id: 'rename', label: t('ledger.views.rename'), onSelect: () => setDialog({ mode: 'rename', view: active }) },
            { id: 'remove', label: t('ledger.views.remove'), tone: 'danger', onSelect: () => setDialog({ mode: 'remove', view: active }) },
          ]}
        />
      )}
      {dialog === null ? null : dialog.mode === 'remove' ? (
        <Dialog
          open
          variant="destructive"
          onClose={() => setDialog(null)}
          title={t('ledger.views.removeTitle', { name: dialog.view.name })}
          description={t('ledger.views.removeText')}
          confirmLabel={t('ledger.views.remove')}
          confirmLoading={remove.isPending}
          onConfirm={() => remove.mutate(dialog.view.id, { onSettled: () => setDialog(null) })}
        />
      ) : (
        <NameDialog
          title={t('ledger.views.renameTitle')}
          confirm={t('ledger.views.rename')}
          initial={dialog.view.name}
          busy={rename.isPending}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => void (await rename.mutateAsync({ id: dialog.view.id, name }))}
        />
      )}
    </div>
  );
}

/** Guardar los criterios puestos, junto a la frase que los dice. */
function SaveView({ filter }: { filter: TxFilter }) {
  const t = useT();
  const ws = useWorkspaceId();
  const { active } = useSavedViews(filter);
  const [open, setOpen] = useState(false);
  const save = useCuadraMutation((c, name: string) => c.views.save({ workspaceId: ws, name, recipe: { v: 1, kind: 'filter', filter: normalizeFilter(filter) } }), {
    successToast: (v) => ({ key: 'ledger.views.saved', params: { name: v.name } }),
    errorToast: false,
  });
  if (active !== null && !open) return null;
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        {t('ledger.views.save')}
      </Button>
      {open ? (
        <NameDialog
          title={t('ledger.views.saveTitle')}
          confirm={t('ledger.views.save')}
          initial=""
          busy={save.isPending}
          onClose={() => setOpen(false)}
          onSubmit={async (name) => void (await save.mutateAsync(name))}
        />
      ) : null}
    </>
  );
}

function NameDialog({ title, confirm, initial, busy, onClose, onSubmit }: { title: string; confirm: string; initial: string; busy: boolean; onClose: () => void; onSubmit: (name: string) => Promise<void> }) {
  const t = useT();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (name.trim() === '') {
      setError(t('errors.name_required'));
      return;
    }
    try {
      await onSubmit(name.trim());
      onClose();
    } catch (err) {
      setError(errorMessage(err, t));
    }
  };
  return (
    <Dialog open onClose={onClose} title={title} confirmLabel={confirm} onConfirm={() => void submit()} confirmLoading={busy}>
      <form onSubmit={(e) => void submit(e)}>
        <Field label={t('ledger.views.name')} error={error ?? undefined}>
          <Input value={name} onChange={(e) => setName(e.currentTarget.value)} placeholder={t('ledger.views.nameExample')} autoComplete="off" />
        </Field>
      </form>
    </Dialog>
  );
}
