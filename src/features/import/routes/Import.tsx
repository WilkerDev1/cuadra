// Traer lo que ya tienes: un Excel, un CSV, un archivo del banco o una lista pegada, en una sola pantalla. Se lee, se
// entiende y se enseña como quedará; solo se pregunta lo dudoso, y al final hay un «Deshacer» para todo.
import { Columns3 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useFields, usePushToast, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { AccountPicker } from '../../../app/data/pickers';
import { importDone, playMoment } from '../../../app/moments';
import { entityPath } from '../../../app/registry/entities';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { TaskFrame, useTask } from '../../../app/registry/task';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { leaveFile, takeFile } from '../../../app/state/openedFile';
import { clearSharedText, peekSharedText } from '../../../app/state/sharedText';
import { doubtsOf, isDomainError, rowTotals, type AccountWithBalance, type ColumnMapping, type Currency, type Decision, type Field as SpaceField, type Id } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, getLocale } from '../../../i18n/format';
import { Banner, Button, Chip, EmptyState, Field, IconButton, InOut, Progress, Select, Sheet, Skeleton } from '../../../ui';
import { Columns } from '../components/Columns';
import { Doubts } from '../components/Doubts';
import { FileStep } from '../components/FileStep';
import { Outcome, type Brought } from '../components/Outcome';
import { Rows } from '../components/Rows';
import { RowSheet } from '../components/RowSheet';
import { mappingFromTargets, optionsOf, outOf, targetsFromMapping, type MapOptions, type Showing, type Target } from '../logic';
import { pickSheet, readFile, readText, type ReadContext, type ReadFailure, type ReadResult, type Source } from '../source';
import { useReview } from '../useReview';
import '../import.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const workspace = useWorkspace();
  const accounts = useAccounts();
  const fields = useFields({ includeInactive: true });
  const go = useGo();
  if (workspace.isPending || accounts.isPending || fields.isPending) return <Skeleton rows={6} />;
  if (workspace.isError || accounts.isError || fields.isError) return <Banner tone="error">{errorMessage(workspace.error ?? accounts.error ?? fields.error, t)}</Banner>;
  if (workspace.data.archivedAt !== null) return <EmptyState message={t('import.archived')} />;
  if (accounts.data.length === 0) return <EmptyState message={t('import.noAccounts')} action={<Button onClick={() => go(`/e/${ws}/cuentas/nueva`)}>{t('import.newAccount')}</Button>} />;
  return <Bring key={ws} accounts={accounts.data} fields={fields.data} currency={workspace.data.currency} />;
}

function Bring({ accounts, fields, currency }: { accounts: readonly AccountWithBalance[]; fields: readonly SpaceField[]; currency: Currency }) {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const go = useGo();
  const sheet = useSheet();
  const compact = useBreakpoint() === 'compact';
  const pushToast = usePushToast();
  const warn = (error: unknown) => pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });

  const [text, setText] = useState('');
  const [opening, setOpening] = useState(false);
  const [failure, setFailure] = useState<ReadFailure | null>(null);
  const [book, setBook] = useState<{ file: File; review: boolean } | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [accountId, setAccountId] = useState<Id>(accounts[0]!.id);
  const [targets, setTargets] = useState<Target[]>([]);
  const [options, setOptions] = useState<MapOptions>(optionsOf({}));
  const [accountMap, setAccountMap] = useState<Record<string, Id>>({});
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [showing, setShowing] = useState<Showing>('all');
  const [openRow, setOpenRow] = useState<number | null>(null);
  const [taxes, setTaxes] = useState(true);
  const [brought, setBrought] = useState<Brought | null>(null);
  const review = useReview(ws, fields, warn);
  const { reading, busy } = review;
  const task = useTask(['archivo', 'revisar'] as const, { reachable: (s) => s === 'archivo' || source !== null });

  const ctx: ReadContext = { cuadra, accountId, fields, currency };
  const mapped = useMemo(() => mappingFromTargets(targets, options), [targets, options]);
  const { setDirty } = sheet;
  useEffect(() => setDirty(source !== null && brought === null), [source, brought, setDirty]);

  const withAccounts = (mapping: ColumnMapping, names: Record<string, Id>): ColumnMapping => (Object.keys(names).length === 0 ? mapping : { ...mapping, accountMap: names });

  const reset = () => {
    review.clear();
    setSource(null);
    setText('');
    setBook(null);
    setFailure(null);
    setBrought(null);
    setAccountMap({});
    setShowing('all');
    task.go('archivo');
  };

  const start = async (next: Source, account = accountId) => {
    setSource(next);
    setShowing('all');
    setAccountMap({});
    task.go('revisar');
    let mapping: ColumnMapping | null = null;
    if (next.kind === 'table') {
      const suggested = cuadra.importCsv.suggestMapping(next.raw, [...fields]);
      const nextTargets = targetsFromMapping(next.raw.headers.length, suggested);
      const nextOptions = optionsOf(suggested);
      setTargets(nextTargets);
      setOptions(nextOptions);
      const result = mappingFromTargets(nextTargets, nextOptions);
      if (!result.ok) return review.clear();
      mapping = result.mapping;
    }
    if ((await review.read(next, mapping, account, false)) !== 'done') {
      setSource(null);
      task.go('archivo');
    }
  };
  const take = (result: ReadResult) => {
    setFailure('reason' in result ? result.reason : null);
    setBook('book' in result ? { file: result.book, review: result.review } : null);
    if (result.ok) void start(result.source);
  };
  const openFile = async (file: File) => {
    setOpening(true);
    take(await readFile(ctx, file));
    setOpening(false);
  };

  // Lo que se compartió con Cuadra espera aquí desde antes de abrir esta pantalla.
  const received = useRef(false);
  useEffect(() => {
    if (received.current) return;
    received.current = true;
    const file = takeFile();
    const shared = peekSharedText();
    if (file !== null) void openFile(file);
    else if (shared !== null) {
      clearSharedText();
      setText(shared);
      take(readText(ctx, shared, t('import.text.name')));
    }
  }, []);

  const again = (mapping: ColumnMapping | null, account: Id, keep: boolean) => source !== null && void review.read(source, mapping, account, keep);
  const chooseAccount = (id: Id) => {
    setAccountId(id);
    if (source?.kind === 'text') again(null, id, true);
    else if (mapped.ok) again(withAccounts(mapped.mapping, accountMap), id, true);
  };
  const nameAccount = (name: string, id: Id) => {
    const names = { ...accountMap, [name]: id };
    setAccountMap(names);
    if (mapped.ok) again(withAccounts(mapped.mapping, names), accountId, true);
  };
  const setColumns = (nextTargets: Target[], nextOptions: MapOptions) => {
    setTargets(nextTargets);
    setOptions(nextOptions);
  };
  const readColumns = () => {
    setColumnsOpen(false);
    setShowing('all');
    if (mapped.ok) again(withAccounts(mapped.mapping, accountMap), accountId, false);
  };

  const decide = (...ds: Decision[]) => {
    review.decide(...ds);
    const n = ds.reduce((most, d) => Math.max(most, d.rows.length), 0);
    if (n > 1) pushToast({ message: 'import.decided', params: { n }, undo: () => review.undo(ds.length) });
  };

  const commit = async () => {
    if (reading === null || source === null) return;
    const { base, review: { rows, include } } = reading;
    const out = await review.run('save', (pace) =>
      cuadra.importCsv.commit(ws, accountId, { ...base, rows: [...rows], fileTotals: rowTotals(rows, () => true) }, {
        include: [...include], fill: [...include], taxes, fileName: source.name, ...(source.kind === 'table' && mapped.ok ? { mapping: withAccounts(mapped.mapping, accountMap) } : {}), ...pace,
      }),
    );
    if (out === null) return;
    const totals = rowTotals(rows, (r) => include.has(r.index));
    const matches = new Map(rows.flatMap((r) => (r.match == null ? [] : [[r.index, r.match] as const])));
    setBrought({
      result: out.value,
      inMinor: totals.inMinor,
      outMinor: totals.outMinor,
      expected: out.value.rows.flatMap(({ index, transactionId }) => {
        const match = matches.get(index);
        return match === undefined ? [] : [{ transactionId, match }];
      }),
    });
    playMoment(importDone(out.value));
  };

  // ── Conciliar en vez de repetir ──
  const canReconcile = source?.kind === 'table' && source.statement && source.file !== null && entityPath(ws, 'reconciliation', 'x') !== null;
  const reconcile = async () => {
    if (source?.kind !== 'table' || source.file === null) return;
    try {
      const sheetRows = source.sheets.find((s) => s.sheet === source.sheet);
      const { value } = await cuadra.reconciliation.start({
        accountId,
        fileName: source.name,
        source: sheetRows !== undefined ? { kind: 'rows', rows: sheetRows.data } : { kind: 'bytes', bytes: new Uint8Array(await source.file.arrayBuffer()) },
      });
      sheet.setDirty(false);
      const path = entityPath(ws, 'reconciliation', value.statement.id);
      if (path !== null) go(path, { replace: true });
    } catch (error) {
      warn(isDomainError(error) ? error : new Error(t('import.file.failed')));
    }
  };

  const rows = useMemo(() => {
    if (reading === null) return [];
    const { review: now } = reading;
    if (showing === 'out') return outOf(now);
    if (showing === 'all') return now.rows.filter((r) => now.include.has(r.index) || r.status === 'error');
    const which = new Set(typeof showing === 'object' ? showing.rows : doubtsOf(now).find((d) => d.doubt === showing)?.rows);
    return now.rows.filter((r) => which.has(r.index));
  }, [reading, showing]);

  if (brought !== null) return <Outcome brought={brought} onAgain={reset} />;

  const labels = { archivo: t('import.step.file'), revisar: t('import.step.review') };
  if (task.step === 'archivo')
    return (
      <TaskFrame
        task={task}
        labels={labels}
        {...(text.trim() === '' ? {} : { primary: { label: t('import.text.read'), onSelect: () => take(readText(ctx, text, t('import.text.name'))) } })}
      >
        {book === null ? null : (
          <Banner
            title={t(book.review ? 'import.book.review' : 'import.book.title')}
            action={
              <span className="imp-actions">
                {book.review ? null : (
                  <Button size="sm" onClick={() => { leaveFile(book.file); go('/respaldo'); }}>{t('import.book.restore')}</Button>
                )}
                <Button size="sm" onClick={() => { leaveFile(book.file); go('/abrir'); }}>{t(book.review ? 'import.book.see' : 'import.book.client')}</Button>
              </span>
            }
          />
        )}
        <FileStep workspaceId={ws} text={text} onText={setText} onFile={(f) => void openFile(f)} reading={opening} failure={failure} />
      </TaskFrame>
    );

  const aside = (
    <div className="imp-aside">
      {reading === null ? null : <Totals reading={reading} currency={currency} />}
      <div className="imp-aside__set">
        <Field label={t('import.account')}>
          <AccountPicker accounts={accounts} value={accountId} onChange={chooseAccount} />
        </Field>
        {source?.kind === 'table' && source.sheets.length > 1 ? (
          <Field label={t('import.sheet')}>
            <Select options={source.sheets.map((s) => ({ value: s.sheet, label: s.sheet }))} value={source.sheet ?? ''} onChange={(v) => take(pickSheet(ctx, source.sheets, source.file, source.name, v))} />
          </Field>
        ) : null}
        {source?.kind === 'table' && reading !== null ? (
          compact ? (
            <IconButton label={t('import.columns')} icon={Columns3} onClick={() => setColumnsOpen(true)} />
          ) : (
            <Button icon={Columns3} onClick={() => setColumnsOpen(true)}>
              {t('import.columns')}
            </Button>
          )
        ) : null}
      </div>
    </div>
  );
  const columns = source?.kind === 'table' ? <Columns raw={source.raw} fields={fields} targets={targets} options={options} missing={mapped.ok ? [] : mapped.missing} onChange={setColumns} /> : null;

  if (busy !== null)
    return (
      <TaskFrame task={task} labels={labels} secondary={<Button size="lg" onClick={review.cancel}>{t('import.cancel')}</Button>}>
        <Busy busy={busy} />
      </TaskFrame>
    );
  // No se entendió qué es cada columna: se pregunta aquí mismo.
  if (reading === null)
    return (
      <TaskFrame task={task} labels={labels} aside={aside} primary={{ label: t('import.columns.read'), onSelect: () => mapped.ok && readColumns() }}>
        {columns}
      </TaskFrame>
    );

  const { base, review: now } = reading;
  const count = now.include.size;
  const earlier = base.earlier;
  const selected = openRow === null ? null : (now.rows.find((r) => r.index === openRow) ?? null);
  return (
    <TaskFrame task={task} labels={labels} aside={aside} {...(count === 0 ? {} : { primary: { label: t('import.bring', { n: count }), onSelect: () => void commit() } })}>
      {earlier !== null ? (
        <Banner action={<Button onClick={() => { sheet.setDirty(false); go(entityPath(ws, 'batch', earlier.batchId) ?? `/e/${ws}/movimientos`); }}>{t('import.earlier.open')}</Button>}>
          {t(count === 0 ? 'import.earlier.all' : 'import.earlier.some', { date: formatDate(earlier.at.slice(0, 10), getLocale()), n: count })}
        </Banner>
      ) : canReconcile ? (
        <Banner action={<Button onClick={() => void reconcile()}>{t('import.statement.go')}</Button>}>{t('import.statement')}</Banner>
      ) : null}
      <Doubts preview={base} review={now} taxes={taxes} onTaxes={setTaxes} onShow={setShowing} onDecide={decide} onAccount={nameAccount} />
      {showing === 'all' ? null : (
        <div>
          <Chip variant="filter" onRemove={() => setShowing('all')}>
            {typeof showing === 'object' ? showing.label : t(showing === 'out' ? 'import.showing.out' : `import.showing.${showing}`)}
          </Chip>
        </div>
      )}
      {rows.length === 0 ? (
        showing === 'all' ? <EmptyState variant="no-results" message={t(earlier === null ? 'import.nothing' : 'import.nothing.known')} /> : <EmptyState variant="no-results" message={t('import.showing.none')} action={<Button onClick={() => setShowing('all')}>{t('import.showing.all')}</Button>} />
      ) : (
        <Rows key={JSON.stringify(showing).slice(0, 80)} rows={rows} include={now.include} fields={fields} accounts={accounts} currency={currency} accountId={accountId} onOpen={(r) => setOpenRow(r.index)} onInclude={(r, on) => review.decide({ do: 'include', rows: [r.index], on })} />
      )}
      <RowSheet row={selected} review={now} fields={fields} headers={source?.kind === 'table' ? source.raw.headers : []} onDecide={decide} onClose={() => setOpenRow(null)} />
      <Sheet open={columnsOpen} onClose={() => setColumnsOpen(false)} title={t('import.columns')} footer={<Button variant="primary" size="lg" fullWidth onClick={() => mapped.ok && readColumns()}>{t('import.columns.read')}</Button>}>
        {columns}
      </Sheet>
    </TaskFrame>
  );
}

function Totals({ reading, currency }: { reading: NonNullable<ReturnType<typeof useReview>['reading']>; currency: Currency }) {
  const totals = useMemo(() => rowTotals(reading.review.rows, (r) => reading.review.include.has(r.index)), [reading]);
  return <InOut inMinor={totals.inMinor} outMinor={totals.outMinor} currency={currency} />;
}

function Busy({ busy }: { busy: NonNullable<ReturnType<typeof useReview>['busy']> }) {
  const t = useT();
  const { progress, what } = busy;
  if (progress === null || progress.total === 0) return <Skeleton rows={6} label={t(`import.busy.${what}`)} />;
  const n = new Intl.NumberFormat(getLocale());
  return <Progress label={t(`import.busy.${progress.phase}`)} value={progress.done / progress.total} detail={t('import.busy.count', { done: n.format(progress.done), total: n.format(progress.total) })} />;
}
