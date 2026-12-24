// /e/:wsId/cambiar (hoja): lo mismo a muchos movimientos. Cambia la fecha, la cuenta, los impuestos o cualquier campo, o
// los anula. La dirección dice cuáles y qué (`logic/bulk`). Se ve qué cambiaría y qué no antes de tocar nada, y queda
// «Deshacer».
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { isOpenAccount, type BulkMove, type BulkSelection, type Field as FieldDef, type FieldValue, type Id } from '../../../core';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { AccountPicker, useCreateOption, useUses } from '../../../app/data/pickers';
import { queryDefs, TX_TABLES } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { hrefOf } from '../../../app/registry/links';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Banner, Button, ButtonGroup, Checkbox, Chip, Combobox, DateField, Field, FieldGroup, FieldInput, focusFirstInvalid, InOut, List, ListItem, SheetSave, Skeleton } from '../../../ui';
import { sendBulk, useBulkApply, useCurrency, useLookups, type BulkCall } from '../data';
import { readBulkSearch } from '../logic/bulk';
import { inline } from '../logic/filterChips';
import '../ledger.css';

/** Vacía el dato. Ninguna opción se llama así: los ids son UUID. */
const EMPTY = 'empty';
/** Todavía sin decidir: solo se cuentan. */
const NOTHING: BulkCall = { set: {} };


/** Lo elegido y cómo se cuenta después. */
interface Draft {
  call: BulkCall;
  done: string;
  params?: Record<string, string>;
}

export function Component() {
  const t = useT();
  const [search] = useSearchParams();
  const { select, what } = useMemo(() => readBulkSearch(search), [search]);
  const { fields, ready } = useLookups();
  const { setTitle } = useSheet();
  const active = fields.filter((f) => f.active);
  const op = typeof what === 'string' ? what : null;
  const field = active.find((f) => (typeof what === 'object' && what !== null ? f.id === what.fieldId : f.role === 'category')) ?? active.find((f) => f.type === 'list');
  const title = op !== null ? t(`ledger.bulk.title.${op}`) : field === undefined ? null : t('ledger.bulk.titleOf', { field: inline(field.label) });
  useEffect(() => setTitle(title), [setTitle, title]);
  if (!ready) return <Skeleton rows={4} />;
  switch (op) {
    case 'date':
      return <Form key={op} select={select}>{(p) => <NewDate {...p} />}</Form>;
    case 'account':
      return <Form key={op} select={select}>{(p) => <NewAccount {...p} />}</Form>;
    case 'taxes':
      return <Form key={op} select={select}>{(p) => <NewTaxes {...p} />}</Form>;
    case 'void':
      return <Form key={op} select={select} initial={{ call: { move: { op: 'void' } }, done: 'ledger.bulk.done.void' }} verb="void" />;
    case null:
      if (field === undefined) return <Banner title={t('ledger.bulk.noFields')} />;
      return <Form key={field.id} select={select}>{(p) => <NewValue field={field} {...p} />}</Form>;
  }
}

interface EditorProps {
  draft: Draft | null;
  onDraft: (draft: Draft | null) => void;
  /** No se eligió nada, o lo elegido no se puede. */
  error: string | undefined;
}

function Form({ select, initial = null, verb = 'change', children }: { select: BulkSelection; initial?: Draft | null; verb?: 'change' | 'void'; children?: (p: EditorProps) => ReactNode }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const { close } = useSheet();
  const apply = useBulkApply();
  // Una sola fila se nombra; varias se cuentan.
  const only = 'ids' in select && select.ids.length === 1 ? select.ids[0]! : null;
  const one = useCuadraQuery({ ...queryDefs.transaction(ws, only ?? ''), enabled: only !== null }).data;
  const [draft, setDraft] = useState<Draft | null>(initial);
  const [reconciled, setReconciled] = useState(false);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const call = draft?.call ?? NOTHING;
  const byField = 'set' in call;

  const preview = useCuadraQuery({
    key: ['bulk.preview', ws, select, call, reconciled],
    tables: [...TX_TABLES, 'period_closings', 'statements'],
    fn: async (c) => (await sendBulk(c, ws, select, call, { reconciled, dryRun: true })).value,
    keepPrevious: true,
  });
  const p = preview.data;
  if (p === undefined) return preview.isError ? <Banner tone="error" title={errorMessage(preview.error, t)} /> : <Skeleton rows={4} />;
  const problem = preview.isError ? errorMessage(preview.error, t) : missing ? t('ledger.bulk.missing') : undefined;
  // Lo conciliado se ofrece aparte: con un campo, es lo único que se puede cambiar si se pide.
  const offered = byField ? p.skipped.find((s) => s.reason === 'reconciled') : undefined;
  const stay = p.skipped.filter((s) => s !== offered);
  /** Lo que se ve es la cuenta de lo de antes: la de lo recién elegido está en camino. */
  const waiting = preview.isPlaceholderData;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (draft === null) {
      focusFirstInvalid(e.currentTarget as HTMLFormElement);
      return setMissing(true);
    }
    if (busy) return;
    setBusy(true);
    // Quien elige y guarda sin parar llega antes que la cuenta de lo que eligió: se espera a ella.
    const seen = waiting ? (await preview.refetch({ cancelRefetch: false })).data : preview.isError ? undefined : p;
    if (seen === undefined || seen.changed === 0) return setBusy(false);
    const rest = seen.skipped.reduce((n, s) => n + s.count, 0);
    const ok = await apply(select, draft.call, { key: draft.done, params: { ...draft.params, n: seen.changed, rest: rest === 0 ? '' : t('ledger.bulk.left', { n: rest }) } }, { reconciled });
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
      {children?.({
        draft,
        onDraft: (next) => {
          setDraft(next);
          setMissing(false);
        },
        error: problem,
      })}
      {draft === null ? null : (
        <div className="lg-bulk__preview" aria-live="polite">
          {p.changed > 1 && p.inMinor + p.outMinor > 0 ? <InOut inMinor={p.inMinor} outMinor={p.outMinor} currency={currency} /> : null}
          {offered === undefined && !(byField && reconciled) ? null : (
            <Checkbox label={reconciled ? t('ledger.bulk.withReconciledOn') : t('ledger.bulk.withReconciled', { n: offered?.count ?? 0 })} checked={reconciled} onChange={setReconciled} />
          )}
          {stay.length === 0 && p.unchanged === 0 ? null : (
            <section>
              <h2>{t('ledger.bulk.stay')}</h2>
              <List>
                {p.unchanged === 0 ? null : <ListItem title={t('ledger.bulk.unchanged')} trailing={p.unchanged} />}
                {stay.map((s) => (
                  <ListItem key={s.reason} title={t(`ledger.bulk.skip.${s.reason}`)} trailing={s.count} chevron href={hrefOf(movementsHref(ws, { period: { preset: 'all' }, status: 'all', ids: s.ids }))} />
                ))}
              </List>
            </section>
          )}
        </div>
      )}
      <SheetSave>
        <Button type="submit" variant={verb === 'void' ? 'danger' : 'primary'} size="lg" fullWidth loading={busy} {...(draft !== null && !waiting && p.changed === 0 ? { disabled: true, disabledReason: t('ledger.bulk.nothing') } : {})}>
          {verb === 'void' ? t('ledger.bulk.voidN', { n: waiting ? 1 : p.changed }) : draft === null || waiting ? t('ledger.bulk.change') : t('ledger.bulk.changeN', { n: p.changed })}
        </Button>
      </SheetSave>
    </form>
  );
}

// ── Qué se pone ──────────────────────────────────────────────────────────────────────

const move = (change: BulkMove, done: string, params?: Record<string, string>): Draft => ({ call: { move: change }, done, ...(params === undefined ? {} : { params }) });

function NewDate({ draft, onDraft, error }: EditorProps) {
  const t = useT();
  const today = useToday();
  const change = draft !== null && 'move' in draft.call && draft.call.move.op === 'date' ? draft.call.move.date : '';
  return (
    <FieldGroup>
      <Field label={t('ledger.bulk.newDate')} error={error}>
        <DateField value={change} today={today} onChange={(date) => onDraft(date === '' ? null : move({ op: 'date', date }, 'ledger.bulk.done.date', { value: formatDate(date) }))} />
      </Field>
    </FieldGroup>
  );
}

function NewAccount({ draft, onDraft, error }: EditorProps) {
  const t = useT();
  const accounts = useAccounts().data ?? [];
  const value = draft !== null && 'move' in draft.call && draft.call.move.op === 'account' ? draft.call.move.accountId : null;
  const open = accounts.filter(isOpenAccount);
  return (
    <FieldGroup>
      <Field label={t('ledger.bulk.newAccount')} help={t('ledger.bulk.newNumber')} error={error}>
        <AccountPicker autoFocus accounts={open} value={value} onChange={(accountId) => onDraft(move({ op: 'account', accountId }, 'ledger.bulk.done.account', { value: open.find((a) => a.id === accountId)?.name ?? '' }))} />
      </Field>
    </FieldGroup>
  );
}

function NewTaxes({ draft, onDraft, error }: EditorProps) {
  const t = useT();
  const ws = useWorkspaceId();
  const taxes = useCuadraQuery(queryDefs.taxes(ws)).data ?? [];
  const chosen = draft !== null && 'move' in draft.call && draft.call.move.op === 'taxes' ? draft.call.move.taxIds : null;
  const put = (ids: readonly Id[]) =>
    onDraft(ids.length === 0 ? move({ op: 'taxes', taxIds: [] }, 'ledger.bulk.done.noTaxes') : move({ op: 'taxes', taxIds: ids }, 'ledger.bulk.done.taxes', { value: taxes.filter((x) => ids.includes(x.id)).map((x) => x.name).join(', ') }));
  return (
    <FieldGroup>
      <Field id="lg-bulk-taxes" label={t('ledger.bulk.newTaxes')} error={error}>
        <div className="lg-bulk__chips" role="group" aria-label={t('ledger.bulk.newTaxes')} aria-describedby={error === undefined ? undefined : 'lg-bulk-taxes-err'}>
          {taxes.map((x) => (
            <Chip
              key={x.id}
              selected={chosen?.includes(x.id) === true}
              onClick={() => {
                const next = chosen ?? [];
                put(next.includes(x.id) ? next.filter((id) => id !== x.id) : [...next, x.id]);
              }}
            >
              {x.name}
            </Chip>
          ))}
          <Chip selected={chosen?.length === 0} onClick={() => put([])}>
            {t('ledger.bulk.noTaxes')}
          </Chip>
        </div>
      </Field>
    </FieldGroup>
  );
}

function NewValue({ field, draft, onDraft, error }: EditorProps & { field: FieldDef }) {
  const t = useT();
  const today = useToday();
  const uses = useUses({ by: 'field', fieldId: field.id });
  const add = useCreateOption(field.id);
  const value = draft !== null && 'set' in draft.call ? draft.call.set[field.id] : undefined;
  const say = (v: FieldValue): string => {
    switch (v.type) {
      case 'list':
        return field.options.find((o) => o.id === v.optionId)?.label ?? '';
      case 'bool':
        return t(v.value ? 'ledger.value.yes' : 'ledger.value.no');
      case 'date':
        return formatDate(v.value);
      default:
        return String(v.value);
    }
  };
  const put = (v: FieldValue | null, name?: string) =>
    onDraft({ call: { set: { [field.id]: v } }, ...(v === null ? { done: 'ledger.bulk.done.empty', params: { field: inline(field.label) } } : { done: 'ledger.bulk.done', params: { value: name ?? say(v) } }) });
  if (field.type === 'list')
    return (
      <FieldGroup>
        <Field label={t('ledger.bulk.value')} error={error}>
          <Combobox
            autoFocus
            options={[...field.options.filter((o) => o.active).map((o) => ({ value: o.id, label: o.label, uses: uses.get(o.id) ?? 0 })), { value: EMPTY, label: t('ledger.bulk.empty') }]}
            value={value === null ? EMPTY : value?.type === 'list' ? value.optionId : null}
            onChange={(id) => put(id === EMPTY ? null : { type: 'list', optionId: id })}
            onCreate={async (name) => put({ type: 'list', optionId: await add(name) }, name)}
          />
        </Field>
      </FieldGroup>
    );
  if (field.type === 'bool')
    return (
      <FieldGroup>
        <Field label={field.label} error={error}>
          <ButtonGroup<'yes' | 'no' | 'empty' | ''>
            fullWidth
            label={field.label}
            value={value === undefined ? '' : value === null ? 'empty' : value.type === 'bool' && value.value ? 'yes' : 'no'}
            onChange={(v) => put(v === 'empty' ? null : { type: 'bool', value: v === 'yes' })}
            options={[
              { value: 'yes', label: t('ledger.value.yes') },
              { value: 'no', label: t('ledger.value.no') },
              { value: 'empty', label: t('ledger.bulk.empty') },
            ]}
          />
        </Field>
      </FieldGroup>
    );
  return (
    <FieldGroup>
      <FieldInput field={field} value={value ?? undefined} today={today} error={error} onChange={(v) => (v === undefined ? onDraft(null) : put(v))} />
      <Checkbox label={t('ledger.bulk.empty')} checked={value === null} onChange={(on) => (on ? put(null) : onDraft(null))} />
    </FieldGroup>
  );
}
