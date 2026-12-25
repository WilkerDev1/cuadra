// «Anotar varios»: la hoja. Se escribe, se pega o se fotografía en el mismo sitio donde se revisa y se guarda. Arriba lo
// que vale para todas y cuánto falta para el papel; el papel, si lo hay, se mira al lado y se esconde con el mismo botón.
import { Camera, ClipboardPaste, Columns3, Copy, EllipsisVertical, FileSpreadsheet, FileUp, Layers, ListChecks, Pencil, PieChart, Receipt, RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { usePushToast, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { readPdf } from '../../../app/data/pdf';
import { usePhotoUrl, useWindowFiles } from '../../../app/record/Receipts';
import type { Proposed } from '../../../app/proposals/useProposed';
import { useSheet } from '../../../app/registry/sheet';
import { SheetBar } from '../../../app/registry/SheetBar';
import { useSpaceSetting } from '../../../app/settings';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { isPhoto } from '../../../app/state/sharedText';
import { useSelection } from '../../../app/state/useSelection';
import { isDomainError, type CaptureDrafts, type CaptureSheetDraft, type Id, type Minor, type QuickKind } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { Button, FIELD_TYPE_ICON, Input, Menu, SelectionBar, Sheet, Switch, cx, haptic, type MenuItem } from '../../../ui';
import { captureDefs } from '../data';
import { useQuickReader, useWhenReady } from '../hooks';
import { changeOf, lineOf } from '../logic/count';
import { isoToDmy } from '../logic/dates';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION } from '../logic/grid';
import type { Reading } from '../logic/quick';
import { pdfLines } from '../logic/receipt';
import { repeatName, repeatedRows } from '../logic/repeat';
import { proposedRows } from '../logic/proposed';
import { COL_ACCOUNT, COL_KIND, isBlank, readLine, readRow, routeText, usualFor, type SheetRow } from '../logic/sheet';
import { isTable, pasteTable } from '../logic/table';
import { DropZones } from './DropZones';
import { GapCard } from './GapCard';
import { Ledger } from './Ledger';
import { LineEditor } from './LineEditor';
import { LockedPaper, type Locked } from './LockedPaper';
import { Lines, useRowNote } from './Lines';
import { PaperPane } from './PaperPane';
import { Parts } from './Parts';
import { PickSheet, type PickWhat } from './PickSheet';
import { SaveButton, useSaveAction } from './SaveButton';
import { Saved } from './Saved';
import { SharedSlots } from './Shared';
import { useManySheet } from './useManySheet';
import { usePapers } from './usePapers';
import { useReceipts } from './useReceipts';
import { useRepeated } from './useRepeated';
import { useSaveSheet } from './useSaveSheet';
import { useSmallRoom } from './useSmallRoom';
import { useToastAbove } from './useToastAbove';
import { PasteSheet, Ways } from './Ways';
import { WriteBar } from './WriteBar';
import './many.css';

const SIDE = 'cuadra.papel.ancho';
const savedSide = (): number => {
  try {
    return Number(localStorage.getItem(SIDE)) || 23;
  } catch {
    return 23;
  }
};
const MAX_SIDE = 60;
/** Lo que cabe de un papel de texto en el borrador. */
const MAX_TEXT = 20_000;

export interface ManyProps {
  drafts: CaptureDrafts;
  accountId: Id;
  kind: QuickKind;
  incoming: Reading | null;
  onRead: (r: Reading) => void;
  /** Lo que propone una IA, para cambiarlo antes de anotarlo. */
  asked?: Pick<Proposed, 'proposal' | 'things'> | null;
  onDraft: (d: CaptureSheetDraft | undefined) => void;
  /** Escribe ya el borrador. */
  flush: () => Promise<void>;
}

export function Many({ drafts, accountId, kind, incoming, onRead, asked = null, onDraft, flush }: ManyProps) {
  const t = useT('capture');
  const frame = useSheet();
  const width = useBreakpoint();
  const wide = width === 'expanded' || width === 'wide';
  const sheet = useManySheet({ drafts, accountId, kind, onDraft });
  const papers = usePapers(sheet);
  const receipts = useReceipts(sheet, papers);
  const save = useSaveSheet(sheet, papers, receipts, flush);
  const cuadra = useCuadra();
  const repeats = useCuadraQuery(captureDefs.batchRecurring(sheet.ws)).data?.slice(0, 2) ?? [];
  const pushToast = usePushToast();
  const { data, results, accounts } = sheet;
  const root = useRef<HTMLDivElement>(null);
  const paperTotal = useRef<HTMLInputElement>(null);
  const writeRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [said, setSaid] = useState(false);
  const [keys, setKeys] = useState(false);
  const [expression, setExpression] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [pick, setPick] = useState<{ ids: readonly string[]; what: PickWhat; many: boolean } | null>(null);
  const [sheetOpen, setSheetOpen] = useState<null | 'parts' | 'paste' | 'paper' | 'name' | 'columns'>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [side, setSide] = useState(savedSide);
  const [columns, setColumns] = useSpaceSetting(useWorkspaceId(), 'capture.columns');
  const chosen = useMemo(() => new Set(columns), [columns]);
  useSmallRoom(root);
  useToastAbove(root, wide ? '.bt-side > .bt-save' : '.bt-dock');

  const written = useMemo(() => data.rows.filter((r) => !isBlank(r)), [data.rows]);
  const selection = useSelection(useMemo(() => written.map((r) => r.id), [written]));
  const alike = useRepeated(sheet);
  const repeated = useMemo(() => new Map([...alike, ...receipts.known]), [alike, receipts.known]);
  const noteOf = useRowNote(sheet, repeated);
  const read = useQuickReader();

  // ── Lo que llega: un texto leído en «Anotar» ──
  const took = useRef<Reading | null>(null);
  const takeText = useCallback(
    (reading: Reading) => {
      const id = crypto.randomUUID();
      const added = sheet.readText(reading, id);
      if (added.length > 0) papers.put([{ id, name: t('many.paper.text'), text: reading.result.text }]);
      setFresh(new Set(added.map((r) => r.id)));
      const declined = reading.result.ignored.filter((i) => i.reason === 'declined').length;
      if (reading.result.truncated) pushToast({ message: 'capture.many.text.truncated', tone: 'warn' });
      if (declined > 0) pushToast({ message: 'capture.many.text.declined', params: { n: declined } });
    },
    [sheet.readText, papers.put, pushToast, t],
  );
  useEffect(() => {
    if (incoming === null || took.current === incoming || !sheet.ready) return;
    took.current = incoming;
    takeText(incoming);
    onRead(incoming);
  }, [incoming, sheet.ready, takeText, onRead]);
  // Volver a abrir la misma no la repite: sus filas ya están.
  useEffect(() => {
    if (asked === null || !sheet.ready) return;
    if (sheet.now().rows.some((r) => r.proposal === asked.proposal.id)) return;
    const rows = proposedRows(asked, sheet.line, sheet.makeId);
    sheet.add(rows);
    setFresh(new Set(rows.map((r) => r.id)));
  }, [asked, sheet.ready]);
  /** Una tabla entra en sus columnas; lo demás se lee renglón a renglón. `at`: la celda donde se pega. */
  const readPasted = (pasted: string, at: { row: string; columns: string[] } | null = null) => {
    const before = new Set(data.rows.map((r) => r.id));
    const table = at === null && !isTable(pasted) ? null : pasteTable(data.rows, pasted, at, { fields: sheet.fields, locale: sheet.locale, minorDigits: sheet.currency.minorDigits, kind: data.kind, money: sheet.money, makeId: sheet.makeId });
    if (table === null) return void read(pasted).then(takeText);
    // A lo que trae la tabla, lo habitual en lo que no dice, como al traer el archivo.
    const filled = table.map((r) => (data.rows.includes(r) ? r : usualFor(r, sheet.line)));
    sheet.change((d) => ({ ...d, rows: filled }));
    setFresh(new Set(filled.filter((r) => !before.has(r.id)).map((r) => r.id)));
  };
  const putPaper = (words: string, name: string) => papers.put([{ id: crypto.randomUUID(), name, text: words.slice(0, MAX_TEXT) }]);
  /** Un papel de texto. Con la hoja vacía salen de él las filas; si ya las hay, es solo para mirar. */
  const putText = (words: string, name: string) => {
    if (written.length === 0) readPasted(words);
    else putPaper(words, name);
  };

  // ── Escribir abajo (teléfono y tableta) ──
  const line = sheet.line;
  const writing = useMemo<SheetRow[]>(() => {
    if (wide || text.trim() === '') return [];
    return readLine(text, { ...line, kind: data.kind, kindSaid: said }).map((c, i) => ({ id: `w${i}`, ...c }));
  }, [wide, text, line, data.kind, said]);
  const added = (rows: readonly SheetRow[]) => {
    if (rows.length === 0) return;
    setText('');
    setExpression('');
    setSaid(false);
    setFresh(new Set(rows.map((r) => r.id)));
    haptic('key');
    // Una transferencia sin destino: es lo único que falta por preguntar.
    const lost = rows.find((r) => readRow(r, sheet.ctx).issues.some((i) => i.issue === 'to'));
    if (lost !== undefined) setPick({ ids: [lost.id], what: { on: 'account', to: true }, many: false });
  };
  const addAmount = (minor: Minor) => {
    const [cells] = text.trim() === '' ? [{ cells: { [COL_KIND]: data.kind } }] : readLine(text, { ...line, kind: data.kind, kindSaid: said });
    const row: SheetRow = { id: sheet.makeId(), ...cells, cells: { [COL_KIND]: data.kind, ...cells?.cells, [COL_AMOUNT]: sheet.money(minor) } };
    sheet.add([row]);
    added([row]);
    writeRef.current?.focus();
  };

  /** Las filas de la otra vez, con sus montos por confirmar. Empieza una hoja nueva: el total de entonces no vale. */
  const repeat = (batchId: Id) =>
    void cuadra.batches.repeat(batchId, { date: data.date }).then(
      (again) => {
        const accountId = again.accountId ?? data.accountId;
        const rows = repeatedRows(again.rows, { accounts, fields: sheet.fields, accountId, money: sheet.money, yes: tGlobal('ui.yes'), no: tGlobal('ui.no'), makeId: sheet.makeId });
        sheet.change(({ batchId: _, ...d }) => ({ ...d, accountId, label: repeatName(again.label), mode: again.mode, paper: '', rows: [...d.rows.filter((r) => !isBlank(r)), ...rows] }));
        setFresh(new Set(rows.map((r) => r.id)));
        const lost = [...again.issues, ...again.rows.flatMap((r) => r.issues)].some((i) => i.what !== 'value' || i.reason !== 'merged');
        if (lost) pushToast({ message: 'capture.many.repeat.dropped', tone: 'warn' });
      },
      (e: unknown) => pushToast({ message: 'common.error.toast', params: { message: errorMessage(e, tGlobal) }, tone: 'warn' }),
    );
  const ways = { onPaste: () => setSheetOpen('paste'), onPhotos: () => rowsInput.current?.click(), onFile: () => toImport(), repeats, today: sheet.today, onRepeat: repeat };

  // ── Archivos ──
  const photoInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const rowsInput = useRef<HTMLInputElement>(null);
  const instead = useRef<string | undefined>(undefined);
  const camera = () => {
    instead.current = undefined;
    photoInput.current?.click();
  };
  const choose = (id?: string) => {
    instead.current = id;
    fileInput.current?.click();
  };
  /** Los PDF que piden contraseña, en el orden en que llegaron. Se pregunta por uno cada vez. */
  const [locked, setLocked] = useState<readonly Locked[]>([]);
  const unlock = (file: File) => setLocked((all) => all.filter((l) => l.file !== file));
  const unread = (e: unknown) => pushToast({ message: 'common.error.toast', params: { message: errorMessage(e, tGlobal) }, tone: 'warn' });
  /** De un PDF no salen filas: un extracto del banco se trae con «Archivo», que sabe leer sus columnas. */
  const openPdf = (file: File, password?: string) =>
    void file
      .arrayBuffer()
      .then((bytes) => readPdf(new Uint8Array(bytes), password))
      .then((pages) => {
        unlock(file);
        putPaper(pdfLines(pages), file.name);
      })
      .catch((e: unknown) => {
        const reason = isDomainError(e) ? e.details?.['reason'] : undefined;
        if (reason !== 'password' && reason !== 'wrong_password') {
          unlock(file);
          unread(e);
          return;
        }
        const ask: Locked = { file, wrong: reason === 'wrong_password', busy: false };
        setLocked((all) => (all.some((l) => l.file === file) ? all.map((l) => (l.file === file ? ask : l)) : [...all, ask]));
      });
  /** El papel: una foto se mira; un PDF o un texto se lee. */
  const onPaper = (files: readonly File[], replaced?: string) => {
    const photos = files.filter(isPhoto);
    if (photos.length > 0) papers.addPhotos(photos, replaced);
    for (const file of files.filter((f) => !isPhoto(f))) {
      const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      if (!pdf && file.type !== 'text/plain') pushToast({ message: 'capture.many.paper.unknown', tone: 'warn' });
      else if (pdf) openPdf(file);
      else void file.text().then((words) => putText(words, file.name)).catch(unread);
    }
  };
  const onPhotos = (files: readonly File[]) => {
    const rows = files.map((file): SheetRow => ({ id: sheet.makeId(), cells: { [COL_KIND]: data.kind }, photo: papers.keep(file) }));
    if (rows.length === 0) return;
    sheet.add(rows);
    papers.look();
    if (wide) setActive(rows[0]!.id);
    setFresh(new Set(rows.map((r) => r.id)));
    if (!wide && rows[0] !== undefined) setEditing(rows[0].id);
  };
  const dragging = useWindowFiles(onPaper);
  const toImport = () => frame.leaveTo(`/e/${sheet.ws}/importar`);

  // ── Guardar ──
  const fix = () => {
    const first = results.find((r) => r.state === 'lacks' || r.state === 'bad');
    if (first === undefined) return;
    if (wide) root.current?.querySelector<HTMLElement>(`tr[data-row="${first.id}"] [aria-invalid="true"], tr[data-row="${first.id}"] textarea`)?.focus();
    else setEditing(first.id);
  };
  const doSave = useWhenReady(sheet.ready, () => {
    setEditing(null);
    setLocked([]);
    // Las fotos de esta hoja se quedan: «Deshacer» las devuelve. Se sueltan al guardar la siguiente.
    void save.save().then((done) => done && papers.prune([...data.rows.flatMap((r) => (r.photo === undefined ? [] : [r.photo])), ...data.papers.flatMap((p) => (p.text === undefined ? [p.id] : []))]));
  });
  const confirmAll = () => sheet.confirm(data.rows.map((r) => r.id));
  const toPaper = () => paperTotal.current?.focus();
  const addLine = () => {
    added(sheet.writeLine(text, data.kind, said));
    writeRef.current?.focus();
  };
  const buttons = { onAdd: writing.length > 0 && !keys ? addLine : undefined, sheet, onSave: doSave.ask, onConfirm: confirmAll, onFix: fix, onPaper: toPaper };
  const action = useSaveAction(buttons);

  // ── Elegir un dato ──
  const picked = pick === null ? undefined : results.find((r) => r.id === pick.ids[0]);
  const pickedRow = pick === null ? undefined : data.rows.find((r) => r.id === pick.ids[0]);
  const what = pick?.what ?? null;
  const pickValue = what === null || picked === undefined || pickedRow === undefined ? '' : what.on === 'field' ? (pickedRow.cells[what.field.id] ?? '') : what.on === 'date' ? isoToDmy(picked.date) : (accounts.find((a) => a.id === (what.to === true ? picked.toId : picked.accountId))?.name ?? '');
  const onPicked = (value: string) => {
    if (pick === null || what === null) return;
    const { ids } = pick;
    if (what.on === 'field') sheet.writeMany(ids, what.field.id, value);
    else if (what.on === 'date') sheet.writeMany(ids, COL_DATE, value === isoToDmy(data.date) ? '' : value);
    else if (what.to === true) {
      const from = picked === undefined || picked.accountId === data.accountId ? '' : (accounts.find((a) => a.id === picked.accountId)?.name ?? '');
      sheet.writeMany(ids, COL_ACCOUNT, routeText(from, value));
    } else sheet.writeMany(ids, COL_ACCOUNT, accounts.find((a) => a.name === value)?.id === data.accountId ? '' : value);
    if (pick.many) selection.clear();
  };
  const pickTitle = what === null ? '' : what.on === 'field' ? what.field.label : what.on === 'date' ? t('date.label') : t(what.to === true ? 'many.pick.to' : 'account.label');

  // ── El papel ──
  const activeRow = data.rows.find((r) => r.id === (editing ?? active));
  const face = papers.current;
  const usedLines = useMemo(() => new Set(data.rows.flatMap((r) => (r.line === undefined || r.paper !== face?.id ? [] : [r.line]))), [data.rows, face?.id]);
  // Al ir a una fila que salió de otra hoja, se enseña esa hoja.
  const from = papers.papers.findIndex((p) => p.id === activeRow?.paper);
  useEffect(() => {
    if (from >= 0) papers.go(from);
  }, [activeRow?.id]);
  const receipt = activeRow?.photo === undefined ? undefined : { id: activeRow.photo, label: t('many.receipt.of', { n: data.rows.indexOf(activeRow) + 1 }), onRemove: () => sheet.edit(activeRow.id, ({ photo: _, ...r }) => r) };
  const hasPaper = face !== undefined || receipt !== undefined;
  const toLine = (n: number) => {
    const row = data.rows.find((r) => r.line === n && r.paper === face?.id);
    if (row === undefined) return;
    if (wide) root.current?.querySelector<HTMLElement>(`tr[data-row="${row.id}"] textarea`)?.focus();
    else setEditing(row.id);
  };
  const faceUrl = usePhotoUrl(papers.files.get(receipt?.id ?? face?.id ?? '') ?? null);
  const paperItems: MenuItem[] = [
    { id: 'camera', label: t('many.paper.camera'), icon: Camera, onSelect: camera },
    { id: 'file', label: t('many.paper.file'), icon: FileUp, onSelect: () => choose() },
    { id: 'paste', label: t('many.paper.paste'), icon: ClipboardPaste, onSelect: () => setSheetOpen('paper') },
  ];
  // El mismo botón y en el mismo sitio: sin papel lo ofrece, con él lo enseña y lo esconde.
  const paperButton =
    !hasPaper ? (
      <Menu label={t('many.paper.put')} items={paperItems} trigger={(props) => <button type="button" className="bt-paperbtn ui-state" {...props}><Receipt aria-hidden="true" /><span>{t('many.paper.short')}</span></button>} />
    ) : (
      <button type="button" className="bt-paperbtn has-paper ui-state" aria-pressed={papers.wanted} aria-controls="bt-papel" aria-label={t(papers.wanted ? 'many.paper.hide' : 'many.paper.show')} onPointerDown={(e) => e.preventDefault()} onClick={() => papers.show(!papers.wanted)}>
        {faceUrl === null ? <Receipt aria-hidden="true" /> : <img src={faceUrl} alt="" />}
        <span>{t('many.paper.short')}</span>
      </button>
    );

  const marked = selection.ids;
  const rowMenu = (id: string): MenuItem[] => [
    // Un renglón con varios montos: cuál es lo dice la persona.
    ...((data.rows.find((r) => r.id === id && (r.cells[COL_AMOUNT] ?? '') === '')?.amounts ?? []).map((m) => ({ id: `use${m}`, label: t('review.pickAmount', { amount: sheet.money(m) }), onSelect: () => sheet.writeCell(id, COL_AMOUNT, sheet.money(m)) }))),
    { id: 'dup', label: t('many.duplicateRow'), icon: Copy, onSelect: () => sheet.duplicate([id]) },
    { id: 'up', label: t('many.up'), onSelect: () => sheet.move(id, -1) },
    { id: 'down', label: t('many.down'), onSelect: () => sheet.move(id, 1) },
    { id: 'remove', label: t('many.removeRow'), icon: Trash2, tone: 'danger', onSelect: () => sheet.remove([id]) },
  ];
  const more: MenuItem[] = [
    ...(written.length > 0 && !wide ? [{ id: 'parts', label: t('many.parts'), icon: PieChart, onSelect: () => setSheetOpen('parts') }] : []),
    ...(written.length > 0 ? [{ id: 'mark', label: t('many.markMany'), icon: ListChecks, onSelect: selection.start }] : []),
    ...(wide ? [{ id: 'columns', label: t('many.columns'), icon: Columns3, onSelect: () => setSheetOpen('columns') }] : []),
    { id: 'name', label: t(data.label === '' ? 'many.name' : 'many.rename'), icon: Pencil, onSelect: () => setSheetOpen('name') },
    ...(wide || written.length === 0
      ? []
      : [
          { id: 'paste', label: t('many.way.paste'), icon: ClipboardPaste, onSelect: () => setSheetOpen('paste') },
          { id: 'photos', label: t('many.way.photos'), icon: Camera, onSelect: () => rowsInput.current?.click() },
        ]),
    { id: 'batches', label: t('batches.open'), icon: Layers, onSelect: () => frame.leaveTo(`/e/${sheet.ws}/lotes`) },
    ...(written.length > 0 || papers.papers.length > 0 ? [{ id: 'clear', label: t('many.clear'), icon: RotateCcw, tone: 'danger' as const, onSelect: () => { selection.clear(); setEditing(null); setLocked([]); sheet.clear(); } }] : []),
  ];

  const markRows = (ids: readonly string[]) => {
    setSheetOpen(null);
    selection.clear();
    for (const id of ids) selection.toggle(id);
  };
  const asking = locked[0];
  // Mientras se pide la contraseña, ese sitio es suyo.
  const showPaper = asking === undefined && papers.wanted && hasPaper;
  const phoneEmpty = written.length === 0 && writing.length === 0 && editing === null;
  const pane = asking !== undefined ? (
    <LockedPaper
      key={asking.file.name}
      locked={asking}
      onOpen={(password) => {
        setLocked((all) => all.map((l) => (l.file === asking.file ? { ...l, busy: true } : l)));
        openPdf(asking.file, password);
      }}
      onRemove={() => unlock(asking.file)}
    />
  ) : showPaper ? <PaperPane papers={papers} receipt={receipt} line={activeRow?.paper === face?.id ? activeRow?.line : undefined} used={usedLines} onLine={toLine} onCamera={camera} onFile={choose} /> : null;
  const bar = selection.active ? (
    <SelectionBar
      count={selection.count}
      netMinor={changeOf(results.filter((r) => selection.has(r.id)), sheet.accountId, lineOf)}
      currency={sheet.currency}
      onClose={selection.clear}
      actions={[
        ...(sheet.category === undefined ? [] : [{ id: 'category', label: sheet.category.label, icon: FIELD_TYPE_ICON.list, onSelect: () => setPick({ ids: marked, what: { on: 'field', field: sheet.category! }, many: true }) }]),
        { id: 'date', label: t('date.label'), icon: FIELD_TYPE_ICON.date, onSelect: () => setPick({ ids: marked, what: { on: 'date' }, many: true }) },
      ]}
      more={[
        { id: 'account', label: t('account.label'), onSelect: () => setPick({ ids: marked, what: { on: 'account' }, many: true }) },
        ...sheet.fields.filter((f) => f !== sheet.category).map((f) => ({ id: f.id, label: f.label, icon: FIELD_TYPE_ICON[f.type], onSelect: () => setPick({ ids: marked, what: { on: 'field', field: f }, many: true }) })),
        { id: 'dup', label: t('many.duplicateRow'), icon: Copy, onSelect: () => { sheet.duplicate(marked); selection.clear(); } },
        { id: 'remove', label: t('many.removeRow'), icon: Trash2, tone: 'danger', onSelect: () => { sheet.remove(marked); selection.clear(); } },
      ]}
    />
  ) : null;

  const title = save.saved?.label ?? (data.label.trim() === '' ? t('many.title') : data.label);
  const head = (
    <SheetBar>
      <div className="bt-bar">
        <span className="bt-bar__title" aria-hidden="true">{title}</span>
        {save.saved !== null ? null : (
          <>
            {wide ? <SharedSlots sheet={sheet} onMark={markRows} /> : null}
            <span className="bt-bar__end">
              {wide ? (
                <>
                  <Button variant="ghost" size="sm" icon={ClipboardPaste} onClick={() => setSheetOpen('paste')}>{t('many.short.paste')}</Button>
                  <Button variant="ghost" size="sm" icon={Camera} onClick={() => rowsInput.current?.click()}>{t('many.short.photos')}</Button>
                  <Button variant="ghost" size="sm" icon={FileSpreadsheet} onClick={toImport}>{t('many.short.file')}</Button>
                </>
              ) : null}
              {paperButton}
              <Menu label={t('many.more')} icon={EllipsisVertical} items={more} />
            </span>
          </>
        )}
      </div>
    </SheetBar>
  );

  if (save.saved !== null)
    return (
      <div ref={root} className={cx('bt', wide ? 'bt--wide' : 'bt--slim', 'is-saved')}>
        {head}
        <Saved photos={papers.files} sheet={sheet} saved={save.saved} onUndo={save.undo} undoing={save.undoing} onSee={() => frame.leaveTo(`/e/${sheet.ws}/lotes/${save.saved!.batchId}`)} onMore={() => { save.again(); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[data-write]')?.focus()); }} />
      </div>
    );

  return (
    <div
      ref={root}
      className={cx('bt', wide ? 'bt--wide' : 'bt--slim')}
      data-paper={showPaper || undefined}
      data-keys={(keys && !wide) || undefined}
      data-editing={editing !== null || undefined}
      style={{ '--side': `${showPaper ? side : 23}rem` } as CSSProperties}
      onKeyDown={(e) => {
        if (!(e.ctrlKey || e.metaKey) || e.defaultPrevented) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          action?.run();
        } else if (e.key.toLowerCase() === 'z' && !e.shiftKey && !(e.target instanceof HTMLInputElement)) {
          e.preventDefault();
          sheet.undo();
        }
      }}
    >
      {head}
      <input ref={photoInput} type="file" accept="image/*" capture="environment" hidden tabIndex={-1} aria-hidden="true" data-paper="camera" onChange={(e) => { onPaper([...(e.currentTarget.files ?? [])], instead.current); e.currentTarget.value = ''; }} />
      <input ref={fileInput} type="file" accept="image/*,application/pdf,text/plain" multiple hidden tabIndex={-1} aria-hidden="true" data-paper="file" onChange={(e) => { onPaper([...(e.currentTarget.files ?? [])], instead.current); e.currentTarget.value = ''; }} />
      <input ref={rowsInput} type="file" accept="image/*" multiple hidden tabIndex={-1} aria-hidden="true" data-paper="rows" onChange={(e) => { onPhotos([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ''; }} />

      {wide ? (
        <>
          <Ledger
            sheet={sheet}
            selection={selection}
            repeated={repeated}
            chosen={chosen}
            fresh={fresh}
            foot={bar}
            photos={papers.files}
            rowMenu={rowMenu}
            onActive={setActive}
            onSave={() => action?.run()}
            onPick={(id, w) => setPick({ ids: [id], what: w, many: false })}
            onPaste={(pasted, at) => {
              const list = pasted.trim().includes('\n');
              if (!list && !isTable(pasted)) return false;
              // Una lista en «Concepto» se lee; en otra columna, cada renglón es el valor de una fila.
              readPasted(pasted, isTable(pasted) || at.columns[0] !== COL_DESCRIPTION ? at : null);
              return true;
            }}
          />
          <aside className="bt-side">
            {showPaper ? <Splitter side={side} onSide={setSide} /> : null}
            <GapCard sheet={sheet} paperRef={paperTotal} slim={showPaper} {...(showPaper ? { onParts: () => setSheetOpen('parts') } : {})} />
            <div className="bt-side__mid">
              {pane ?? (written.length === 0 ? <Ways title={false} {...ways} /> : <Parts sheet={sheet} onMark={markRows} summed={false} />)}
            </div>
            {written.length === 0 && !showPaper ? <Shortcuts /> : null}
            <SaveButton {...buttons} busy={save.busy || doSave.waiting} error={save.error} />
          </aside>
        </>
      ) : (
        <>
          {pane}
          <GapCard sheet={sheet} paperRef={paperTotal} slim={showPaper} {...(written.length > 0 ? { onParts: () => setSheetOpen('parts') } : {})} />
          <div className="bt-list">
            <SharedSlots sheet={sheet} />
            {phoneEmpty ? (
              <Ways title {...ways} />
            ) : (
              <Lines
                sheet={sheet}
                selection={selection}
                repeated={repeated}
                photos={papers.files}
                editing={editing}
                writing={writing}
                room={keys}
                fresh={fresh}
                onOpen={setEditing}
                onMark={markRows}
                editor={(row, result, n) => (
                  <LineEditor
                    key={row.id}
                    sheet={sheet}
                    row={row}
                    result={result}
                    n={n}
                    note={noteOf(row, result)}
                    onPick={(w) => setPick({ ids: [row.id], what: w, many: false })}
                    onDone={() => setEditing(null)}
                    onNext={() => {
                      const next = results.slice(results.indexOf(result) + 1).find((r) => r.state === 'lacks' || r.state === 'bad');
                      setEditing(next?.id ?? null);
                    }}
                  />
                )}
              />
            )}
          </div>
          {editing !== null ? null : (
            <div className="bt-dock">
              {bar ?? (
                <WriteBar
                  sheet={sheet}
                  text={text}
                  onText={setText}
                  onAdd={addLine}
                  onAddAmount={addAmount}
                  onKind={(k) => {
                    sheet.set('kind', k, { quiet: true });
                    setSaid(true);
                  }}
                  keys={keys}
                  onKeys={setKeys}
                  expression={expression}
                  onExpression={setExpression}
                  onPaste={readPasted}
                  inputRef={writeRef}
                />
              )}
              <SaveButton {...buttons} busy={save.busy || doSave.waiting} error={save.error} />
            </div>
          )}
        </>
      )}

      <PickSheet
        sheet={sheet}
        what={what}
        title={pickTitle}
        value={pickValue}
        kind={pick?.many === true ? undefined : picked?.kind}
        onPick={onPicked}
        onClear={what?.on === 'field' && pickValue !== '' ? () => onPicked('') : undefined}
        onClose={() => setPick(null)}
      />
      <Sheet open={sheetOpen === 'parts'} onClose={() => setSheetOpen(null)} title={t('many.parts')} height="tall">
        <Parts sheet={sheet} onMark={markRows} />
      </Sheet>
      <PasteSheet open={sheetOpen === 'paper'} title={t('many.paper.paste')} onClose={() => setSheetOpen(null)} onRead={(pasted) => { setSheetOpen(null); putText(pasted, t('many.paper.text')); }} />
      <PasteSheet open={sheetOpen === 'paste'} title={t('many.way.paste')} onClose={() => setSheetOpen(null)} onRead={(pasted) => { setSheetOpen(null); readPasted(pasted); }} />
      <Sheet open={sheetOpen === 'columns'} onClose={() => setSheetOpen(null)} title={t('many.columns')} height="auto">
        <div className="bt-plain">
          {[
            { id: COL_DATE, label: t('grid.date') },
            { id: COL_ACCOUNT, label: t('account.label') },
            ...sheet.fields.filter((f) => f.role !== 'category' && f.role !== 'contact'),
          ].map((c) => (
            <Switch key={c.id} label={c.label} checked={chosen.has(c.id)} onChange={(on) => void setColumns(on ? [...chosen, c.id] : [...chosen].filter((id) => id !== c.id))} />
          ))}
        </div>
      </Sheet>
      {dragging && sheetOpen === null ? <DropZones onPaper={onPaper} onRows={(files) => { onPhotos(files.filter(isPhoto)); onPaper(files.filter((f) => !isPhoto(f))); }} /> : null}
      <Sheet open={sheetOpen === 'name'} onClose={() => setSheetOpen(null)} title={t('many.name')} height="auto">
        <form className="bt-plain" onSubmit={(e) => { e.preventDefault(); setSheetOpen(null); }}>
          <Input aria-label={t('many.name')} placeholder={t('many.namePlace')} value={data.label} maxLength={80} onChange={(e) => sheet.set('label', e.currentTarget.value, { quiet: true })} />
          <Button type="submit" variant="filled" size="lg" fullWidth>{t('done')}</Button>
        </form>
      </Sheet>
      <p className="visually-hidden" role="status">{sheet.resumed && written.length > 0 ? t('draft.resumed', { n: written.length }) : ''}</p>
    </div>
  );
}

/** Ensancha el papel en escritorio: arrastrando o con las flechas. Recuerda el ancho. */
function Splitter({ side, onSide }: { side: number; onSide: (rem: number) => void }) {
  const t = useT('capture');
  const put = (rem: number) => {
    const next = Math.min(MAX_SIDE, Math.max(20, Math.round(rem * 2) / 2));
    onSide(next);
    try {
      localStorage.setItem(SIDE, String(next));
    } catch {
      // Sin almacén, el ancho dura lo que la pantalla.
    }
  };
  return (
    <div
      className="bt-split"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t('many.paper.width')}
      aria-valuenow={side}
      aria-valuemin={20}
      aria-valuemax={MAX_SIDE}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        const { right } = e.currentTarget.parentElement!.getBoundingClientRect();
        put((right - e.clientX) / rem);
      }}
      onDoubleClick={() => put(23)}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowLeft' ? 2 : e.key === 'ArrowRight' ? -2 : 0;
        if (by === 0) return;
        e.preventDefault();
        put(side + by);
      }}
    />
  );
}

const KEYS: ReadonlyArray<readonly [readonly string[], string]> = [
  [['Enter'], 'next'],
  [['Alt', '↓'], 'same'],
  [['Ctrl', 'D'], 'row'],
  [['Ctrl', 'Z'], 'undo'],
  [['Ctrl', 'Enter'], 'save'],
];
function Shortcuts() {
  const t = useT('capture');
  return (
    <dl className="bt-shortcuts" aria-label={t('many.shortcuts')}>
      {KEYS.map(([combo, id]) => (
        <div key={id}>
          <dt>{combo.map((k) => <kbd key={k}>{k}</kbd>)}</dt>
          <dd>{t(`many.key.${id}`)}</dd>
        </div>
      ))}
    </dl>
  );
}
