// /e/:wsId/cambiar (hoja) — poner el mismo dato a muchos movimientos. La dirección dice cuáles y qué dato (`logic/bulk`);
// sin `campo`, la categoría. Se ve qué cambiaría antes de tocar nada, y queda «Deshacer».
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import type { BulkSkip, Field as FieldDef } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCreateOption, useUses } from '../../../app/data/pickers';
import { queryDefs, TX_TABLES } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { useSheet } from '../../../app/registry/sheet';
import { useT } from '../../../i18n';
import { Banner, Button, Checkbox, Combobox, Field, InOut, Skeleton } from '../../../ui';
import { useCurrency, useLookups } from '../data';
import { readBulkSearch } from '../logic/bulk';
import '../ledger.css';

/** Vacía el dato. Ninguna opción se llama así: los ids son UUID. */
const EMPTY = 'empty';

/** «Categoría» en medio de una frase; «ITBIS» se queda igual. */
const inline = (label: string) => (/^\p{Lu}\p{Ll}/u.test(label) ? label[0]!.toLocaleLowerCase() + label.slice(1) : label);

export function Component() {
  const t = useT();
  const [search] = useSearchParams();
  const { select, fieldId } = useMemo(() => readBulkSearch(search), [search]);
  const { fields, ready } = useLookups();
  const { setTitle } = useSheet();
  const lists = fields.filter((f) => f.active && f.type === 'list');
  const field = lists.find((f) => (fieldId === null ? f.role === 'category' : f.id === fieldId)) ?? lists[0];
  const title = field === undefined ? null : t('ledger.bulk.titleOf', { field: inline(field.label) });
  useEffect(() => setTitle(title), [setTitle, title]);
  if (!ready) return <Skeleton rows={4} />;
  if (field === undefined) return <Banner title={t('ledger.bulk.noLists')} />;
  return <Form key={field.id} field={field} select={select} />;
}

function Form({ field, select }: { field: FieldDef; select: ReturnType<typeof readBulkSearch>['select'] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const currency = useCurrency();
  const { close } = useSheet();
  const reversible = useReversible();
  const uses = useUses({ by: 'field', fieldId: field.id });
  const add = useCreateOption(field.id);
  // Una sola fila se nombra; varias se cuentan.
  const only = 'ids' in select && select.ids.length === 1 ? select.ids[0]! : null;
  const one = useCuadraQuery({ ...queryDefs.transaction(ws, only ?? ''), enabled: only !== null }).data;
  const [value, setValue] = useState<string | null>(null);
  const [reconciled, setReconciled] = useState(false);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = { [field.id]: value === null || value === EMPTY ? null : { type: 'list' as const, optionId: value } };
  const include = reconciled ? (['reconciled'] as const) : [];

  const preview = useCuadraQuery({
    key: ['bulk.preview', ws, select, field.id, value, reconciled],
    tables: TX_TABLES,
    fn: async (c) => (await c.bulk.reclassify({ workspaceId: ws, select, set, include, dryRun: true })).value,
    keepPrevious: true,
  });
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
      <p className="lg-bulk__count">{one?.description.trim() || t('ledger.bulk.count', { n: p.matched })}</p>
      <Field label={t('ledger.bulk.value')} error={missing ? t('ledger.bulk.missing') : undefined}>
        <Combobox
          autoFocus
          options={[...field.options.filter((o) => o.active).map((o) => ({ value: o.id, label: o.label, uses: uses.get(o.id) ?? 0 })), { value: EMPTY, label: t('ledger.bulk.empty') }]}
          value={value}
          onChange={(v) => {
            setValue(v);
            setMissing(false);
          }}
          onCreate={async (name) => {
            setValue(await add(name));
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
      {value === null || (locked === undefined && !reconciled) ? null : (
        <Checkbox label={reconciled ? t('ledger.bulk.withReconciledOn') : t('ledger.bulk.withReconciled', { n: locked?.count ?? 0 })} checked={reconciled} onChange={setReconciled} />
      )}
      <Button type="submit" variant="primary" size="lg" fullWidth loading={busy} {...(value !== null && p.changed === 0 ? { disabled: true, disabledReason: t('ledger.bulk.nothing') } : {})}>
        {value === null ? t('ledger.bulk.change') : t('ledger.bulk.changeN', { n: p.changed })}
      </Button>
    </form>
  );
}
