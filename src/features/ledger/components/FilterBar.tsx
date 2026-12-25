// La cabecera de Movimientos: el nombre, que es también la vista guardada que se está viendo, y una fila con el periodo, buscar y
// los filtros. Los criterios puestos (`Filters`) van aparte, junto a la lista: ponerlos o quitarlos no mueve las cifras.
import { useMemo, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { Bookmark, BookOpenText, Check, ChevronDown, Pencil, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { DateRange, SavedView, TxFilter } from '../../../core';
import { errorMessage } from '../../../app/data/errorMessage';
import { useMoneyFormat, useSpaceClock, useViews, useWorkspaceId } from '../../../app/data/hooks';
import { normalizeFilter, sameFilter } from '../../../app/data/txFilterUrl';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Button, Chip, Dialog, Field, FilterChips, Input, Menu, PageHeader, PeriodPicker } from '../../../ui';
import { filterChips } from '../logic/filterChips';
import { useCurrency, useFilterNames, useLookups } from '../data';
import { FilterSheet, type FilterSection } from './FilterSheet';
import { SearchBox } from './SearchBox';
import type { TypedSearch } from './useTypedSearch';

const PRESETS = ['today', 'this_week', 'this_month', 'last_month', 'last_30_days', 'this_quarter', 'this_year', 'last_year', 'all'] as const;

type SetFilter = (f: TxFilter, how?: { replace?: boolean }) => void;

export interface FilterBarProps {
  title: string;
  bare?: boolean;
  /** Lo que se hace con la pantalla entera. */
  actions: ReactNode;
  filter: TxFilter;
  setFilter: SetFilter;
  defaultPeriod: DateRange;
  search: Ref<HTMLInputElement>;
  typed: TypedSearch;
  /** La hoja de filtros: también la abren las cabeceras de la tabla. */
  sheet: readonly [FilterSection | null, (section: FilterSection | null) => void];
}

/**
 * La cabecera de Movimientos en sus tres estados, siempre en este sitio: así no pierde el foco al llegar los datos. `bare`:
 * aún no se sabe qué hay o el libro cabe en una hoja, y no hay nada que filtrar; `actions` es lo único que se ofrece.
 */
export function FilterBar({ bare = false, title, actions, filter, setFilter, defaultPeriod, search, typed, sheet: [section, setSection] }: FilterBarProps) {
  const t = useT();
  const currency = useCurrency();
  const today = useToday();
  const { accounts, fields } = useLookups();
  const { views, active } = useSavedViews(filter);
  return (
    <>
      <PageHeader
        title={bare ? title : (active?.name ?? title)}
        {...(bare || views.length === 0 ? {} : { titleMenu: <ViewTitle title={title} views={views} active={active} onPick={(f) => setFilter(f ?? { period: defaultPeriod })} /> })}
        actions={actions}
        {...(bare ? {} : {
          className: 'lg-head',
          tools: (
            <div className="lg-find">
              <PeriodPicker value={filter.period ?? defaultPeriod} onChange={(p) => setFilter({ ...filter, period: p })} today={today} presets={PRESETS} />
              <SearchBox ref={search} value={filter.text ?? ''} onChange={(text) => typed.write(text, { replace: true })} />
              <Chip icon={SlidersHorizontal} onClick={() => setSection('all')} aria-haspopup="dialog" aria-label={t('ledger.filter.button')} className="lg-filters">
                <span>{t('ledger.filter.button')}</span>
              </Chip>
            </div>
          ),
        })}
      />
      {bare ? null : (
        <FilterSheet
          section={section}
          filter={filter}
          accounts={accounts}
          fields={fields}
          minorDigits={currency.minorDigits}
          onChange={(f) => setFilter(f, { replace: true })}
          onClear={typed.clear}
          onClose={() => setSection(null)}
        />
      )}
    </>
  );
}

/** Los criterios puestos, que se leen como una frase, y guardarlos como vista. */
export function Filters({ filter, setFilter, typed, onSection, onSearch }: { filter: TxFilter; setFilter: SetFilter; typed: TypedSearch; onSection: (section: FilterSection) => void; onSearch: () => void }) {
  const t = useT();
  const { accounts, fields } = useLookups();
  const money = useMoneyFormat();
  const names = useFilterNames(filter);
  const currency = useCurrency();
  const today = useToday();
  const { rules } = useSpaceClock();
  const chips = filterChips(filter, { accounts, fields, money, date: formatDate, t, names, today, currency, rules });
  if (chips.length === 0) return null;
  return (
    <FilterChips
      filters={chips.map((c) => {
        // Las fichas de lo escrito (palabras, montos y fechas) llevan al campo; quitar una es escribir sin ese trozo.
        const said = c.id.startsWith('text');
        return {
          id: c.id,
          label: c.lead,
          value: c.value,
          onOpen: () => (said ? onSearch() : onSection(sectionOf(c.id))),
          onRemove: () => (said ? typed.write(c.without.text ?? '') : setFilter(c.without)),
        };
      })}
      onClear={typed.clear}
      actions={<SaveView filter={filter} />}
    />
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

/** El nombre de la pantalla. Con vistas guardadas se abre: están ahí, y la que se está viendo le da el nombre. */
function ViewTitle({ title, views, active, onPick }: { title: string; views: readonly SavedView<'filter'>[]; active: SavedView<'filter'> | null; onPick: (filter: TxFilter | null) => void }) {
  const t = useT();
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

  return (
    <>
      <Menu
        className="lg-title"
        label={active?.name ?? title}
        items={[
          { id: 'all', label: t('ledger.views.all'), icon: active === null ? Check : BookOpenText, onSelect: () => onPick(null) },
          ...views.map((v) => ({ id: v.id, label: v.name, icon: active?.id === v.id ? Check : Bookmark, onSelect: () => onPick(viewFilter(v)) })),
          ...(active === null
            ? []
            : [
                { id: 'rename', label: t('ledger.views.rename'), icon: Pencil, onSelect: () => setDialog({ mode: 'rename' as const, view: active }) },
                { id: 'remove', label: t('ledger.views.remove'), icon: Trash2, tone: 'danger' as const, onSelect: () => setDialog({ mode: 'remove' as const, view: active }) },
              ]),
        ]}
        trigger={(p) => (
          <button type="button" className="lg-title__open ui-state" {...p}>
            {active?.name ?? title}
            <ChevronDown aria-hidden="true" />
          </button>
        )}
      />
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
    </>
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
