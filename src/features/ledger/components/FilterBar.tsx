// La cabecera de Movimientos: qué se está viendo (el periodo, lo buscado, las vistas guardadas) y, debajo, los criterios puestos,
// que se leen como una frase.
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';
import type { DateRange, SavedView, TxFilter } from '../../../core';
import { errorMessage } from '../../../app/data/errorMessage';
import { useMoneyFormat, useSpaceClock, useViews, useWorkspaceId } from '../../../app/data/hooks';
import { normalizeFilter, sameFilter } from '../../../app/data/txFilterUrl';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Button, Chip, Dialog, Field, FilterChips, Input, Menu, PageHeader, PeriodPicker } from '../../../ui';
import { filterChips, isDateLimited, spaceNames, withSearchText } from '../logic/filterChips';
import { useCurrency, useFilterNames, useLookups } from '../data';
import { FilterSheet, type FilterSection } from './FilterSheet';
import { SearchBox } from './SearchBox';

const PRESETS = ['today', 'this_week', 'this_month', 'last_month', 'last_30_days', 'this_quarter', 'this_year', 'last_year', 'all'] as const;

export interface FilterBarProps {
  title: string;
  /** Lo que se hace con la pantalla entera. */
  actions: ReactNode;
  filter: TxFilter;
  setFilter: (f: TxFilter, how?: { replace?: boolean }) => void;
  defaultPeriod: DateRange;
  /** La hoja de filtros: también la abren las cabeceras de la tabla. */
  sheet: readonly [FilterSection | null, (section: FilterSection | null) => void];
}

export function FilterBar({ title, actions, filter, setFilter, defaultPeriod, sheet: [section, setSection] }: FilterBarProps) {
  const t = useT();
  const currency = useCurrency();
  const today = useToday();
  const { accounts, fields } = useLookups();
  const [seeking, setSeeking] = useState(false);
  const seek = useRef<HTMLButtonElement>(null);
  const seekTo = (open: boolean, byKey = false) => {
    setSeeking(open);
    // Donde buscar es un icono, el foco vuelve a él; a lo ancho no se ve y el foco se queda en el campo.
    if (byKey) requestAnimationFrame(() => seek.current?.focus());
  };
  const money = useMoneyFormat();
  const names = useFilterNames(filter);
  const clock = useSpaceClock();
  const chips = filterChips(filter, { accounts, fields, money, date: formatDate, t, names, today, currency, rules: clock.rules });
  // El periodo que había antes de que una fecha escrita abriera «Todo»; vale mientras lo buscado sea lo que lo abrió.
  const memo = useRef<{ text: string; before: DateRange | null }>({ text: '', before: null });
  const before = () => (memo.current.text === (filter.text ?? '') ? memo.current.before : null);
  const search = (text: string, how?: { replace?: boolean }) => {
    const next = withSearchText(filter, text, clock, before(), spaceNames(accounts, fields));
    memo.current = { text: next.filter.text ?? '', before: next.before };
    setFilter(next.filter, how);
  };
  const clear = () => {
    const period = (isDateLimited(filter) ? null : before()) ?? filter.period ?? defaultPeriod;
    memo.current = { text: '', before: null };
    setFilter({ period });
  };

  return (
    <div className="lg-bar">
      {/* Una sola fila: el mes, los filtros, buscar y las vistas. A lo ancho, junto al título. En el teléfono se desliza, y buscar la ocupa entera mientras se escribe. */}
      <PageHeader
        title={title}
        actions={actions}
        className="lg-head"
        tools={
          <div className="lg-bar__row lg-bar__row--what lg-scroll" data-seeking={seeking || undefined}>
            <PeriodPicker value={filter.period ?? defaultPeriod} onChange={(p) => setFilter({ ...filter, period: p })} today={today} presets={PRESETS} />
            <Chip icon={SlidersHorizontal} onClick={() => setSection('all')} aria-haspopup="dialog" className="lg-filters">
              {t('ledger.filter.button')}
            </Chip>
            <Chip ref={seek} icon={Search} aria-label={t('ledger.search.open')} onClick={() => setSeeking(true)} className="lg-seek" />
            <SearchBox value={filter.text ?? ''} onChange={(text) => search(text, { replace: true })} open={seeking} onOpen={seekTo} />
            <SavedViews filter={filter} onPick={(f) => setFilter(f ?? { period: defaultPeriod })} />
          </div>
        }
      />
      {chips.length > 0 ? (
        <div className="lg-bar__row lg-scroll">
          <FilterChips
            filters={chips.map((c) => {
              const said = c.id.startsWith('text');
              return {
                id: c.id,
                label: c.lead,
                value: c.value,
                onOpen: () => (said ? setSeeking(true) : setSection(sectionOf(c.id))),
                onRemove: () => (said ? search(c.without.text ?? '') : setFilter(c.without)),
              };
            })}
            onClear={clear}
          />
          <SaveView filter={filter} />
        </div>
      ) : null}
      <FilterSheet
        section={section}
        filter={filter}
        accounts={accounts}
        fields={fields}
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
