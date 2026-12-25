// Traer lo que ya tienes: un Excel, un CSV, el PDF o el archivo del banco o una lista pegada, en una sola pantalla. Se lee, se
// entiende y se enseña como quedará; solo se pregunta lo dudoso, y al final hay un «Deshacer» para todo.
import { Columns3 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { typedBalance } from '../../../app/data/bankBalance';
import { BankSays, focusBalance, type Says } from '../../../app/data/BankSays';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useFields, useMoneyFormat, usePushToast, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { keepPdfReader } from '../../../app/data/pdf';
import { AccountPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { importDone, playMoment } from '../../../app/moments';
import { entityPath } from '../../../app/registry/entities';
import { useModule } from '../../../app/registry/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { TaskFrame, useTask } from '../../../app/registry/task';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { leaveFile, takeFile } from '../../../app/state/openedFile';
import { clearSharedText, peekSharedText } from '../../../app/state/sharedText';
import { doubtsOf, isDomainError, reviewedLayout, rowTotals, toIsoDate, type AccountWithBalance, type ColumnMapping, type Currency, type Decision, type DomainError, type Field as SpaceField, type Id, type IsoDate, type StatementInput } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate, getLocale } from '../../../i18n/format';
import { Banner, Button, Chip, EmptyState, Field, FieldGroup, IconButton, InOut, Progress, Select, Sheet, SheetSave, Skeleton, Stamp } from '../../../ui';
import { Columns } from '../components/Columns';
import { Doubts } from '../components/Doubts';
import { FileStep } from '../components/FileStep';
import { Outcome, type Brought } from '../components/Outcome';
import { Rows } from '../components/Rows';
import { RowSheet } from '../components/RowSheet';
import { mappingFromTargets, optionsOf, outOf, saidFor, targetsFromMapping, type MapOptions, type Reading, type Showing, type Target } from '../logic';
import { bring, pickSheet, readFile, readText, reread, type ReadContext, type ReadFailure, type ReadResult, type Source } from '../source';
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

interface Open {
  source: Source;
  targets: Target[];
  options: MapOptions;
}

function Bring({ accounts, fields, currency }: { accounts: readonly AccountWithBalance[]; fields: readonly SpaceField[]; currency: Currency }) {
  const t = useT();
  const money = useMoneyFormat();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const go = useGo();
  const sheet = useSheet();
  const today = useToday();
  const resume = (id: Id) => {
    sheet.setDirty(false);
    const path = entityPath(ws, 'reconciliation', id);
    if (path !== null) sheet.leaveTo(path);
  };
  const compact = useBreakpoint() === 'compact';
  const pushToast = usePushToast();
  const warn = (error: unknown) => pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });

  const [text, setText] = useState('');
  const [opening, setOpening] = useState(false);
  const [failure, setFailure] = useState<ReadFailure | DomainError | null>(null);
  /** Un PDF con contraseña, mientras se pide. Lo escrito no sale del campo. */
  const [locked, setLocked] = useState<{ file: File; wrong: boolean } | null>(null);
  /** Un papel del que no sale ninguna lista: se puede anotar a mano con él adjunto. */
  const [papers, setPapers] = useState<File | null>(null);
  const [book, setBook] = useState<{ file: File; review: boolean } | null>(null);
  /** Lo que está abierto en «Revisar», se haya podido leer ya o falten columnas. */
  const [open, setOpen] = useState<Open | null>(null);
  // `?cuenta=`: se vino desde esa cuenta a traer su archivo.
  const [params] = useSearchParams();
  const [accountId, setAccountId] = useState<Id>(() => (accounts.find((a) => a.id === params.get('cuenta')) ?? accounts[0]!).id);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [showing, setShowing] = useState<Showing>('all');
  const [openRow, setOpenRow] = useState<number | null>(null);
  const [taxes, setTaxes] = useState(true);
  const withTaxes = useModule('taxes');
  const [brought, setBrought] = useState<Brought | null>(null);
  // `?conciliar=1`: se vino desde «Conciliar» a por su archivo, con lo que ya se hubiera escrito del banco.
  const wanted = params.get('conciliar') === '1';
  const [starting, setStarting] = useState(false);
  /** El archivo no trae saldo: se pregunta antes de conciliar. */
  const [asking, setAsking] = useState<{ input: StatementInput; date: IsoDate } | null>(null);
  /** Se dijeron a mano las columnas o una cuenta: también es algo que perder. */
  const edited = useRef(false);
  const received = useRef(false);
  /** El texto compartido que tomó esta pantalla. */
  const taken = useRef<string | null>(null);
  /** Cuál es la última apertura: una que se quedó atrás no toca la pantalla. */
  const latest = useRef(0);
  /** Traer se cerró: un archivo que se estaba abriendo no navega ni toca nada. */
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const review = useReview(ws, fields, warn);
  const { reading, busy } = review;
  const source = open?.source ?? null;
  // La cuenta con la que se leyó es la que se enseña y donde se guarda.
  const account = reading?.accountId ?? accountId;
  const halfDone = useCuadraQuery(queryDefs.openStatement(ws, account)).data;
  // Una lista compartida que aún no se ha leído: recargar en «Revisar» se queda en «Revisar».
  const task = useTask(['archivo', 'revisar'] as const, { reachable: (s) => s === 'archivo' || open !== null || (!received.current && peekSharedText() !== null) });

  const ctx: ReadContext = { cuadra, accountId: account, accounts, fields, currency, today };
  const mapped = useMemo(() => mappingFromTargets(open?.targets ?? [], open?.options ?? optionsOf({})), [open]);
  const { setDirty } = sheet;
  const dirty = brought === null && (open !== null || text.trim() !== '');
  useEffect(() => setDirty(dirty), [dirty, setDirty]);
  // Recargar o cerrar la pestaña no pasa por la hoja: que lo pregunte el navegador.
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: Event) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [dirty]);

  // Solo el que se tomó aquí: uno que llegó después espera su turno.
  const forgetShared = () => {
    if (taken.current !== null && peekSharedText() === taken.current) clearSharedText();
    taken.current = null;
  };

  const reset = () => {
    review.clear();
    forgetShared();
    setOpen(null);
    setText('');
    setBook(null);
    setFailure(null);
    setLocked(null);
    setPapers(null);
    setBrought(null);
    setShowing('all');
    task.go('archivo');
  };

  const start = async (next: Source, into: Id = account) => {
    const turn = ++latest.current;
    const before = { open, reading, edited: edited.current };
    const suggested = next.kind === 'table' ? next.suggested : {};
    const columns: Open = { source: next, targets: next.kind === 'table' ? targetsFromMapping(next.raw.headers.length, suggested) : [], options: optionsOf(suggested) };
    setOpen(columns);
    setShowing('all');
    edited.current = false;
    if (task.step !== 'revisar') task.go('revisar');
    const result = mappingFromTargets(columns.targets, columns.options);
    const mapping = next.kind === 'table' && result.ok ? result.mapping : null;
    // Sin saber qué es cada columna, se pregunta antes de leer.
    if (next.kind === 'table' && mapping === null) review.clear();
    else if ((await review.read(next, mapping, into)) !== 'done') {
      if (turn !== latest.current) return;
      setOpen(before.open);
      edited.current = before.edited;
      if (before.open === null) task.go('archivo');
      return;
    }
    const left: Reading | null = before.reading;
    if (left === null || (left.log.length === 0 && !before.edited)) return;
    pushToast({
      message: 'import.replaced',
      undo: () => {
        // Lo que se estuviera leyendo ya no toca la pantalla.
        latest.current += 1;
        setOpen(before.open);
        review.restore(left);
        edited.current = before.edited;
        setShowing('all');
      },
    });
  };
  const isCard = (id: Id): boolean => accounts.find((a) => a.id === id)?.type === 'card';
  const take = (result: ReadResult, into?: Id) => {
    setFailure('reason' in result ? result.reason : null);
    setBook('book' in result ? { file: result.book, review: result.review } : null);
    if (result.ok) void start(result.source, into);
  };
  const openFile = async (file: File, password?: string) => {
    setOpening(true);
    let result = await readFile({ ...ctx, accountId }, file, password);
    // El estado de una tarjeta va a su cuenta: con una sola, se lee ya como suya.
    let into = accountId;
    if (result.ok && result.source.kind === 'table' && result.source.paper?.card === true && !isCard(into)) {
      const [only, ...more] = accounts.filter((a) => a.type === 'card' && a.archivedAt === null);
      if (only !== undefined && more.length === 0) {
        const again = await reread({ ...ctx, accountId: only.id }, result.source);
        if (again.ok) [result, into] = [again, only.id];
      }
    }
    if (gone.current) return;
    const reason = 'reason' in result ? result.reason : null;
    const why = isDomainError(reason) ? reason.details?.['reason'] : reason;
    const asks = why === 'password' || why === 'wrong_password';
    // Una factura se anota, no se trae: sin nada más a medias, se va derecho a Nuevo con ella.
    if (why === 'invoice' && !wanted && open === null && text.trim() === '') {
      leaveFile(file);
      sheet.setDirty(false);
      go(`/e/${ws}/nuevo`, { replace: true });
      return;
    }
    setLocked(asks && isDomainError(reason) ? { file, wrong: why === 'wrong_password' } : null);
    const paperless = why === 'image' || why === 'fakePdf' || why === 'scanned' || why === 'invoice' || (why === 'no_lines' && /pdf$/i.test(file.type || file.name));
    setPapers(paperless ? (('photo' in result ? result.photo : undefined) ?? file) : null);
    take(result, into);
    if (asks && isDomainError(reason)) setFailure(null);
    setOpening(false);
  };

  // Un estado de cuenta en PDF se trae más de una vez al mes, y no siempre hay conexión.
  useEffect(keepPdfReader, []);

  // Lo que se compartió con Cuadra espera aquí desde antes de abrir esta pantalla.
  useEffect(() => {
    if (received.current) return;
    received.current = true;
    const file = takeFile();
    const shared = peekSharedText();
    if (file !== null) void openFile(file);
    else if (shared !== null) {
      // Se olvida al traerlo o al salir, no antes: una recarga no lo pierde.
      taken.current = shared;
      setText(shared);
      take(readText(ctx, shared, t('import.text.name')));
    }
  }, []);
  // Salir de Traer es descartar. Si lo que llega es otra cosa compartida, la dirección aún es de Traer o ya de /compartir.
  useEffect(
    () => () => {
      if (!/\/(importar|compartir)/.test(window.location.hash)) forgetShared();
    },
    [],
  );

  /** Vuelve a leer lo abierto para esa cuenta. Cancelar o fallar deja todo como estaba. */
  const readFor = async (was: Reading, mapping: ColumnMapping | null, id: Id): Promise<boolean> => {
    const turn = ++latest.current;
    const again = await reread({ ...ctx, accountId: id, accountMap: mapping?.accountMap }, was.source);
    if (turn !== latest.current) return false;
    if (!again.ok) {
      if ('reason' in again) warn(typeof again.reason === 'string' ? new Error(t(`import.file.${again.reason}`)) : again.reason);
      return false;
    }
    if ((await review.read(again.source, mapping, id)) !== 'done' || turn !== latest.current) return false;
    setOpen((now) => now && { ...now, source: again.source });
    return true;
  };
  const chooseAccount = async (id: Id) => {
    // La que se enseña es la de las filas que se ven.
    if (reading !== null && !(await readFor(reading, reading.mapping, id))) return;
    setAccountId(id);
  };
  const nameAccount = (name: string, id: Id) => {
    if (reading?.mapping == null) return;
    edited.current = true;
    void readFor(reading, { ...reading.mapping, accountMap: { ...reading.mapping.accountMap, [name]: id } }, account);
  };
  const setColumns = (targets: Target[], options: MapOptions) => setOpen((was) => was && { ...was, targets, options });
  const readColumns = () => {
    setColumnsOpen(false);
    if (source === null || !mapped.ok) return;
    const names = reading?.mapping?.accountMap;
    const mapping = names === undefined ? mapped.mapping : { ...mapped.mapping, accountMap: names };
    // Solo mirar las columnas no relee nada.
    if (JSON.stringify(mapping) === JSON.stringify(reading?.mapping)) return;
    edited.current = true;
    setShowing('all');
    void review.read(source, mapping, account);
  };

  const decide = (...ds: Decision[]) => {
    review.decide(...ds);
    const n = ds.reduce((most, d) => Math.max(most, d.rows.length), 0);
    if (n > 1) pushToast({ message: 'import.decided', params: { n }, undo: () => review.undo(ds) });
  };

  const commit = async () => {
    if (reading === null) return;
    // Lo que se estuviera releyendo para otra cuenta ya no cuenta: cortaría lo que se está guardando.
    latest.current += 1;
    const { review: { rows, include } } = reading;
    const out = await review.run('save', (pace) => bring(cuadra, ws, reading, { taxes: withTaxes && taxes, ...pace }));
    if (out === null) return;
    forgetShared();
    const totals = rowTotals(rows, (r) => include.has(r.index));
    const matches = new Map(rows.flatMap((r) => (r.match == null ? [] : [[r.index, r.match] as const])));
    setBrought({
      result: out.value,
      inMinor: totals.inMinor,
      outMinor: totals.outMinor,
      leftOut: rows.filter((r) => r.status !== 'empty' && !include.has(r.index)).length + (source?.kind === 'table' ? source.unlisted : 0),
      expected: out.value.rows.flatMap(({ index, transactionId }) => {
        const match = matches.get(index);
        return match === undefined ? [] : [{ transactionId, match }];
      }),
    });
    playMoment(importDone(out.value));
  };


  const rows = useMemo(() => {
    if (reading === null) return [];
    const { review: now } = reading;
    if (showing === 'out') return outOf(now);
    // Lo de otra moneda se leyó bien: va en su línea de «Por revisar», no delante de lo que entra.
    if (showing === 'all') return now.rows.filter((r) => now.include.has(r.index) || (r.status === 'error' && !r.issues.includes('foreign_currency')));
    const which = new Set(typeof showing === 'object' ? showing.rows : doubtsOf(now).find((d) => d.doubt === showing)?.rows);
    return now.rows.filter((r) => which.has(r.index));
  }, [reading, showing]);

  // ── Conciliar en vez de repetir ──
  // Desde «Conciliar» vale cualquier lista; desde Traer, solo un estado de cuenta. Un archivo del banco con varias cuentas
  // se queda como está.
  const reconcilable =
    source !== null &&
    (source.kind === 'text' ? wanted : source.statement ? wanted || source.file !== null : wanted && source.reconciled === null);
  const inputOf = async (from: Source): Promise<StatementInput> => {
    const head = { accountId: account, fileName: from.name };
    if (from.kind === 'text') return { ...head, source: { kind: 'text', text: from.text } };
    const picked = from.sheets.find((s) => s.sheet === from.sheet);
    if (picked !== undefined) return { ...head, source: { kind: 'rows', rows: picked.data } };
    if (from.file !== null) return { ...head, source: { kind: 'bytes', bytes: new Uint8Array(await from.file.arrayBuffer()) } };
    // Pegada: no hay archivo, van sus filas, con la cabecera si la traía.
    return { ...head, source: { kind: 'rows', rows: from.raw.headerRowIndex === null ? from.raw.rows : [from.raw.headers, ...from.raw.rows] } };
  };
  const card = accounts.find((a) => a.id === account)?.type === 'card';
  const failedToRead = (error: unknown) => warn(isDomainError(error) ? error : new Error(t('import.file.failed')));
  const begin = async (input: StatementInput) => {
    const { value } = await cuadra.reconciliation.start(input);
    sheet.setDirty(false);
    const path = entityPath(ws, 'reconciliation', value.statement.id);
    if (path !== null) sheet.leaveTo(path);
  };
  const reconcile = async () => {
    if (source === null) return;
    setStarting(true);
    try {
      // Las columnas corregidas aquí valen también allí: lo que se revisó es lo que se concilia.
      const layout = edited.current && reading?.mapping != null ? { layout: reviewedLayout(reading.mapping, reading.base, currency) } : {};
      const input = { ...(await inputOf(source)), ...layout };
      const read = await cuadra.reconciliation.preview(input);
      // Lo escrito al empezar solo vale para esa cuenta y donde el archivo calla.
      const own = params.get('cuenta') === account;
      const said = saidFor(read, own ? { saldo: params.get('saldo'), fecha: params.get('fecha') } : null);
      const dated: StatementInput = said.throughDate === null ? input : { ...input, throughDate: said.throughDate };
      // Sin saldo en el archivo no se da por bueno el que saldría de sumar: se pregunta el que dice el banco.
      if (read.accounts[read.index]?.closingMinor != null) await begin(dated);
      else if (said.closingMinor !== null) await begin({ ...dated, closingMinor: said.closingMinor });
      else setAsking({ input, date: said.throughDate ?? read.throughDate ?? today });
    } catch (error) {
      failedToRead(error);
    } finally {
      setStarting(false);
    }
  };

  if (brought !== null) return <Outcome brought={brought} onAgain={reset} />;

  const labels = { archivo: t('import.step.file'), revisar: t('import.step.review') };
  // En cualquier paso: con una lectura a medias no se empieza otra.
  if (busy !== null)
    return (
      <TaskFrame task={task} labels={labels} secondary={<Button size="lg" onClick={review.cancel}>{t('import.cancel')}</Button>}>
        <Busy busy={busy} />
      </TaskFrame>
    );
  if (task.step === 'archivo') {
    const readIt = () => take(readText(ctx, text, t('import.text.name')));
    // La lista que ya está abierta no se vuelve a leer: se sigue donde se estaba.
    const fresh = text.trim() !== '' && !(source?.kind === 'text' && source.text === text);
    // Mientras se abre un archivo no se sigue ni se lee otra cosa: lo que llegue lo sustituiría.
    const foot = opening
      ? {}
      : open !== null
        ? { primary: { label: t('import.resume'), onSelect: () => task.go('revisar') }, ...(fresh ? { secondary: <Button size="lg" onClick={readIt}>{t('import.text.read')}</Button> } : {}) }
        : fresh
          ? { primary: { label: t('import.text.read'), onSelect: readIt } }
          : {};
    return (
      <TaskFrame task={task} labels={labels} {...foot}>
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
        <FileStep
          workspaceId={ws}
          text={text}
          onText={setText}
          onFile={(f) => void openFile(f)}
          reading={opening}
          failure={failure}
          locked={locked}
          onUnlock={(password) => locked !== null && void openFile(locked.file, password)}
          onNote={papers === null ? null : () => { leaveFile(papers); sheet.setDirty(false); go(`/e/${ws}/nuevo`, { replace: true }); }}
        />
      </TaskFrame>
    );
  }

  const paper = source?.kind === 'table' ? source.paper : null;
  const checks = paper?.checks ?? [];
  // Traído a otra cuenta, las compras entrarían como ingresos: se pide la de la tarjeta antes de nada.
  const cardElsewhere = paper?.card === true && !isCard(account);
  const wrong = cardElsewhere ? undefined : checks.find((c) => c.check.broken > 0);
  const squares = !cardElsewhere && checks.length > 0 && checks.every((c) => c.check.broken === 0 && c.check.unchecked === 0);
  const showPage = (page: number) => setShowing({ rows: paper!.pages.flatMap((p, i) => (p === page ? [i] : [])), label: t('import.showing.page', { page }) });
  // Quien vino a conciliar concilia; traer los movimientos queda al lado.
  const first = wanted && reconcilable && halfDone === null;
  // Dentro del aviso del papel, mientras no sea ya la acción principal.
  const conciliar =
    !reconcilable || halfDone === undefined || first || reading?.base.earlier !== null ? null : halfDone !== null ? (
      <Button size="sm" onClick={() => resume(halfDone.statement.id)}>{t('accounts.action.resume')}</Button>
    ) : (
      <Button size="sm" loading={starting} onClick={() => void reconcile()}>{t('import.statement.go')}</Button>
    );
  const newCard = () => {
    if (source?.kind === 'table' && source.file !== null) leaveFile(source.file);
    sheet.setDirty(false);
    go(`/e/${ws}/cuentas/nueva`);
  };
  // Un aviso por pantalla: el de la tarjeta, o dónde no cuadra el papel.
  const alarm = cardElsewhere ? (
    accounts.some((a) => a.type === 'card' && a.archivedAt === null) ? (
      <Banner tone="warn" title={t('import.card')} />
    ) : (
      <Banner tone="warn" title={t('import.card.none')} action={<Button size="sm" onClick={newCard}>{t('import.newAccount')}</Button>} />
    )
  ) : wrong === undefined ? null : (
    <Banner
      tone="warn"
      title={
        wrong.check.differenceMinor === 0
          ? t(wrong.account === null ? 'import.unbalanced.steps' : 'import.unbalanced.steps.of', { n: wrong.check.broken, account: wrong.account ?? '' })
          : t(wrong.account === null ? 'import.unbalanced' : 'import.unbalanced.of', { amount: money(Math.abs(wrong.check.differenceMinor)), account: wrong.account ?? '' })
      }
      action={
        wrong.check.page === null && conciliar === null ? undefined : (
          <span className="imp-actions">
            {wrong.check.page === null ? null : <Button size="sm" onClick={() => showPage(wrong.check.page!)}>{t('import.showing.see', { page: wrong.check.page })}</Button>}
            {conciliar}
          </span>
        )
      }
    >
      {wrong.check.page === null ? t('import.unbalanced.somewhere') : t('import.unbalanced.page', { page: wrong.check.page })}
    </Banner>
  );
  // Un libro con varias hojas: cuál se lee.
  const sheets = source?.kind === 'table' && source.sheets.length > 1 ? source : null;
  const aside = (
    <div className="imp-aside">
      {alarm}
      {reading === null ? null : <Totals reading={reading} currency={currency} />}
      {!squares ? null : (
        <p className="imp-squares">
          <Stamp size="2.75rem" />
          <strong className="t-title">{t('import.squares')}</strong>
        </p>
      )}
      <div className="imp-aside__set">
        <FieldGroup>
          <Field label={t('import.account')} half={sheets !== null}>
            <AccountPicker accounts={accounts} value={account} onChange={(id) => void chooseAccount(id)} />
          </Field>
          {sheets === null ? null : (
            <Field label={t('import.sheet')} half>
              <Select options={sheets.sheets.map((s) => ({ value: s.sheet, label: s.sheet }))} value={sheets.sheet ?? ''} onChange={(v) => take(pickSheet(ctx, sheets.sheets, sheets.file, sheets.name, v))} />
            </Field>
          )}
        </FieldGroup>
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
  const columns = open?.source.kind === 'table' ? <Columns raw={open.source.raw} fields={fields} targets={open.targets} options={open.options} missing={mapped.ok ? [] : mapped.missing} onChange={setColumns} /> : null;

  // No se entendió qué es cada columna: se pregunta aquí mismo.
  if (reading === null)
    return (
      <TaskFrame task={task} labels={labels} aside={aside} primary={{ label: t('import.columns.read'), onSelect: readColumns }}>
        {open === null ? <Skeleton rows={6} /> : columns}
      </TaskFrame>
    );

  const { base, review: now } = reading;
  const count = now.include.size;
  const broken = new Set(checks.flatMap((c) => (c.check.at === null ? [] : [c.check.at])));
  const earlier = base.earlier;
  const selected = openRow === null ? null : (now.rows.find((r) => r.index === openRow) ?? null);
  const bringAll = { label: t('import.bring', { n: count }), onSelect: () => void commit() };
  return (
    <TaskFrame
      task={task}
      labels={labels}
      aside={aside}
      // Una tarjeta puesta en otra cuenta no se trae ni se concilia: primero se elige la suya.
      {...(cardElsewhere
        ? {}
        : first
          ? { primary: { label: t('import.statement.go'), onSelect: () => void reconcile(), loading: starting }, ...(count === 0 ? {} : { secondary: <Button size="lg" onClick={bringAll.onSelect}>{bringAll.label}</Button> }) }
          : count === 0
            ? {}
            : { primary: bringAll })}
    >
      {alarm !== null || earlier === null ? null : (
        <Banner action={<Button onClick={() => { sheet.setDirty(false); go(entityPath(ws, 'batch', earlier.batchId) ?? `/e/${ws}/movimientos`); }}>{t('import.earlier.open')}</Button>}>
          {t(count === 0 ? 'import.earlier.all' : 'import.earlier.some', { date: formatShortDate(toIsoDate(new Date(earlier.at)), today), n: count })}
        </Banner>
      )}
      {alarm !== null || !reconcilable || halfDone === undefined ? null : halfDone !== null ? (
        <Banner action={<Button onClick={() => resume(halfDone.statement.id)}>{t('accounts.action.resume')}</Button>}>{t('errors.statement_open')}</Banner>
      ) : wanted || earlier !== null ? null : (
        <Banner action={<Button loading={starting} onClick={() => void reconcile()}>{t('import.statement.go')}</Button>}>{t('import.statement')}</Banner>
      )}
      <Doubts preview={base} review={now} paper={paper} shown={wrong} unlisted={source?.kind === 'table' ? source.unlisted : 0} taxes={withTaxes ? taxes : null} onTaxes={setTaxes} onShow={setShowing} onDecide={decide} onAccount={nameAccount} />
      {showing === 'all' ? null : (
        <div>
          <Chip variant="filter" onRemove={() => setShowing('all')}>
            {typeof showing === 'object' ? showing.label : t(showing === 'out' ? 'import.showing.out' : `import.showing.${showing}`)}
          </Chip>
        </div>
      )}
      {rows.length === 0 ? (
        showing === 'all' ? <EmptyState message={t(earlier === null ? 'import.nothing' : 'import.nothing.known')} /> : <EmptyState message={t('import.showing.none')} action={<Button onClick={() => setShowing('all')}>{t('import.showing.all')}</Button>} />
      ) : (
        <Rows key={JSON.stringify(showing).slice(0, 80)} rows={rows} broken={broken} include={now.include} fields={fields} accounts={accounts} currency={currency} accountId={account} onOpen={(r) => setOpenRow(r.index)} onInclude={(r, on) => review.decide({ do: 'include', rows: [r.index], on })} />
      )}
      <RowSheet row={selected} review={now} fields={fields} headers={source?.kind === 'table' ? source.raw.headers : []} onDecide={decide} onClose={() => setOpenRow(null)} />
      <Sheet open={columnsOpen} onClose={() => setColumnsOpen(false)} title={t('import.columns')} footer={<Button variant="primary" size="lg" fullWidth onClick={readColumns}>{t('import.columns.read')}</Button>}>
        {columns}
      </Sheet>
      {asking === null ? null : (
        <AskBalance card={card} date={asking.date} today={today} onClose={() => setAsking(null)} onSay={(closingMinor, throughDate) => begin({ ...asking.input, closingMinor, throughDate }).catch(failedToRead)} />
      )}
    </TaskFrame>
  );
}

function AskBalance({ card, date, today, onClose, onSay }: { card: boolean; date: IsoDate; today: IsoDate; onClose: () => void; onSay: (closingMinor: number, throughDate: IsoDate) => Promise<unknown> }) {
  const t = useT();
  const [says, setSays] = useState<Says>({ closing: null, date });
  const [asked, setAsked] = useState(false);
  const [saving, setSaving] = useState(false);
  const save = (form: HTMLFormElement) => {
    setAsked(true);
    if (says.closing === null) return focusBalance(form);
    if (says.date === '') return;
    setSaving(true);
    void onSay(typedBalance(says.closing, card), says.date).finally(() => setSaving(false));
  };
  return (
    <Sheet open onClose={onClose} title={t('reconciliation.start.title')} height="auto">
      <form
        className="bank-says-form"
        onSubmit={(e) => {
          e.preventDefault();
          save(e.currentTarget);
        }}
      >
        <BankSays card={card} says={says} onChange={setSays} today={today} asked={asked} />
        <SheetSave>
          <Button type="submit" variant="primary" size="lg" fullWidth loading={saving}>
            {t('reconciliation.start.go')}
          </Button>
        </SheetSave>
      </form>
    </Sheet>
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
