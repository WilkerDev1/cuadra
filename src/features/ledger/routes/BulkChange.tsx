// /e/:wsId/cambiar (hoja) — poner el mismo dato a muchos movimientos. Los toma de la dirección: `mov=id,id` o el filtro de
// Movimientos tal cual. Se ve qué cambiaría antes de tocar nada, y queda «Deshacer».
import { useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import type { BulkSelection, BulkSkip, DateRange, Field as FieldDef } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { TX_TABLES } from '../../../app/data/queryDefs';
import { readLedgerSearch } from '../../../app/data/txFilterUrl';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { useSheet } from '../../../app/registry/sheet';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, Checkbox, Combobox, Field, InOut, Skeleton } from '../../../ui';
import { useCurrency, useLookups } from '../data';
import '../ledger.css';

/** El mismo de Movimientos: sin periodo en la dirección, es el mes en curso. */
const DEFAULT_PERIOD: DateRange = { preset: 'this_month' };

/** Vacía el dato. Ninguna opción se llama así: los ids son UUID. */
const EMPTY = 'empty';

function useSelection(): BulkSelection {
  const [search] = useSearchParams();
  return useMemo(() => {
    const ids = search.get('mov');
    return ids !== null ? { ids: ids.split(',').filter((x) => x !== '') } : { filter: readLedgerSearch(search, { period: DEFAULT_PERIOD }).filter };
  }, [search]);
}

export function Component() {
  const { fields, ready } = useLookups();
  const lists = fields.filter((f) => f.active && f.type === 'list').sort((a, b) => Number(b.role === 'category') - Number(a.role === 'category'));
  if (!ready) return <Skeleton rows={4} />;
  return <Form lists={lists} />;
}

function Form({ lists }: { lists: readonly FieldDef[] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const currency = useCurrency();
  const { close } = useSheet();
  const reversible = useReversible();
  const select = useSelection();
  const [fieldId, setFieldId] = useState(lists[0]?.id ?? '');
  const [value, setValue] = useState<string | null>(null);
  const [reconciled, setReconciled] = useState(false);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const field = lists.find((f) => f.id === fieldId);
  const set = { [fieldId]: value === null || value === EMPTY ? null : { type: 'list' as const, optionId: value } };
  const include = reconciled ? (['reconciled'] as const) : [];

  const preview = useCuadraQuery({
    key: ['bulk.preview', ws, select, fieldId, value, reconciled],
    tables: TX_TABLES,
    fn: async (c) => (await c.bulk.reclassify({ workspaceId: ws, select, set, include, dryRun: true })).value,
    enabled: field !== undefined,
    keepPrevious: true,
  });
  if (field === undefined) return <Banner title={t('ledger.bulk.noLists')} />;
  if (preview.isError) return <Banner tone="error" title={errorMessage(preview.error, t)} />;
  if (preview.data === undefined) return <Skeleton rows={4} />;
  const p = preview.data;
  const label = value === null ? '' : value === EMPTY ? t('ledger.bulk.empty') : (field.options.find((o) => o.id === value)?.label ?? '');
  // Lo conciliado se ofrece aparte: es lo único que se puede cambiar si se pide.
  const locked = p.skipped.find((s) => s.reason === 'reconciled');
  const why = p.skipped.filter((s: BulkSkip) => s.reason !== 'reconciled');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (value === null) return setMissing(true);
    if (p.changed === 0) return;
    setBusy(true);
    const ok = await reversible(
      async () => {
        const done = await cuadra.bulk.reclassify({ workspaceId: ws, select, set, include });
        const action = done.auditActionId;
        return async () => (action === null ? undefined : cuadra.bulk.revert(action));
      },
      { key: 'ledger.bulk.done', params: { n: p.changed, value: label } },
    );
    setBusy(false);
    if (ok) close();
  };

  return (
    <form
      className="lg-bulk"
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit(e);
      }}
      noValidate
    >
      <p className="lg-bulk__count">{t('ledger.bulk.count', { n: p.matched })}</p>
      {lists.length > 1 && lists.length <= 4 ? (
        <ButtonGroup
          label={t('ledger.bulk.field')}
          fullWidth
          options={lists.map((f) => ({ value: f.id, label: f.label }))}
          value={fieldId}
          onChange={(id) => {
            setFieldId(id);
            setValue(null);
          }}
        />
      ) : null}
      <Field label={`${field.label}: ${t('ledger.bulk.value')}`} error={missing ? t('ledger.bulk.missing') : undefined}>
        <Combobox
          key={fieldId}
          options={[...field.options.filter((o) => o.active).map((o) => ({ value: o.id, label: o.label })), { value: EMPTY, label: t('ledger.bulk.empty') }]}
          value={value}
          onChange={(v) => {
            setValue(v);
            setMissing(false);
          }}
        />
      </Field>
      {value === null ? null : (
        <div className="lg-bulk__preview" role="status">
          {p.inMinor > 0 && p.outMinor > 0 ? <InOut inMinor={p.inMinor} outMinor={p.outMinor} currency={currency} /> : null}
          {p.unchanged === 0 ? null : <p>{t('ledger.bulk.unchanged', { n: p.unchanged })}</p>}
          {why.map((s) => (
            <p key={s.reason}>{t(`ledger.bulk.skip.${s.reason}`, { n: s.count })}</p>
          ))}
        </div>
      )}
      {locked === undefined && !reconciled ? null : (
        <Checkbox label={reconciled ? t('ledger.bulk.withReconciledOn') : t('ledger.bulk.withReconciled', { n: locked?.count ?? 0 })} checked={reconciled} onChange={setReconciled} />
      )}
      <Button type="submit" variant="primary" size="lg" fullWidth loading={busy} {...(value !== null && p.changed === 0 ? { disabled: true, disabledReason: t('ledger.bulk.nothing') } : {})}>
        {value === null ? t('ledger.bulk.change') : t('ledger.bulk.changeN', { n: p.changed })}
      </Button>
    </form>
  );
}
