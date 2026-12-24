// Revisión de varias filas leídas de un texto. En escritorio, la tabla de captura con Tipo y Cuenta por fila; en
// móvil, una lista donde cada fila se abre para corregirla. Se guarda solo al pulsar Guardar, como UN lote.
import { CircleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useFields, useWorkspaceId } from '../../../app/data/hooks';
import { AccountPicker } from '../../../app/data/pickers';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useBreakpoint } from '../../../app/state/breakpoint';
import type { BatchInput, BatchSaveResult, CreateManyDraft, Id, IsoDate, Minor } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatDate, getLocale } from '../../../i18n/format';
import { AmountText, Button, ButtonGroup, Chip, Dialog, Field, FieldGroup, KIND_ICON, ListItem, formatExpression } from '../../../ui';
import { captureDefs } from '../data';
import { useCurrency, useDebounced, useRequiredFields, useSignedAmount, useToday, useWhenReady } from '../hooks';
import { exprFromMinor } from '../logic/amount';
import { isoToDmy } from '../logic/dates';
import { COL_AMOUNT, COL_DESCRIPTION, ensureTrailingRow, isRowBlank, keepUnsaved, setCell, type GridRow } from '../logic/grid';
import type { Reading } from '../logic/quick';
import { batchRowOf, COL_ACCOUNT, COL_TO, evaluateReview, leftOut, reviewAccount, reviewColumns, reviewRows, type ReviewDefaults, type ReviewDraft, type ReviewLabels, type ReviewRow } from '../logic/review';
import { CaptureGrid } from './CaptureGrid';
import { DateGroup } from './DateGroup';
import { RowEditor } from './RowEditor';
import { rowErrorText } from './rowError';
import { defaultBatchLabel } from './useSaveBatch';

/** Buscar repetidos cuesta una consulta por fila: con listas largas se miran las primeras. */
const MAX_CHECKS = 60;

class NotSaved extends Error {
  constructor(readonly result: Exclude<BatchSaveResult, { status: 'saved' }>) {
    super(result.status);
  }
}

export interface TextReviewProps {
  /** Cada lectura nueva se añade a lo que ya hubiera por revisar. */
  reading: Reading;
  initialAccountId: Id;
  onDone: () => void;
}

export function TextReview({ reading, initialAccountId, onDone }: TextReviewProps) {
  const t = useT('capture');
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const money = useSignedAmount();
  const locale = getLocale();
  const compact = useBreakpoint() === 'compact';
  const accounts = useAccounts().data ?? [];
  const currentFields = useFields().data;
  const fields = currentFields ?? reading.fields;
  const seq = useRef(0);
  const makeId = () => `text-${(seq.current += 1)}`;

  const labels: ReviewLabels = useMemo(
    () => ({
      date: t('grid.date'),
      kind: t('kind.label'),
      description: t('grid.description'),
      account: t('account.label'),
      to: t('transfer.to'),
      amount: t('grid.amount'),
      kinds: { income: tGlobal('ui.kind.income'), expense: tGlobal('ui.kind.expense'), transfer: tGlobal('ui.kind.transfer') },
    }),
    [t],
  );
  const load = (r: Reading): ReviewRow[] =>
    reviewRows(
      r,
      { accounts, labels, minorDigits: currency.minorDigits, formatAmount: (e) => formatExpression(e, locale), yes: tGlobal('ui.yes'), no: tGlobal('ui.no') },
      makeId,
    );
  const seen = useRef<Reading>(reading);
  const [rows, setRows] = useState<ReviewRow[]>(() => ensureTrailingRow(load(reading), makeId));
  /** Lo último escrito, para quien vuelve de esperar un guardado. */
  const latest = useRef(rows);
  latest.current = rows;
  useEffect(() => {
    if (seen.current === reading) return;
    seen.current = reading;
    setRows((cur) => ensureTrailingRow([...cur.filter((r) => !isRowBlank(r)), ...load(reading)], makeId));
  });

  const [defaults, setDefaults] = useState<ReviewDefaults>({ kind: null, accountId: initialAccountId, date: today });
  const [showAll, setShowAll] = useState(true);
  const [focusError, setFocusError] = useState(0);
  const [focused, setFocused] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | 'save' | 'discard'>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);

  const { required, pending: requiredPending } = useRequiredFields();
  const ctx = {
    today,
    locale,
    minorDigits: currency.minorDigits,
    required,
    defaults,
    transferDescription: (from: string, to: string) => t('transfer.defaultDescription', { from, to }),
  };
  // «Hacia» solo ocupa sitio si alguna fila es una transferencia.
  const probe = evaluateReview(rows, reviewColumns(fields, accounts, labels, defaults, true), ctx);
  const withTransfers = probe.results.some((r) => r.kind === 'transfer' || r.issues.some((i) => i.col === 'to'));
  const columns = reviewColumns(fields, accounts, labels, defaults, withTransfers);
  const { results, inMinor, outMinor, validCount, errorCount } = probe;
  const duplicates = useDuplicates(results.map((r) => r.draft));

  const change = (next: GridRow[]) => {
    setRows(next);
    setSaveError(null);
    setRefused(new Map());
  };
  const setAmount = (index: number, minor: Minor) => change(setCell(rows, index, COL_AMOUNT, formatExpression(exprFromMinor(minor, currency.minorDigits), locale)));

  const create = useCuadraMutation(
    async (c, drafts: ReviewDraft[]) => {
      const input: BatchInput = {
        workspaceId: ws,
        accountId: reviewAccount(drafts),
        date: defaults.date,
        label: defaultBatchLabel(),
        rows: drafts.map(batchRowOf),
        required: [...required],
      };
      const r = await c.batches.save(input);
      if (r.value.status !== 'saved') throw new NotSaved(r.value);
      return { ...r, value: r.value };
    },
    {
      successToast: (r) => ({ key: 'capture.toast.reviewed', params: { n: r.savedRowIndexes.length } }),
      undo: (c, r) => c.batches.void(r.batchId, tGlobal('capture.undoReason')),
      errorToast: false,
    },
  );
  /** Lo que el libro no admitió al guardar: id de fila → motivo. */
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map());
  const serverErrors = useMemo(() => new Map(rows.flatMap((r, i) => (refused.has(r.id) ? [[i, refused.get(r.id)!] as const] : []))), [rows, refused]);
  // Un guardado a la vez: el ref se marca en el mismo evento (`isPending` llega tras el render).
  const saving = useRef(false);
  const save = async () => {
    if (saving.current) return;
    const valid = results.flatMap((r) => (r.draft === null ? [] : [{ id: rows[r.index]!.id, draft: r.draft }]));
    if (valid.length === 0) return;
    saving.current = true;
    setConfirm(null);
    const reasons = (errors: readonly { index: number; error: string }[]) => new Map(errors.map((e) => [valid[e.index]!.id, rowErrorText(e.error)]));
    try {
      const { value } = await create.mutateAsync(valid.map((v) => v.draft));
      const saved = new Set(value.savedRowIndexes.map((i) => valid[i]!.id));
      const left = keepUnsaved(latest.current, saved, makeId);
      setRefused(reasons(value.rowErrors));
      if (left.every(isRowBlank)) onDone();
      else setRows(left);
    } catch (e) {
      if (e instanceof NotSaved) setRefused(reasons(e.result.rowErrors));
      else setSaveError(errorMessage(e, tGlobal));
    } finally {
      saving.current = false;
    }
  };
  const attempt = () => {
    setShowAll(true);
    setSaveError(null);
    if (validCount === 0) {
      setSaveError(errorCount > 0 ? t('review.fix') : t('grid.nothing'));
      // La tabla lleva el foco a la celda; en la lista, a la fila que falla.
      setFocusError((n) => n + 1);
      requestAnimationFrame(() => list.current?.querySelector('.cap-review__issue')?.closest('li')?.querySelector<HTMLElement>('button')?.focus());
    } else if (errorCount > 0) setConfirm('save');
    else void save();
  };

  // Antes de saber qué exige el espacio y qué campos tiene, una fila podría guardarse a medias.
  const later = useWhenReady(!requiredPending && currentFields !== undefined, attempt);

  const out = leftOut(reading.result);
  const notes = [
    reading.result.truncated ? t('review.truncated') : null,
    out.totals > 0 ? t('review.totals', { n: out.totals }) : null,
    out.declined > 0 ? t('review.declined', { n: out.declined }) : null,
  ].filter((n) => n !== null);
  const filled = rows.filter((r) => !isRowBlank(r)).length;
  const dupText = (index: number) => {
    const s = duplicates.get(index);
    return s === undefined ? null : t('warn.duplicate', { seq: String(s).padStart(4, '0') });
  };
  const at = rows.findIndex((r) => r.id === focused);
  const active = rows[at];
  const editIndex = rows.findIndex((r) => r.id === editing);
  const editRow = rows[editIndex];

  return (
    <section className="cap-review" aria-label={t('review.title')}>
      <FieldGroup row>
        <Field label={t('review.kindIfMissing')}>
          <ButtonGroup
            label={t('review.kindIfMissing')}
            value={defaults.kind ?? ''}
            options={[
              { value: 'income', label: labels.kinds.income, tone: 'var(--in)' },
              { value: 'expense', label: labels.kinds.expense, tone: 'var(--out)' },
            ]}
            onChange={(v) => setDefaults((d) => ({ ...d, kind: v === 'income' || v === 'expense' ? v : null }))}
          />
        </Field>
        <Field label={t('review.accountIfMissing')}>
          <AccountPicker accounts={accounts} value={defaults.accountId} create={false} onChange={(accountId) => setDefaults((d) => ({ ...d, accountId }))} />
        </Field>
        <DateGroup label={t('review.dateIfMissing')} value={defaults.date} onChange={(date: IsoDate) => date !== '' && setDefaults((d) => ({ ...d, date }))} today={today} quick={false} />
      </FieldGroup>
      {notes.map((n) => (
        <p key={n} className="cap-quick__note" role="status">
          {n}
        </p>
      ))}

      {compact ? (
        <ul ref={list} className="cap-review__list" aria-label={t('review.list')}>
          {rows.map((row, i) => {
            const r = results[i]!;
            if (r.blank) return null;
            const issue = r.issues[0];
            const problem = refused.get(row.id) ?? (issue !== undefined ? t(`grid.issue.${issue.issue}`) : dupText(i));
            const title = r.draft?.description ?? (row.cells[COL_DESCRIPTION]?.trim() || t('review.noDescription'));
            const from = row.cells[COL_ACCOUNT] || accounts.find((a) => a.id === defaults.accountId)?.name;
            const account = r.kind === 'transfer' ? `${from ?? ''} → ${row.cells[COL_TO] ?? ''}` : from;
            const date = r.draft === null ? null : formatDate(r.draft.date);
            return (
              <li key={row.id}>
                <ListItem
                  title={title}
                  name={title}
                  {...(r.kind === null ? {} : { icon: KIND_ICON[r.kind] })}
                  meta={
                    problem === null ? (
                      [account, date].filter(Boolean).join(' · ')
                    ) : (
                      <span className="cap-review__issue">
                        <CircleAlert aria-hidden="true" />
                        {problem}
                      </span>
                    )
                  }
                  trailing={r.minor === null ? null : <AmountText minor={r.minor} size="row" currency={currency} {...(r.kind === null ? { neutral: true } : { kind: r.kind })} />}
                  onOpen={() => setEditing(row.id)}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="cap-work__grid">
          <CaptureGrid
            caption={t('review.caption')}
            columns={columns}
            rows={rows}
            onRowsChange={change}
            results={results}
            serverErrors={serverErrors}
            showAll={showAll}
            ctx={ctx}
            defaultDate={isoToDmy(defaults.date)}
            makeId={makeId}
            onSave={later.ask}
            focusErrorSignal={focusError}
            onRowFocus={(i) => setFocused(rows[i]?.id ?? null)}
          />
          <div className="cap-review__row">
            {active?.source === undefined ? null : <p className="cap-review__source">{t('review.source', { text: active.source })}</p>}
            {active?.amounts === undefined || results[at]?.minor !== null
              ? null
              : active.amounts.map((m) => (
                  <Chip key={m} onClick={() => setAmount(at, m)}>
                    {t('review.pickAmount', { amount: money(m) })}
                  </Chip>
                ))}
            {at < 0 || dupText(at) === null ? null : <p className="cap-quick__note">{dupText(at)}</p>}
          </div>
        </div>
      )}

      <div className="cap-actions cap-review__actions">
        {refused.size === 0 ? null : (
          <p className="cap-meta" role="status">
            {t('refused.kept', { n: refused.size })}
            {/* En la lista del teléfono cada fila ya dice su motivo; en la tabla iría solo en la marca de la fila. */}
            {compact ? null : ` ${[...new Set(refused.values())].join(' ')}`}
          </p>
        )}
        {saveError !== null ? (
          <p className="cap-error" role="alert">
            {saveError}
          </p>
        ) : validCount === 0 ? null : (
          <p className="cap-meta num">{t('review.sums', { in: money(inMinor), out: money(outMinor) })}</p>
        )}
        <Button variant="ghost" onClick={() => (filled === 0 ? onDone() : setConfirm('discard'))}>
          {t('grid.discard')}
        </Button>
        <Button variant="primary" onClick={later.ask} loading={create.isPending || later.waiting} aria-keyshortcuts="Control+Enter">
          {t('review.save', { n: validCount })}
        </Button>
      </div>

      {editRow === undefined ? null : (
        <RowEditor
          row={editRow}
          index={editIndex}
          result={results[editIndex]!}
          columns={reviewColumns(fields, accounts, labels, defaults, true)}
          accounts={accounts}
          accountId={defaults.accountId}
          ctx={ctx}
          defaultDate={defaults.date}
          onCell={(key, value) => change(setCell(rows, editIndex, key, value))}
          onAmount={(m) => setAmount(editIndex, m)}
          onRemove={() => {
            setEditing(null);
            change(rows.filter((r) => r.id !== editRow.id));
          }}
          onClose={() => setEditing(null)}
        />
      )}
      <Dialog
        open={confirm === 'save'}
        onClose={() => setConfirm(null)}
        title={t('grid.confirmTitle')}
        description={t('review.confirmErrors', { n: errorCount, ok: validCount })}
        confirmLabel={t('review.save', { n: validCount })}
        confirmLoading={create.isPending}
        onConfirm={() => void save()}
      />
      <Dialog
        open={confirm === 'discard'}
        variant="destructive"
        onClose={() => setConfirm(null)}
        title={t('grid.discardTitle', { n: filled })}
        description={t('review.discardBody')}
        confirmLabel={t('grid.discard')}
        onConfirm={onDone}
      />
    </section>
  );
}

/** Filas que se parecen a algo ya anotado (pegar dos veces el mismo aviso): índice → número del movimiento. */
function useDuplicates(drafts: ReadonlyArray<CreateManyDraft | null>): ReadonlyMap<number, number> {
  const ws = useWorkspaceId();
  const wanted = useDebounced(drafts.slice(0, MAX_CHECKS), 350);
  const q = useCuadraQuery({ ...captureDefs.reviewCheck(ws, wanted), keepPrevious: true, enabled: wanted.some((d) => d !== null) });
  return useMemo(() => new Map((q.data ?? []).flatMap((s, i) => (s === null ? [] : [[i, s] as const]))), [q.data]);
}
