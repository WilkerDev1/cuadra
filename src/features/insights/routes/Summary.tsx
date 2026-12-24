// El Resumen: una cifra que contesta, el dibujo de qué la hizo y el camino para abrirla por dentro, parte a parte, hasta
// los movimientos. Todo vive en la dirección; una vista guardada es la base y la dirección lleva lo que cambia encima.
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ChartNoAxesCombined, ChevronLeft, ChevronRight, Save, SlidersHorizontal, Table2, X } from 'lucide-react';
import { resolvePeriod } from '../../../core';
import type { DateRange, Field, GroupBy, SavedView } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useAccounts, useCurrency, useFieldDimensions, useSpaceClock, useSpaceProfile, useViews, useWorkspaceId } from '../../../app/data/hooks';
import { ANALYSIS_PRESETS, namedPeriod, periodDates, periodText } from '../../../app/data/period';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { firstRows, isYoung } from '../../../app/data/young';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { Banner, Button, Chip, EmptyState, FilterChips, IconButton, Menu, PageHeader, PeriodPicker, Select, Skeleton, type ActiveFilter, type MenuItem, type SelectOption } from '../../../ui';
import { Drawing } from '../components/Drawing';
import { Early } from '../components/Early';
import { Figure } from '../components/Figure';
import { FiltersSheet } from '../components/FiltersSheet';
import { Moves } from '../components/Moves';
import { Shelf } from '../components/Shelf';
import { SmallSpendSection } from '../components/SmallSpend';
import { readTable, TableView } from '../components/TableView';
import { useViewActions } from '../components/Views';
import { useAnswer } from '../data';
import { boolValue, removeField, selectedOptions } from '../model/filters';
import { back, enter, partsOf, stepRange, within, type Part, type Span } from '../model/look';
import { buildPoints, previousTotal } from '../model/series';
import { summarySheet } from '../model/sheet';
import {
  cleanFilters,
  fromRecipe,
  groupParam,
  hasFilters,
  isTime,
  mergeState,
  normalizeState,
  openingState,
  parseGroupParam,
  parseParams,
  sameGroup,
  sameState,
  TIME_UNITS,
  toParams,
  type Filters,
  type SummaryState,
} from '../model/state';
import '../insights.css';

type Dimension = Field & { groupable: boolean; filterable: boolean };
/** Cuántos movimientos se miran para saber si el libro acaba de empezar. */
const LATEST = 10;
/** Quien no vende pregunta primero en qué se le fue. */
const HOMES: ReadonlySet<string | null> = new Set(['personal', 'blanco', null]);

export function Component() {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const [sp, setSp] = useSearchParams();
  const views = useViews('summary');
  const accounts = useAccounts({ includeArchived: true });
  const dims = useFieldDimensions();
  const currency = useCurrency();
  const today = useToday();
  const clock = useSpaceClock();
  const { templateId, rules } = useSpaceProfile();
  const size = useBreakpoint();
  const compact = size === 'compact';
  const wide = atLeast(size, 'expanded');
  const [filtersOpen, setFiltersOpen] = useState(false);

  // ── Estado: vista guardada (base) + lo que trae la dirección ──────────────────────
  const { viewId, table, patch } = useMemo(() => parseParams(sp), [sp]);
  const view: SavedView<'summary'> | null = viewId === null ? null : (views.data?.find((v) => v.id === viewId) ?? null);
  const viewMissing = viewId !== null && views.isSuccess && view === null;
  const fields: Dimension[] = useMemo(() => dims.data ?? [], [dims.data]);
  const opening = useMemo(
    () => openingState({ categoryId: fields.find((f) => f.role === 'category' && f.active)?.id, sells: !HOMES.has(templateId), today, monthStart: rules.monthStart }),
    [fields, templateId, today, rules],
  );
  const base = useMemo(() => normalizeState(view === null ? opening : fromRecipe(view.recipe), dims.data).state, [view, opening, dims.data]);
  const { state, missingFields } = normalizeState(mergeState(base, patch), dims.data);
  const dirty = view !== null && !sameState(state, base);
  const fieldMissing = missingFields.length > 0 || (view?.warnings ?? []).some((w) => w.code === 'field_missing');

  // Dos cambios seguidos, antes de que la dirección vuelva a pintar, se suman: el segundo no deshace el primero.
  const seen = useRef(sp);
  const latest = useRef(sp);
  if (seen.current !== sp) {
    seen.current = sp;
    latest.current = sp;
  }
  /** `deeper`: entrar en algo deja su paso atrás; cambiar cómo se mira, no. */
  const update = (next: Partial<SummaryState>, { deeper = false, asTable = table }: { deeper?: boolean; asTable?: boolean } = {}) => {
    const current = normalizeState(mergeState(base, parseParams(latest.current).patch), dims.data).state;
    const params = toParams(normalizeState({ ...current, ...next }, dims.data).state, view?.id ?? null, asTable);
    latest.current = params;
    setSp(params, { replace: !deeper, preventScrollReset: true });
  };

  // ── Datos ──────────────────────────────────────────────────────────────────────────
  // Con un libro que empieza no se suma ni se compara; con filtros o una vista abierta, sí se hace lo que se pidió.
  const latestRows = useCuadraQuery(queryDefs.transactions(ws, { period: { preset: 'all' } }, { limit: LATEST, sort: { by: 'date', dir: 'desc' } }));
  const { answer, failed, retry } = useAnswer(state, fields);
  const measure = answer?.state.measure === state.measure || answer === null ? state.measure : answer.state.measure;
  const parts = useMemo(() => (answer === null ? [] : partsOf(answer.groups, answer.before?.groups ?? null, measure)), [answer, measure]);

  // ── Rótulos ────────────────────────────────────────────────────────────────────────
  const groupLabel = (g: GroupBy): string => (g.by === 'period' ? t(`insights.group.${g.unit}`) : g.by === 'field' ? (fields.find((f) => f.id === g.fieldId)?.label ?? '') : t(`insights.group.${g.by}`));
  /** El nombre de un paso: el de la opción, la cuenta o el tipo. */
  const stepLabel = (g: GroupBy, key: string | null): string => {
    if (key === null) return t('insights.without', { field: groupLabel(g).toLocaleLowerCase() });
    if (g.by === 'account') return accounts.data?.find((a) => a.id === key)?.name ?? '';
    if (g.by === 'kind') return t(key === 'income' ? 'insights.filters.in' : 'insights.filters.out');
    const f = g.by === 'field' ? fields.find((x) => x.id === g.fieldId) : undefined;
    return f?.type === 'bool' ? `${f.label}: ${t(key === 'true' ? 'insights.filters.yes' : 'insights.filters.no')}` : (f?.options.find((o) => o.id === key)?.label ?? key);
  };
  const nameOf = (p: Pick<Part, 'key' | 'label'>) => (p.key === null && answer?.by != null ? stepLabel(answer.by, null) : p.label);
  const title = view?.name ?? t('insights.title');

  // ── Por qué se reparte ─────────────────────────────────────────────────────────────
  const groupOptions: SelectOption[] = [
    ...fields.filter((f) => f.groupable && (f.active || sameGroup(state.groupBy, { by: 'field', fieldId: f.id }))).map((f) => ({ value: `campo:${f.id}`, label: f.label })),
    { value: 'cuenta', label: t('insights.group.account') },
    ...(state.measure === 'in' || state.measure === 'out' ? [] : [{ value: 'tipo', label: t('insights.group.kind') }]),
    ...TIME_UNITS.map((u) => ({ value: groupParam({ by: 'period', unit: u }), label: t(`insights.group.${u}`) })),
  ];
  const splitOptions = groupOptions.filter((o) => {
    const g = parseGroupParam(o.value);
    return g !== null && !sameGroup(g, state.groupBy) && !(isTime(g) && isTime(state.groupBy));
  });

  // ── Filtros puestos ────────────────────────────────────────────────────────────────
  const setFilters = (f: Filters) => update({ filters: cleanFilters(f) });
  const active = activeFilters(state.filters, { t, fields, accountName: (id) => accounts.data?.find((a) => a.id === id)?.name ?? '…', open: () => setFiltersOpen(true), set: setFilters });

  // ── Vistas ─────────────────────────────────────────────────────────────────────────
  const openView = (id: string | null) => {
    setSp(id === null ? toParams(state, null, table) : new URLSearchParams({ vista: id }));
    if (id !== null) window.scrollTo({ top: 0 });
  };
  const saved = useViewActions({ ws, view, dirty, state, filter: within(state, { fields, clock }), onOpen: openView });

  // ── Moverse ────────────────────────────────────────────────────────────────────────
  const setSpan = (span: Span, deeper = true) => update({ period: namedPeriod(span, today, rules) }, { deeper });
  const onEnter = (part: Part, side?: 'in' | 'out') => {
    if (answer === null || answer.by === null) return;
    const way = side ?? (measure === 'net' ? (part.group.outMinor > part.group.inMinor ? 'out' : 'in') : measure);
    update({ ...enter(state, answer.by, part.key, fields), measure: way, drawing: 'auto' }, { deeper: true });
  };
  const resolved = resolvePeriod(state.period, clock);
  const range = resolved.from === null || resolved.to === null ? null : { from: resolved.from, to: resolved.to };
  const next = range === null ? null : stepRange(range, 1, rules);
  const step = (way: -1 | 1) => (range === null ? undefined : setSpan(stepRange(range, way, rules), false));
  const pickPeriod = (period: DateRange) => update({ period });

  // ── Exportar ───────────────────────────────────────────────────────────────────────
  const source: ExportSource = {
    // El archivo se nombra con las fechas que cuenta, las mismas de la pantalla.
    name: answer === null ? title : `${title} ${periodText(periodDates(state.period, today, rules).from, answer.counted.to)}`,
    sheets: async () => {
      const read = await readTable(cuadra, ws, state, fields, clock);
      const points = buildPoints(read.now.groups, state.measure, read.before?.groups ?? null, isTime(read.groupBy) ? read.groupBy.unit : null);
      const total = previousTotal(read.before?.groups ?? null, state.measure);
      return [
        summarySheet({
          result: read.now,
          currency,
          groupHeader: groupLabel(read.groupBy),
          ...(state.split === null ? {} : { splitHeader: groupLabel(state.split) }),
          name: title,
          ...(total === null ? {} : { compare: { header: `${t('insights.table.previous')} (${t(`insights.measure.${state.measure}`)})`, points, total, money: state.measure !== 'count' } }),
        }),
      ];
    },
  };

  const plain = viewId === null && !hasFilters(state.filters) && state.path.length === 0;
  if (plain && !latestRows.isError && (latestRows.data === undefined || isYoung(latestRows.data.items, LATEST)))
    return (
      <div className="ins">
        <PageHeader title={title} />
        {latestRows.data === undefined ? <Skeleton rows={6} /> : <Early rows={firstRows(latestRows.data.items)} />}
      </div>
    );

  // En el teléfono la barra es del nombre del libro: la tabla y los filtros van en el ⋯.
  const tableItem: MenuItem = { id: 'table', label: t(table ? 'insights.table.hide' : 'insights.table.show'), icon: table ? ChartNoAxesCombined : Table2, onSelect: () => update({}, { asTable: !table }) };
  const filterItem: MenuItem = { id: 'filters', label: t('insights.filters.edit'), icon: SlidersHorizontal, onSelect: () => setFiltersOpen(true) };
  // Dentro de algo que nadie llevaba con nombre («sin persona») no hay más que abrir: van los movimientos.
  const leaf = answer !== null && answer.state.path.length > 0 && (answer.state.groupBy === null || (answer.by !== null && parts.length <= 1 && (parts[0]?.key ?? null) === null));
  const empty = answer !== null && answer.flows.count === 0 && answer.before?.flows.count === 0;
  const nothing = answer !== null && !empty && !leaf && answer.by !== null && measure !== 'net' && parts.length === 0;

  return (
    <div className="ins">
      <PageHeader
        title={title}
        actions={
          <>
            {compact ? null : <IconButton icon={tableItem.icon!} label={tableItem.label} onClick={tableItem.onSelect} />}
            <ExportButton source={source} bare={!wide} disabled={answer === null || answer.flows.count === 0} />
            <Menu label={t('insights.views.actions')} items={compact ? [tableItem, filterItem, ...(dirty ? [{ id: 'keep', label: t('insights.views.saveChanges'), icon: Save, onSelect: saved.saveChanges }] : []), ...saved.items] : saved.items} />
          </>
        }
      />

      {viewMissing ? <Banner tone="info">{t('insights.views.notFound')}</Banner> : null}
      {fieldMissing ? (
        <Banner tone="warn" action={view === null ? undefined : <Button variant="secondary" loading={saved.busy} onClick={saved.saveChanges}>{t('insights.warn.saveFix')}</Button>}>
          {t('insights.warn.fieldMissing')}
        </Banner>
      ) : null}

      <div className="ins-when">
        <span className="ins-when__step">
        <IconButton icon={ChevronLeft} label={t('insights.earlier')} disabled={range === null} onClick={() => step(-1)} />
        <PeriodPicker value={state.period} onChange={pickPeriod} today={today} presets={ANALYSIS_PRESETS} />
        <IconButton icon={ChevronRight} label={t('insights.later')} disabled={next === null || next.from > today} onClick={() => step(1)} />
        </span>
        {compact ? null : <Chip icon={SlidersHorizontal} aria-haspopup="dialog" onClick={() => setFiltersOpen(true)}>{t('insights.filters.edit')}</Chip>}
        {view === null ? null : (
          <button type="button" className="ins-open" aria-label={t('insights.views.close', { name: view.name })} onClick={() => setSp(new URLSearchParams())}>
            <span>{view.name}</span><X aria-hidden="true" />
          </button>
        )}
        {dirty && !compact ? <Button variant="secondary" size="sm" icon={Save} loading={saved.busy} onClick={saved.saveChanges}>{t('insights.views.saveChanges')}</Button> : null}
      </div>
      {active.length === 0 ? null : <FilterChips filters={active} onClear={() => setFilters({})} />}

      {failed ? (
        <EmptyState message={t('insights.error')} action={<Button variant="secondary" onClick={retry}>{t('insights.retry')}</Button>} />
      ) : answer === null ? (
        <Skeleton rows={6} />
      ) : (
        <>
          <Figure
            answer={answer}
            measure={measure}
            parts={parts}
            fields={fields}
            today={today}
            names={answer.state.path.map((p) => stepLabel(p.groupBy, p.key))}
            onMeasure={(m) => update({ measure: m })}
            onBack={(i) => update(back(state, i), { deeper: true })}
            onEnter={onEnter}
            nameOf={nameOf}
          />
          {empty ? (
            hasFilters(state.filters) ? (
              <EmptyState message={t('insights.empty.filtered')} action={<Button variant="secondary" onClick={() => setFilters({})}>{t('insights.filters.clear')}</Button>} />
            ) : (
              <EmptyState message={t('insights.empty.period')} action={<Button variant="secondary" onClick={() => update({ period: { preset: 'all' } })}>{t('insights.empty.all')}</Button>} />
            )
          ) : (
            <section className="ins-draw" aria-label={t('insights.parts')}>
              {leaf && !table ? null : (
                <div className="ins-by">
                  <span>{t('insights.by')}</span>
                  <Select size="chip" aria-label={t('insights.group.label')} options={groupOptions} value={state.groupBy === null ? '' : groupParam(state.groupBy)} onChange={(v) => update({ groupBy: parseGroupParam(v), split: table ? state.split : null })} />
                  {table ? (
                    <>
                      <span>{t('insights.and')}</span>
                      <Select size="chip" aria-label={t('insights.split.label')} placeholder={t('insights.split.none')} options={splitOptions} value={state.split === null ? '' : groupParam(state.split)} onChange={(v) => update({ split: parseGroupParam(v) })} />
                    </>
                  ) : (
                    <Menu
                      className="ins-by__draw"
                      label={t('insights.drawing')}
                      icon={ChartNoAxesCombined}
                      items={[
                        { id: 'road', label: t(state.drawing === 'road' ? 'insights.drawing.auto' : 'insights.drawing.road'), onSelect: () => update({ drawing: state.drawing === 'road' ? 'auto' : 'road' }) },
                        { id: 'count', label: t(state.measure === 'count' ? 'insights.drawing.money' : 'insights.drawing.count'), onSelect: () => update({ measure: state.measure === 'count' ? base.measure : 'count' }) },
                      ]}
                    />
                  )}
                </div>
              )}
              {table ? (
                <TableView state={{ ...state, measure }} fields={fields} groupLabel={groupLabel} without={(g) => stepLabel(g, null)} />
              ) : nothing ? (
                <EmptyState message={t(`insights.empty.${measure}`)} />
              ) : leaf ? (
                <Moves answer={answer} measure={measure} fields={fields} onSpan={setSpan} />
              ) : (
                <Drawing answer={answer} measure={measure} parts={parts} fields={fields} compact={compact} today={today} onEnter={onEnter} onMeasure={(m) => update({ measure: m })} onSpan={setSpan} onTable={() => update({}, { asTable: true })} nameOf={nameOf} />
              )}
            </section>
          )}
          {state.path.length > 0 ? null : <div className="ins-below">{plain && range !== null && !table ? <SmallSpendSection range={range} /> : null}<Shelf views={views.data ?? []} current={view?.id ?? null} fields={fields} hrefOf={(id) => `?vista=${encodeURIComponent(id)}`} onSave={saved.saveNew} /></div>}
        </>
      )}

      <FiltersSheet open={filtersOpen} onClose={() => setFiltersOpen(false)} filters={state.filters} onChange={setFilters} accounts={accounts.data ?? []} fields={fields.filter((f) => f.filterable)} />
      {saved.dialogs}
    </div>
  );
}

interface FilterWords {
  t: ReturnType<typeof useT>;
  fields: readonly Field[];
  accountName: (id: string) => string;
  open: () => void;
  set: (f: Filters) => void;
}
function activeFilters(f: Filters, { t, fields, accountName, open, set }: FilterWords): ActiveFilter[] {
  const many = (names: string[]) => (names.length <= 1 ? (names[0] ?? '') : t('insights.filters.more', { first: names[0] ?? '', n: names.length - 1 }));
  const out: ActiveFilter[] = [];
  const add = (id: string, label: string, value: string, without: Filters) => out.push({ id, label, value, onOpen: open, onRemove: () => set(without) });
  if (f.kinds !== undefined) add('kinds', t('insights.filters.kind'), many(f.kinds.map((k) => t(k === 'income' ? 'insights.filters.in' : 'insights.filters.out'))), { ...f, kinds: [] });
  if (f.accountIds !== undefined) add('accounts', t('insights.filters.account'), many(f.accountIds.map(accountName)), { ...f, accountIds: [] });
  for (const c of f.fields ?? []) {
    const field = fields.find((x) => x.id === c.fieldId);
    if (field === undefined) continue;
    const value = field.type === 'bool' ? t(boolValue(f, field.id) === true ? 'insights.filters.yes' : 'insights.filters.no') : many(selectedOptions(f, field.id).map((id) => field.options.find((o) => o.id === id)?.label ?? '…'));
    add(`f:${field.id}`, field.label, value, removeField(f, field.id));
  }
  if (f.text !== undefined) add('text', t('insights.filters.text'), f.text, { ...f, text: '' });
  return out;
}
