// /e/:wsId/captura?cuenta=&tipo= — Captura en tabla (escritorio primero, DESIGN §10.8) y, en móvil, la Ráfaga
// (§10.9). Lo que quede a medias se retoma al volver. Los lotes guardados viven en su página.
import { isOpenAccount, paperSum } from '../../../core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Layers } from 'lucide-react';
import { useAccounts, useFormSchema, useWorkspaceId } from '../../../app/data/hooks';
import { AccountPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint } from '../../../app/state/breakpoint';
import type { CaptureDrafts, CaptureInput, Id, IsoDate } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { Button, ButtonGroup, Dialog, Field, FieldGroup, InfoTip, Input, PageHeader, formatExpression } from '../../../ui';
import { BurstCapture } from '../components/BurstCapture';
import { CaptureGrid } from '../components/CaptureGrid';
import { DateGroup } from '../components/DateGroup';
import { rowErrorText } from '../components/rowError';
import { LoadError, Loading, NoAccounts } from '../components/States';
import { Tape } from '../components/Tape';
import { TextReview } from '../components/TextReview';
import { useDrafts } from '../components/useDraft';
import { defaultBatchLabel, isNotSaved, useSaveBatch } from '../components/useSaveBatch';
import { captureDefs } from '../data';
import { useCurrency, useDebounced, useRequiredFields, useSignedAmount, useToday, useWhenReady } from '../hooks';
import { parseAmountText } from '../logic/amount';
import { isoToDmy } from '../logic/dates';
import { burstItems, controlGate } from '../logic/burst';
import { parseEntryParams, pickAccount, type EntryKind } from '../logic/entry';
import { buildColumns, emptyRow, ensureTrailingRow, evaluateGrid, isRowBlank, keepUnsaved, type GridRow } from '../logic/grid';
import { clearInbox, peekInbox, useInbox } from '../logic/inbox';
import type { Reading } from '../logic/quick';
import '../capture.css';

type Draft = CaptureDrafts['grid'];

export function Component() {
  const t = useT('capture');
  const [search] = useSearchParams();
  const params = parseEntryParams(search);
  const compact = useBreakpoint() === 'compact';
  const accounts = useAccounts();
  // Varias filas leídas en «Anotar»: se revisan aquí. Si ya había algo a medias en la captura, sigue montado debajo.
  const ws = useWorkspaceId();
  const [fromText] = useState(() => peekInbox(ws, 'review') !== null);
  const incoming = useInbox(ws, 'review');
  const go = useGo();
  const drafts = useDrafts(ws);
  const keep = drafts?.keep;
  const keepKeypad = useCallback((d: CaptureDrafts['keypad']) => keep?.('keypad', d), [keep]);
  const keepGrid = useCallback((d: Draft) => keep?.('grid', d), [keep]);
  const [reading, setReading] = useState<Reading | null>(incoming);
  useEffect(() => {
    if (incoming === null) return;
    setReading(incoming);
    clearInbox(incoming);
  }, [incoming]);
  const defaults = useCuadraQuery(queryDefs.captureDefaults(ws));
  if (accounts.isPending || defaults.isPending || drafts === null) return <Loading />;
  if (accounts.isError) return <LoadError error={accounts.error} onRetry={() => void accounts.refetch()} />;
  const accountId = pickAccount(accounts.data, [params.accountId, defaults.data?.accountIds[0]]);
  const kind: EntryKind = params.kind === 'income' ? 'income' : 'expense';
  return (
    <div className="cap-page">
      <PageHeader
        title={t(reading !== null ? 'review.title' : 'table.title')}
        actions={
          <Button variant="ghost" icon={Layers} onClick={() => go(`/e/${ws}/lotes`)}>
            {t('batches.open')}
          </Button>
        }
      />
      {accountId === null ? (
        <NoAccounts />
      ) : (
        <>
          {reading === null ? null : <TextReview reading={reading} initialAccountId={accountId} onDone={() => setReading(null)} />}
          {reading !== null && fromText ? null : (
            <div className={reading === null ? 'cap-part' : 'cap-part cap-part--away'}>
              {compact ? (
                <BurstCapture initialAccountId={accountId} initialKind={kind} onDraft={keepKeypad} beforeSave={drafts.flush} {...(drafts.found.keypad === undefined ? {} : { draft: drafts.found.keypad })} />
              ) : (
                <GridCapture initialAccountId={accountId} initialKind={kind} onDraft={keepGrid} beforeSave={drafts.flush} {...(drafts.found.grid === undefined ? {} : { draft: drafts.found.grid })} />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function GridCapture({ initialAccountId, initialKind, draft, onDraft, beforeSave }: { initialAccountId: Id; initialKind: EntryKind; draft?: Draft; onDraft: (draft: Draft) => void; beforeSave: () => Promise<void> }) {
  const t = useT('capture');
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const money = useSignedAmount();
  const locale = getLocale();
  const accounts = useAccounts().data ?? [];
  const seq = useRef(0);
  const makeId = () => `row-${(seq.current += 1)}`;

  const [label, setLabel] = useState(() => draft?.label ?? defaultBatchLabel());
  // La cuenta del borrador, si todavía se puede anotar en ella.
  const [accountId, setAccountId] = useState<Id>(() => (accounts.some((a) => a.id === draft?.accountId && isOpenAccount(a)) ? draft!.accountId : initialAccountId));
  const [kind, setKind] = useState<EntryKind>(draft?.kind ?? initialKind);
  const [date, setDate] = useState<IsoDate>(draft?.date ?? today);
  const [controlText, setControlText] = useState(draft?.control ?? '');
  const [rows, setRows] = useState<GridRow[]>(() => ensureTrailingRow((draft?.rows ?? []).map((cells) => ({ id: makeId(), cells })), makeId));
  const [resumed, setResumed] = useState(draft !== undefined);
  /** Lo último escrito, para quien vuelve de esperar un guardado. */
  const latest = useRef(rows);
  latest.current = rows;
  useEffect(() => {
    const written = rows.filter((r) => !isRowBlank(r));
    onDraft(written.length === 0 ? undefined : { accountId, kind, control: controlText, label, date, rows: written.map((r) => ({ ...r.cells })) });
  }, [rows, accountId, kind, controlText, label, date, onDraft]);
  const [showAll, setShowAll] = useState(false);
  const [focusError, setFocusError] = useState(0);
  const [confirm, setConfirm] = useState<null | 'save' | 'discard'>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** Filas que el último guardado dejó en la tabla. */
  const [left, setLeft] = useState(0);

  const schema = useFormSchema(kind);
  const columns = useMemo(
    () => buildColumns(schema.data?.fields ?? [], { date: t('grid.date'), description: t('grid.description'), amount: t('grid.amount') }),
    [schema.data, t],
  );
  const { required, pending: requiredPending } = useRequiredFields();
  const ctx = { today, locale, minorDigits: currency.minorDigits, required };
  const summary = evaluateGrid(rows, columns, ctx);
  const control = parseAmountText(controlText, locale, currency.minorDigits);
  const controlMinor = control.status === 'ok' ? control.minor : null;
  const sumMinor = paperSum(burstItems(summary.results.flatMap((r) => (r.capture === null || r.minor === null ? [] : [{ minor: r.minor }])), kind, accountId), accountId, 'net').sumMinor;
  const diff = controlMinor === null ? null : controlMinor - sumMinor;

  const input: CaptureInput = {
    workspaceId: ws,
    accountId,
    kind,
    date,
    label: label.trim(),
    rows: summary.results.map((r) => r.capture ?? { amount: '', description: '' }),
    controlTotalMinor: controlMinor,
  };
  // Vista previa del núcleo: valida lo que la tabla no sabe (campos u opciones desactivados, cuenta archivada…).
  const debounced = useDebounced(input, 400);
  const preview = useCuadraQuery({ ...captureDefs.preview(ws, debounced), enabled: summary.validCount > 0, keepPrevious: true });
  const serverErrors = useMemo(() => {
    const m = new Map<number, string>();
    for (const e of preview.data?.rowErrors ?? []) m.set(e.index, rowErrorText(e.error));
    return m;
  }, [preview.data]);
  const errorRows = summary.errorCount + [...serverErrors.keys()].filter((i) => (summary.results[i]?.issues.length ?? 0) === 0).length;

  const save = useSaveBatch();
  const tapeLines = summary.results
    .filter((r) => r.capture !== null && r.minor !== null)
    .map((r) => ({ id: rows[r.index]!.id, minor: r.minor!, kind, description: r.capture!.description }));

  // Un guardado a la vez: Ctrl+Enter dos veces seguidas (o Enter en el diálogo) no debe escribir el lote dos veces.
  // `save.isPending` llega tarde (tras el render); el ref se marca en el mismo evento.
  const saving = useRef(false);
  const controlRef = useRef<HTMLInputElement>(null);
  const attempt = () => {
    if (saving.current) return;
    setShowAll(true);
    setSaveError(null);
    if (summary.validCount === 0) {
      setSaveError(summary.errorCount > 0 ? t('grid.fixErrors') : t('grid.nothing'));
      setFocusError((n) => n + 1);
      return;
    }
    const gate = controlGate(control, diff, errorRows);
    if (gate === 'block') {
      setSaveError(t('batch.controlInvalid'));
      controlRef.current?.focus();
      return;
    }
    if (gate === 'confirm') {
      setConfirm('save');
      return;
    }
    void doSave();
  };
  // Sin los campos del espacio, sus columnas no están y el lote perdería lo de esas celdas: se guarda al llegar.
  const later = useWhenReady(!schema.isPending && !requiredPending, attempt);
  const doSave = async () => {
    if (saving.current) return;
    saving.current = true;
    setConfirm(null);
    const sent = rows;
    // Dónde está cada fila en el borrador, que no lleva las vacías.
    let at = 0;
    const inDraft = sent.map((row) => (isRowBlank(row) ? -1 : at++));
    try {
      await beforeSave();
      const r = await save.mutateAsync({ ...input, acceptControlMismatch: true, draft: { slot: 'grid', rows: inDraft } });
      const saved = new Set(r.value.savedRowIndexes.map((i) => sent[i]!.id));
      const rest = keepUnsaved(latest.current, saved, makeId);
      const kept = rest.filter((row) => !isRowBlank(row)).length;
      setRows(rest);
      setLeft(kept);
      setResumed(false);
      // Con filas por arreglar, el control y el nombre del papel siguen puestos.
      setShowAll(kept > 0);
      if (kept === 0) {
        setControlText('');
        setLabel(defaultBatchLabel());
      }
    } catch (e) {
      if (isNotSaved(e)) setSaveError(t('grid.nothing'));
      else setSaveError(tGlobal('common.error.unknown'));
    } finally {
      saving.current = false;
    }
  };

  const confirmText = [
    errorRows > 0 ? t('grid.confirmErrors', { n: errorRows, ok: summary.validCount }) : null,
    diff !== null && diff !== 0 ? t('grid.confirmMismatch', { amount: money(Math.abs(diff)) }) : null,
  ]
    .filter(Boolean)
    .join(' ');
  const filled = rows.filter((r) => !isRowBlank(r)).length;

  return (
    <>
      {resumed && filled > 0 ? (
        <p className="cap-meta" role="status">
          {t('draft.resumed', { n: filled })}
        </p>
      ) : null}
      <FieldGroup row>
        <Field label={t('batch.label')}>
          <Input value={label} onChange={(e) => setLabel(e.currentTarget.value)} />
        </Field>
        <Field label={t('account.label')}>
          <AccountPicker accounts={accounts} value={accountId} onChange={setAccountId} />
        </Field>
        <Field label={t('kind.label')}>
          <ButtonGroup<EntryKind>
            label={t('kind.label')}
            value={kind}
            onChange={setKind}
            options={[
              { value: 'income', label: tGlobal('ui.kind.income'), tone: 'var(--in)' },
              { value: 'expense', label: tGlobal('ui.kind.expense'), tone: 'var(--out)' },
            ]}
          />
        </Field>
        <DateGroup label={t('batch.date')} value={date} onChange={(d) => d !== '' && setDate(d)} today={today} quick={false} />
        <Field label={t('batch.control')} aside={t('optional')} {...(control.status === 'invalid' ? { error: t('amount.invalid') } : {})}>
          <Input
            ref={controlRef}
            className="num"
            inputMode="decimal"
            autoComplete="off"
            prefix={currency.symbol ?? currency.code}
            value={controlText}
            onChange={(e) => {
              setControlText(e.currentTarget.value);
              setSaveError(null);
            }}
            onBlur={() => control.status === 'ok' && setControlText(formatExpression(control.expr, locale))}
          />
        </Field>
      </FieldGroup>

      <div className="cap-work">
        <div className="cap-work__grid">
          {schema.isError ? <LoadError error={schema.error} onRetry={() => void schema.refetch()} /> : null}
          <CaptureGrid
            caption={t('grid.caption')}
            columns={columns}
            rows={rows}
            onRowsChange={(r) => {
              setRows(r);
              setSaveError(null);
            }}
            results={summary.results}
            serverErrors={serverErrors}
            showAll={showAll}
            ctx={ctx}
            defaultDate={isoToDmy(date)}
            makeId={makeId}
            onSave={later.ask}
            focusErrorSignal={focusError}
          />
        </div>
        <Tape className="cap-work__tape" title={t('tape.title')} lines={tapeLines} sumMinor={sumMinor} controlMinor={controlMinor} empty={t('tape.empty')} />
      </div>

      <div className="cap-actions">
        <InfoTip>{t('grid.keys')}</InfoTip>
        {saveError === null ? null : (
          <p className="cap-error" role="alert">
            {saveError}
          </p>
        )}
        {left > 0 && filled > 0 ? (
          <p className="cap-meta" role="status">
            {t('refused.kept', { n: left })}
            {serverErrors.size === 0 ? null : ` ${[...new Set(serverErrors.values())].join(' ')}`}
          </p>
        ) : null}
        {errorRows > 0 && showAll ? <p className="cap-meta">{t('grid.errorRows', { n: errorRows })}</p> : null}
        {filled === 0 ? null : (
          <Button variant="ghost" onClick={() => setConfirm('discard')}>
            {t('grid.discard')}
          </Button>
        )}
        <Button variant="primary" onClick={later.ask} loading={save.isPending || later.waiting} aria-keyshortcuts="Control+Enter">
          {summary.validCount > 0 ? t('grid.saveN', { n: summary.validCount }) : t('grid.save')}
        </Button>
      </div>

      <Dialog
        open={confirm === 'save'}
        onClose={() => setConfirm(null)}
        title={t('grid.confirmTitle')}
        description={confirmText}
        confirmLabel={t('grid.saveAnyway')}
        confirmLoading={save.isPending}
        onConfirm={() => void doSave()}
      />
      <Dialog
        open={confirm === 'discard'}
        variant="destructive"
        onClose={() => setConfirm(null)}
        title={t('grid.discardTitle', { n: filled })}
        description={t('grid.discardBody')}
        confirmLabel={t('grid.discard')}
        onConfirm={() => {
          setConfirm(null);
          setRows([emptyRow(makeId())]);
          setLeft(0);
          setShowAll(false);
          setControlText('');
        }}
      />
    </>
  );
}
