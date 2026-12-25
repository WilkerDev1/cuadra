// Nuevo movimiento y editar (RECORRIDOS R1 y R5). Basta el monto: lo demás es opcional y lo habitual se rellena solo, a la
// vista y con cómo quitarlo (`logic/propose`). Móvil: monto, papel, estante y teclas, siempre en el mismo sitio; tocar la
// cuenta o la fecha cambia lo que ofrece el estante, y solo las listas largas ocupan el de las teclas. Escritorio: una columna
// de campos, con Ctrl+Enter / Ctrl+Mayús+Enter. Con la foto o el PDF de una factura, lo que trae su QR (y lo que el PDF dice
// sin duda) entra solo y lo que no, se dice.
import { Camera, CalendarDays, CircleDashed, ClipboardPaste, FileText, Keyboard, QrCode, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { AccountPicker, OptionPicker, useCreateOption } from '../../../app/data/pickers';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useAuth, useFormSchema, useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { recordSaved } from '../../../app/moments';
import { AddReceipt, PendingReceipts, TakePhoto, useWindowFiles } from '../../../app/record/Receipts';
import { atOnce, BadPaper, readyPaper, readyPapers } from '../../../app/record/withPaper';
import { problemOf, restOf, toParts, type PartLine } from '../../../app/record/split';
import { SplitParts } from '../../../app/record/SplitParts';
import { TaxChips } from '../../../app/record/TaxChips';
import { useModule } from '../../../app/registry/hooks';
import { useSheet } from '../../../app/registry/sheet';
import { SheetBar } from '../../../app/registry/SheetBar';
import { useGo } from '../../../app/registry/navigation';
import { isPhoto } from '../../../app/state/sharedText';
import { backWithEcf, knownPath } from '../../../app/record/ecfPhoto';
import { useBackMovement } from '../../../app/record/useBackMovement';
import { isPdf } from '../../../app/record/pdfPaper';
import { computeTaxes, formatTaxId, isDomainError, isOpenAccount, paperFits, type Cuadra, type NewAttachment, type PaperReading, type FieldValue, type Id, type Minor, type SplitDraft, type Transaction, type TxDraft, type TxPatch } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { ACCOUNT_ICON, Button, ButtonGroup, DayShelf, Field, FieldAction, FieldGroup, Input, Textarea, evaluateExpression, type GroupOption } from '../../../ui';
import { haptic } from '../../../ui/haptics';
import { useCurrency, useFillContext, useClearToasts, useKeypadMode, useRequiredFields, useSaidConcept, useSignedAmount, useSoftWarnings, useSuggestions, useToday, useWhenReady } from '../hooks';
import {
  buildPatch,
  buildTxDraft,
  categoryField,
  frequent,
  isDirty,
  lentFields,
  isEmptyPatch,
  nextEntry,
  staleValues,
  stateFromTransaction,
  validateEntry,
  visibleSuggestions,
  type EntryError,
  type EntryState,
} from '../logic/entry';
import { exprFromMinor } from '../logic/amount';
import { fillInvoice, invoiceDateField, invoiceMarks, NO_MARKS, newContactName, paperApplies, paperClosed, paperTaxes, withPaperTaxes, type PaperPart } from '../logic/invoice';
import { movesUnseen, propose, type ProposedPart } from '../logic/propose';
import { fillEntry, unfill, type QuickPart, type Reading } from '../logic/quick';
import { AmountEntry } from './AmountEntry';
import { DateGroup } from './DateGroup';
import { DescriptionInput } from './DescriptionInput';
import { FieldsPanel } from './FieldsPanel';
import { focusPart } from './focusPart';
import { formatSlotDay, PanelIn, Slot, Slots } from './Paper';
import { PaperMark, PhotoBeside } from './PhotoBeside';
import { QuickText } from './QuickText';
import { Divided, AccountShelf, Beside, CategoryShelf, ConceptShelf, StartShelf } from './Shelves';
import { MiniTape, type TapeLine } from './Tape';
import { SoftWarnings } from './SoftWarnings';
import { usePhotoInvoice } from './usePhotoInvoice';
import { useTransferTax } from './useTransferTax';

/** Lo que ofrece el estante: sin pedir nada, las categorías. */
type ShelfOf = 'category' | 'account' | 'date' | 'concept';
/** Lo que no cabe en él y ocupa también el sitio de las teclas. */
type Panel = 'account' | 'category' | 'fields' | 'split' | null;
type SegValue = 'income' | 'expense' | 'transfer';

const NOTHING: ReadonlySet<ProposedPart> = new Set();

export interface EntryFormProps {
  initial: EntryState;
  /** La cuenta la pidió la persona o el enlace, y no es solo la de siempre. */
  accountSaid?: boolean;
  /** El tipo lo pidió el enlace, y no es solo el que más se usa. */
  kindSaid?: boolean;
  /** Las partes de la compra dividida que se duplica. */
  parts?: readonly PartLine[];
  /** Editar: el movimiento tal como está guardado. */
  original?: Transaction;
  /** Solo al crear desde cero: la entrada de texto y lo que ya traiga puesto. Es también cuando se rellena lo habitual. */
  quick?: EntryQuick;
  /** Ya quedó guardado, antes de cerrar. */
  onSaved?: () => void;
}

export interface EntryQuick {
  /** Texto compartido desde otra app, sin leer todavía. */
  incoming: string | null;
  onIncomingRead: () => void;
  /** Leído en otra pantalla (una salida pegada en Transferencia). */
  reading: Reading | null;
  /** Un archivo que llegó de fuera: la foto de una factura, casi siempre. */
  file: File | null;
  /** Abrir con el campo de texto enfocado. */
  open: boolean;
}

export function EntryForm({ initial, accountSaid: asked = false, kindSaid: askedKind = false, parts, original, quick, onSaved }: EntryFormProps) {
  const t = useT('capture');
  const ws = useWorkspaceId();
  const go = useGo();
  const sheet = useSheet();
  const keypad = useKeypadMode();
  const today = useToday();
  const currency = useCurrency();
  const money = useSignedAmount();
  const editing = original !== undefined;
  const lent = useAuth().lent !== null;
  // Varias filas o una transferencia van a pantallas que prestado no existen, y lo nuevo no es cosa de quien lo tiene.
  const takesText = !editing && !lent;

  const all = useAccounts({ includeArchived: editing }).data;
  const accounts = useMemo(() => (all ?? []).filter((a) => isOpenAccount(a) || a.id === original?.accountId), [all, original]);
  const [reading, setReading] = useState<Reading | null>(quick?.reading ?? null);
  /** Lo que dijo la persona. Lo que se ve y se guarda es `state`, con lo habitual encima. */
  const [said, setSaid] = useState<EntryState>(() => {
    const draft = quick?.reading?.result.drafts[0];
    return draft === undefined ? initial : fillEntry(initial, draft, quick!.reading!.fields, currency.minorDigits);
  });
  const [accountSaid, setAccountSaid] = useState(asked || said.accountId !== initial.accountId);
  const [kindSaid, setKindSaid] = useState(askedKind);
  /** La persona tocó el tipo en esta hoja: la factura que llegue no lo devuelve. */
  const kindTouched = useRef(false);
  const [declined, setDeclined] = useState<ReadonlySet<ProposedPart>>(NOTHING);
  const [lines, setLines] = useState<readonly PartLine[] | null>(parts ?? null);
  const [files, setFiles] = useState<readonly File[]>(() => (quick?.file == null ? [] : [quick.file]));
  /** El formulario antes y después de la última lectura, para poder quitarla. */
  const filledBy = useRef(reading === null ? null : { before: initial, after: said });
  const [quickOpen, setQuickOpen] = useState(takesText && quick !== undefined && (quick.open || quick.incoming !== null));
  const [quickRev, setQuickRev] = useState(0);
  const phrase = useRef('');
  const root = useRef<HTMLDivElement>(null);
  const clearToasts = useClearToasts();
  const [baseline, setBaseline] = useState<EntryState>(initial);
  const minorOf = useCallback(
    (expr: string): Minor | null => {
      const r = evaluateExpression(expr, currency.minorDigits);
      return r.ok && r.minor > 0 ? r.minor : null;
    },
    [currency.minorDigits],
  );
  const [minor, setMinor] = useState<Minor | null>(() => minorOf(said.expr));
  const [panel, setPanel] = useState<Panel>(null);
  const [shelf, setShelf] = useState<ShelfOf>('category');
  /** Escritorio: buscar una categoría que no está entre las de siempre. */
  const [finding, setFinding] = useState(false);
  const [errors, setErrors] = useState<EntryError[]>([]);
  const [tried, setTried] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [tape, setTape] = useState<TapeLine[]>([]);
  const [focusSignal, setFocusSignal] = useState(0);
  // `busy` llega un render tarde: dos toques seguidos anotaban el movimiento dos veces.
  const saving = useRef(false);
  /** Cuántas veces se ha querido anotar una factura repetida: su pieza lo acusa. */
  const [nudge, setNudge] = useState(0);
  const [, saveLastAccount] = useWorkspaceSetting('capture.lastAccountId');
  // El papel se deja listo al ponerlo: guardar no espera a encoger la foto.
  useEffect(() => {
    for (const file of files) void readyPaper(file).catch(() => undefined);
  }, [files]);

  const schema = useFormSchema(said.kind);
  const fields = useMemo(() => (lent ? lentFields(schema.data?.fields ?? []) : (schema.data?.fields ?? [])), [schema.data, lent]);
  const category = categoryField(fields);
  const taxesOn = useModule('taxes');
  /** Sin la fecha del papel, lo que depende del día se calcula con hoy. No se guarda así: antes hay que ponerla. */
  const day = said.date === '' ? today : said.date;
  const fill = useFillContext(quick !== undefined);
  const ctx = fill.ctx;
  const referenceId = fields.find((f) => f.role === 'reference')?.id;
  const contactId = fields.find((f) => f.role === 'contact')?.id;
  const typed = referenceId === undefined ? undefined : said.values[referenceId];
  const voucher = typed?.type === 'text' ? typed.value : '';
  const allTaxes = useCuadraQuery({ ...queryDefs.allTaxes(ws), enabled: taxesOn }).data;
  const concept = useSaidConcept(said.description);
  const proposing = useMemo(
    () => ({ ctx: quick === undefined ? undefined : ctx, fields: lines === null ? fields : fields.filter((f) => f.id !== category?.id), accountSaid, declined, taxes: taxesOn }),
    [ctx, quick, fields, lines, category, accountSaid, declined, taxesOn],
  );
  const proposal = useMemo(() => propose({ ...said, date: day, description: concept.concept }, proposing), [said, day, concept.concept, proposing]);
  const state: EntryState = { ...proposal.state, date: said.date, description: said.description };
  const word = tGlobal(`ui.kind.${state.kind}`);

  // Editar y cambiar de tipo: el formulario del tipo original dice qué valores dejan de aplicar (se vacían al guardar).
  const originalKind = original?.kind === 'income' || original?.kind === 'expense' ? original.kind : initial.kind;
  const fromSchema = useFormSchema(originalKind);
  const fromFields = fromSchema.data?.fields;
  const stale = editing && state.kind !== originalKind && fromFields !== undefined && schema.data !== undefined ? staleValues(state.values, fromFields, fields) : [];
  const { required, pending: requiredPending } = useRequiredFields();
  const usual = useSuggestions('', state.kind);
  const similar = useSuggestions(state.description, state.kind);

  const draft = buildTxDraft(state, minor, fields, word);
  const warnings = useSoftWarnings(draft, original?.id);

  const { setDirty } = sheet;
  useEffect(() => setDirty(isDirty(baseline, said) || files.length > 0 || (lines !== null && parts === undefined)), [baseline, said, files, lines, parts, setDirty]);

  const accountName = (id: Id | null) => accounts.find((a) => a.id === id)?.name ?? '';
  const savedToast = (tx: { amountMinor: Minor; kind: 'income' | 'expense'; accountId: Id }) => ({ key: 'capture.toast.saved', params: { amount: money(tx.amountMinor, tx.kind), account: accountName(tx.accountId) } });
  const create = useCuadraMutation((c, d: TxDraft) => c.transactions.create(d), {
    successToast: (tx) => savedToast({ ...tx, kind: tx.kind === 'income' ? 'income' : 'expense' }),
    undo: (c, tx) => c.transactions.void(tx.id, tGlobal('capture.undoReason')),
    moment: (tx) => recordSaved(tx.id),
    errorToast: false,
  });
  const createSplit = useCuadraMutation((c, d: SplitDraft) => c.transactions.createSplit(d), {
    successToast: (r) => savedToast({ ...r, amountMinor: r.totalMinor }),
    // Anular una parte anula la compra entera.
    undo: (c, r) => c.transactions.void(r.parts[0]!.id, tGlobal('capture.undoReason')),
    moment: (r) => recordSaved(r.parts[0]!.id),
    errorToast: false,
  });
  /** El movimiento, como quede: entero, dividido o con su impuesto. */
  const write = async (c: Pick<Cuadra, 'transactions' | 'transferTax'>, d: TxDraft) => {
    if (lines !== null) {
      const r = await c.transactions.createSplit(splitDraft(d, lines, category?.id));
      return { saved: r.value.parts[0]!, totalMinor: r.value.totalMinor, facts: r.facts };
    }
    if (tax.on) {
      const r = await tax.write(c, d);
      return { saved: r.value.payment, totalMinor: r.value.payment.amountMinor + (r.value.tax?.amountMinor ?? 0), facts: r.facts };
    }
    const r = await c.transactions.create(d);
    return { saved: r.value, totalMinor: r.value.amountMinor, facts: r.facts };
  };
  /** Con foto o PDF, el movimiento, ellos y los datos de la factura entran de una vez y se deshacen juntos. */
  const createWithPaper = useCuadraMutation(
    async (c, x: { d: TxDraft; ready: NewAttachment[]; read: PaperReading | null }) => {
      const done = await atOnce(c, ws, async (inside) => {
        const made = await write(inside, x.d);
        await inside.attachments.add(made.saved.id, x.ready);
        if (x.read !== null) await backWithPaper(inside, made.saved.id, x.read);
        return made;
      });
      const { result, group } = done.value;
      return { ...done, ...(result.facts === undefined ? {} : { facts: result.facts }), value: { ...result, group } };
    },
    {
      successToast: (o) => savedToast({ amountMinor: o.totalMinor, kind: o.saved.kind === 'income' ? 'income' : 'expense', accountId: o.saved.accountId }),
      undo: (c, o) => c.undo.group(null, ws, o.group),
      moment: (o) => recordSaved(o.saved.id),
      errorToast: false,
    },
  );
  const update = useCuadraMutation(
    async (c, x: { tx: Transaction; patch: TxPatch; accountId: Id }) => {
      const changed = isEmptyPatch(x.patch) ? null : await c.transactions.update(x.tx.id, x.patch);
      return x.accountId === x.tx.accountId && changed !== null ? changed : c.transactions.moveToAccount(x.tx.id, x.accountId);
    },
    {
      successToast: 'capture.toast.updated',
      undo: async (c, now) => {
        if (original === undefined) return;
        const home = now.accountId === original.accountId ? now : (await c.transactions.moveToAccount(now.id, original.accountId)).value;
        const back = buildPatch(home, stateFromTransaction(original, ''), original.amountMinor, [...fields, ...(fromFields ?? [])]);
        if (!isEmptyPatch(back)) await c.transactions.update(home.id, { ...back, ...(back.taxes === undefined && back.amountMinor === undefined ? {} : { taxes: original.taxes }) });
      },
      errorToast: false,
    },
  );
  const tax = useTransferTax({ enabled: !editing && lines === null, state: { ...state, date: day }, minor, fields, account: accounts.find((a) => a.id === state.accountId) });
  // Cuentas, campos y costumbres llegan después que la pantalla: guardar antes de tenerlos dejaría el movimiento a medias.
  const waiting = all === undefined || schema.isPending || (editing && fromSchema.isPending) || requiredPending || fill.pending || tax.loading;

  const patch = (next: Partial<EntryState>) => {
    setSaid((s) => ({ ...s, ...next }));
    setSaveError(null);
  };
  const decline = (gone: readonly ProposedPart[]) => setDeclined((now) => new Set([...now, ...gone]));
  /** Vaciar un campo que se había rellenado solo es decir que no: no se vuelve a proponer. */
  const setValue = (fieldId: Id, value: FieldValue | undefined) => {
    if (value === undefined) decline([`field:${fieldId}`]);
    setSaid((s) => {
      const values = { ...s.values };
      if (value === undefined) delete values[fieldId];
      else values[fieldId] = value;
      return { ...s, values };
    });
  };
  const setAccount = (accountId: Id) => {
    setAccountSaid(true);
    patch({ accountId });
  };
  const setTaxes = (taxes: readonly Id[]) => patch({ taxes });
  /** A como se abrió: categorías en el estante, teclas debajo y el foco en el monto. */
  const back = () => {
    setPanel(null);
    setShelf('category');
    setFocusSignal((n) => n + 1);
  };

  const changeKind = (kind: SegValue) => {
    if (kind === 'transfer') {
      const q = new URLSearchParams();
      if (state.expr !== '') q.set('monto', state.expr);
      if (state.accountId !== null) q.set('cuenta', state.accountId);
      // Allí solo viajan el monto y la cuenta: soltar un papel adjunto o un reparto se pregunta, como al cerrar.
      if (files.length === 0 && lines === null) setDirty(false);
      go(`/e/${ws}/transferencia?${q.toString()}`, { replace: true });
      return;
    }
    if (kind === state.kind) return;
    setKindSaid(true);
    kindTouched.current = true;
    if (editing) patch({ kind });
    else turnKind(kind);
    setLines(null);
  };

  // ── Captura por texto ──
  const latest = useRef(said);
  latest.current = said;
  const onReading = useCallback(
    (r: Reading | null) => {
      const last = filledBy.current;
      const before = last === null ? latest.current : unfill(latest.current, last.before, last.after);
      const draft = r?.result.drafts[0];
      const after = r === null || draft === undefined ? before : fillEntry(before, draft, r.fields, currency.minorDigits);
      filledBy.current = r === null ? null : { before, after };
      setReading(r);
      concept.settle();
      if (after.accountId !== before.accountId) setAccountSaid(true);
      setSaid(after);
      setMinor(minorOf(after.expr));
      setErrors([]);
      setSaveError(null);
      setPanel(null);
      setShelf('category');
    },
    [currency.minorDigits, minorOf, concept.settle],
  );
  // ── Factura electrónica leída de su foto ──
  /** El formulario antes y después de leerla: al quitar la foto se va con ella lo que puso. */
  const paperBy = useRef<{ before: EntryState; after: EntryState } | null>(null);
  /** La ya anotada que se quiere anotar otra vez. */
  const [again, setAgain] = useState<PaperReading | null>(null);
  const closingQuery = useCuadraQuery(queryDefs.closing(ws));
  const closedThrough = closingQuery.data?.closing?.throughDate ?? null;
  /** Para poner el ITBIS que diga un PDF. */
  const taxRules = taxesOn ? allTaxes : undefined;
  const paperContext = { fields, currency, openedOn: baseline.date, closedThrough, taxRules };
  /** `anyway`: aunque ya esté anotada. */
  const putPaper = (read: PaperReading | null, { force = false, anyway = false } = {}) => {
    const last = paperBy.current;
    const before = last === null ? latest.current : unfill(latest.current, last.before, last.after);
    const after = read === null || (read.known !== null && !anyway) ? before : fillInvoice(before, read, { ...paperContext, force, again: read.known !== null, kindSaid, kindTouched: kindTouched.current });
    paperBy.current = after === before ? null : { before, after };
    setSaid(after);
    setMinor(minorOf(after.expr));
    setErrors([]);
    setSaveError(null);
  };
  // Con el cierre a la vista antes de leer: una fecha de entonces no llega a ponerse.
  const invoice = usePhotoInvoice({ files, ready: !editing && schema.data !== undefined && closingQuery.data !== undefined && (!taxesOn || allTaxes !== undefined), wanted: !editing && currency.code === 'DOP', onReading: putPaper });
  const repeated = invoice.reading !== null && invoice.reading.known !== null && again !== invoice.reading;
  const paper = repeated ? null : invoice.reading;
  const marks = paper === null ? NO_MARKS : invoiceMarks(state, paper, { ...paperContext, taxes: taxesOn, again: paper.known !== null });
  /**
   * Cambiar de tipo al crear: las categorías de uno no sirven para el otro y se vacían. Con una factura puesta, su número,
   * de quién es y su ITBIS solo valen en su sentido: al otro no van y, al volver, vuelven.
   */
  const turnKind = (kind: 'income' | 'expense') => {
    const turned: EntryState = { ...latest.current, kind, values: {} };
    const last = paperBy.current;
    if (paper !== null && last !== null && paperFits(paper, kind)) {
      const after = fillInvoice(turned, paper, { ...paperContext, again: paper.known !== null, kindSaid: true });
      paperBy.current = { before: { ...last.before, kind }, after };
      setSaid(after);
    } else {
      // Los impuestos que puso el papel se van con él; los que marcó la persona, no.
      if (last !== null && turned.taxes === last.after.taxes && last.after.taxes !== last.before.taxes) delete turned.taxes;
      setSaid(turned);
    }
    setSaveError(null);
  };
  const fromPdfFile = invoice.file !== null && isPdf(invoice.file);
  const mark = (part: PaperPart) => (marks.read.has(part) || marks.missing.includes(part) ? <PaperMark part={part} marks={marks} pdf={fromPdfFile} /> : undefined);
  /** El ITBIS con los montos del PDF, mientras el monto y los impuestos sigan siendo los suyos. */
  const paperTax = paper === null || minor === null || !paperFits(paper, state.kind) ? null : paperTaxes(paper, taxRules, state.kind, paper.draft.date ?? day);
  const paperLines = useMemo(() => {
    if (!paperApplies(paperTax, minor, state.taxes) || allTaxes === undefined) return undefined;
    return computeTaxes('total', minor!, paperTax.inputs, new Map(allTaxes.map((x) => [x.id, x]))).lines;
  }, [paperTax, minor, state.taxes, allTaxes]);

  /** El nombre y el valor de un campo, tal como se ve. */
  const valueText = (id: Id): { name: string; value: string } => {
    const field = fields.find((f) => f.id === id);
    const v = state.values[id];
    const value = v === undefined || v.type === 'bool' ? '' : v.type === 'list' ? (field?.options.find((o) => o.id === v.optionId)?.label ?? '') : String(v.value);
    return { name: field?.label ?? '', value };
  };
  const describePart = (part: QuickPart): { name: string; value: string } => {
    switch (part) {
      case 'amount':
        return { name: t('amount.label'), value: minor === null ? '' : money(minor) };
      case 'kind':
        return { name: t('kind.label'), value: word };
      case 'date':
        return { name: t('date.label'), value: state.date === '' ? '' : formatDate(state.date) };
      case 'account':
      case 'to_account':
        return { name: t('account.label'), value: accountName(state.accountId) };
      case 'description':
        return { name: t('description.label'), value: state.description };
      default:
        return valueText(part.slice('field:'.length));
    }
  };
  const goToPart = (part: QuickPart | 'taxes') => {
    if (part === 'amount') {
      back();
      return;
    }
    const own = part === `field:${category?.id}`;
    setShelf(part === 'account' || part === 'date' ? part : 'category');
    setPanel(keypad && (part === 'taxes' || part.startsWith('field:')) && !own ? 'fields' : null);
    requestAnimationFrame(() => focusPart(root.current, part));
  };
  // Con una foto o un PDF se copia de él: la entrada de texto se quita al ponerlo, y no al llegar lo leído, para que nada salte.
  const hasPhoto = files.some((f) => isPhoto(f) || isPdf(f));
  const quickView =
    quick === undefined || !takesText || (hasPhoto && reading === null && !quickOpen) || (invoice.reading !== null && reading === null) ? null : (
      <QuickText
        key={quickRev}
        form="entry"
        keypad={keypad}
        open={quickOpen}
        onOpenChange={(o) => {
          setQuickOpen(o);
          if (o) setPanel(null);
        }}
        pending={phrase}
        incoming={quickRev === 0 ? quick.incoming : null}
        onIncomingRead={quick.onIncomingRead}
        autoFocus={quick.open}
        reading={reading}
        onReading={onReading}
        describe={describePart}
        onPart={goToPart}
        seen={(part) => !part.startsWith('field:') || part === `field:${category?.id}`}
        amountMinor={minor}
        onAmount={(m) => {
          patch({ expr: exprFromMinor(m, currency.minorDigits) });
          setMinor(m);
          setFocusSignal((n) => n + 1);
        }}
      />
    );

  const backMovement = useBackMovement();
  const save = async (amount: Minor, another: boolean) => {
    if (saving.current) return;
    // La misma factura no entra dos veces sin decirlo. En el teléfono su pieza está a la vista y basta con que lo acuse.
    if (repeated) {
      setPanel(null);
      if (keypad) {
        haptic('warn');
        setNudge((n) => n + 1);
      } else setSaveError(t('invoice.known'));
      requestAnimationFrame(() => focusPart(root.current, 'repeated'));
      return;
    }
    // Lo ya anotado se corrige sin que falte de pronto un campo que entonces no se pedía. Dividido, la categoría va en cada parte.
    const divided = lines !== null && lines.every((l) => l.optionId !== null);
    const errs = validateEntry(state, amount, fields, editing ? [] : divided ? required.filter((id) => id !== category?.id) : required);
    setErrors(errs);
    if (errs.length > 0) {
      if (errs.includes('account')) {
        setPanel(null);
        setShelf('account');
        requestAnimationFrame(() => focusPart(root.current, 'account'));
      } else if (errs.includes('date')) goToPart('date');
      else if (missingOf(errs).size > 0) {
        const first = errs.find((e) => e.startsWith('field:')) as QuickPart;
        // La categoría ya está a la vista, en el estante; lo demás, en «Más datos».
        setShelf('category');
        if (keypad) setPanel(first === `field:${category?.id}` ? null : 'fields');
        requestAnimationFrame(() => focusPart(root.current, first));
      }
      return;
    }
    const problem = lines === null ? null : problemOf(amount, lines);
    if (problem !== null) {
      setTried(true);
      setPanel('split');
      setSaveError(tGlobal(`common.split.${problem}`, { amount: money(-restOf(amount, lines!)) }));
      // A la parte que falla; si ninguna está marcada (se pasa del total), a la primera.
      requestAnimationFrame(() => (root.current?.querySelector<HTMLElement>('.cap-split [aria-invalid="true"]') ?? root.current?.querySelector<HTMLElement>('.cap-split input'))?.focus());
      return;
    }
    setSaveError(null);
    saving.current = true;
    try {
      if (original !== undefined) {
        const p = buildPatch(original, state, amount, fields, fromFields, word);
        const accountId = state.accountId ?? original.accountId;
        if (!isEmptyPatch(p) || accountId !== original.accountId) await update.mutateAsync({ tx: original, patch: p, accountId });
        setDirty(false);
        onSaved?.();
        sheet.back();
        return;
      }
      const built = buildTxDraft(state, amount, fields, word);
      if (built === null) {
        saving.current = false;
        return;
      }
      const d = withPaperTaxes(built, paperTax);
      let saved: Transaction;
      let group: Id | undefined;
      if (files.length > 0) {
        const read = paper !== null && paper.known === null ? paper : null;
        ({ saved, group } = (await createWithPaper.mutateAsync({ d, ready: await readyPapers(files), read })).value);
      } else saved = lines !== null ? (await createSplit.mutateAsync(splitDraft(d, lines, category?.id))).value.parts[0]! : tax.on ? (await tax.pay(d)).value.payment : (await create.mutateAsync(d)).value;
      onSaved?.();
      if (accountSaid) void saveLastAccount(d.accountId).catch(() => undefined);
      // Anotado antes de que el QR se dejara leer: se le pone al acabar, como a cualquiera ya anotado.
      if (paper === null && invoice.searching) void backMovement(saved.id, files, group);
      if (another) {
        // Lo que puso una factura no sirve para la siguiente: su número, el que menos.
        const next = nextEntry(paperBy.current === null ? said : unfill(said, paperBy.current.before, paperBy.current.after));
        paperBy.current = null;
        kindTouched.current = false;
        setTape((list) => [...list, { id: saved.id, minor: amount, kind: saved.kind, description: d.description }]);
        setSaid(next);
        setBaseline(next);
        setDeclined(NOTHING);
        setLines(null);
        setFiles([]);
        setTried(false);
        setMinor(null);
        setErrors([]);
        setPanel(null);
        setShelf('category');
        setReading(null);
        phrase.current = '';
        filledBy.current = null;
        setQuickOpen(false);
        setQuickRev((n) => n + 1);
        setFocusSignal((n) => n + 1);
        saving.current = false;
      } else {
        setDirty(false);
        sheet.back();
      }
    } catch (e) {
      // Al cerrar la hoja sigue en true: un toque tardío no debe anotar otra vez.
      saving.current = false;
      // Un archivo que no sirve: no se anota nada a medias; se dice cuál, y quitándolo entra.
      setSaveError(e instanceof BadPaper ? tGlobal('common.receipt.failed', { name: e.file, message: errorMessage(e.cause, tGlobal) }) : errorMessage(e, tGlobal));
      if (isDomainError(e) && e.code === 'period_closed') goToPart('date');
    }
  };

  /** El número ya va en su campo; esto dice que salió del QR, la fecha del papel y de quién es. */
  const backWithPaper = async (c: Parameters<typeof backWithEcf>[0], id: Id, read: PaperReading) => {
    // El número de una compra no respalda una entrada, ni al revés.
    if (!paperFits(read, state.kind)) return;
    const written = referenceId === undefined ? undefined : state.values[referenceId];
    // Se corrigió a mano: manda lo escrito.
    if (written !== undefined && (written.type !== 'text' || written.value.trim().toUpperCase() !== read.draft.voucher)) return;
    const who = contactId === undefined ? undefined : state.values[contactId];
    await backWithEcf(c, id, read, { contactId: who?.type === 'list' ? who.optionId : null, vatIsGuess: proposal.parts.includes('taxes') && (state.taxes ?? []).length > 0 });
  };

  // Se guarda con el concepto ya dicho: lo que propone entra igual que si se hubiera esperado.
  const held = waiting || concept.typing;
  const later = useWhenReady(!held, (another: boolean) => {
    if (minor !== null) void save(minor, another);
  });
  const submit = (amount: Minor, another: boolean) => {
    if (concept.typing) {
      concept.settle();
      // Salvo que traiga otra cuenta o un impuesto: eso se enseña primero.
      if (movesUnseen(propose({ ...said, date: day }, proposing), proposal)) return;
    }
    if (held) later.ask(another);
    else void save(amount, another);
  };
  const busy = create.isPending || createSplit.isPending || createWithPaper.isPending || update.isPending || tax.busy || later.waiting;

  const kindOptions: GroupOption<SegValue>[] = [
    { value: 'income', label: tGlobal('ui.kind.income'), tone: 'var(--in)' },
    { value: 'expense', label: tGlobal('ui.kind.expense'), tone: 'var(--out)' },
    ...(editing || lent ? [] : [{ value: 'transfer' as const, label: tGlobal('ui.kind.transfer'), tone: 'var(--xfer)' }]),
  ];
  const lockedKind = original !== undefined && original.kind !== 'income' && original.kind !== 'expense';
  const segmented = lockedKind ? null : (
    <ButtonGroup<SegValue> label={t('kind.label')} options={kindOptions} value={state.kind} onChange={changeKind} fullWidth />
  );
  // Al crear, el tipo va en la barra, donde iría un título que no dice nada nuevo; al editar o duplicar, el título sí dice qué se hace.
  const kinds = segmented === null || quick === undefined ? segmented : <SheetBar>{segmented}</SheetBar>;

  const account = accounts.find((a) => a.id === state.accountId);
  const moves = original !== undefined && state.accountId !== original.accountId ? t('account.moves', { from: accountName(original.accountId), to: accountName(state.accountId) }) : null;

  const warningsView = (
    <>
      {tax.view}
      {stale.length === 0 ? null : (
        <p className="cap-meta" role="status">
          {t('kind.staleValues', {
            n: stale.length,
            list: stale.map((x) => (x.label === '' ? x.field.label : `${x.field.label} «${x.label}»`)).join(', '),
          })}
        </p>
      )}
      <SoftWarnings warnings={warnings} />
    </>
  );
  const missing = new Set(fields.filter((f) => missingOf(errors).has(f.id) && state.values[f.id] === undefined).map((f) => f.id));
  const submitLabel = editing ? t('saveChanges') : tGlobal(`ui.keypad.submit.${state.kind}`);
  const dateRequired = t(fromPdfFile && paper !== null ? 'date.requiredPdf' : 'date.required');

  const catValue = category === undefined ? undefined : state.values[category.id];
  const selectedCat = catValue?.type === 'list' ? catValue.optionId : null;

  // ── Dividir, impuestos y recibo: lo mismo en las dos formas ──
  const canSplit = !editing && category !== undefined && minor !== null;
  const startSplit = () => {
    setLines([
      { key: 'first', optionId: selectedCat, minor: null },
      { key: 'second', optionId: null, minor: null },
    ]);
    setPanel('split');
    // Con teclado físico, la acción desaparece: el foco pasa a la primera parte.
    if (!keypad) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.cap-split input')?.focus());
  };
  const join = () => {
    setLines(null);
    setTried(false);
    setSaveError(null);
    setPanel(null);
  };
  const joinButton = (
    <Button {...(keypad ? { variant: 'secondary' as const, size: 'sm' as const } : { variant: 'ghost' as const })} onClick={join}>
      {t('split.join')}
    </Button>
  );
  const splitView =
    lines === null || editing ? null : (
      <div className="cap-split">
        <SplitParts reveal totalMinor={minor ?? 0} lines={lines} category={category} kind={state.kind} tried={tried} onChange={(next) => { setLines(next); setSaveError(null); }} />
        {keypad ? null : joinButton}
      </div>
    );
  // Siempre en su sitio, aunque aún no haya monto: que salga al escribirlo movería las categorías.
  const divide =
    editing || category === undefined || lines !== null ? null : keypad ? (
      <Button variant="secondary" size="sm" aria-label={t('split.open')} disabled={!canSplit} onClick={startSplit}>
        {t('split.short')}
      </Button>
    ) : (
      <FieldAction aria-label={t('split.open')} disabled={!canSplit} onClick={startSplit}>
        {t('split.short')}
      </FieldAction>
    );
  const unchanged = original !== undefined && minor === original.amountMinor && (state.taxes ?? []).join() === original.taxes.map((x) => x.taxId).join();
  const taxesView = taxesOn ? (
    <div className="cap-part" data-part="taxes">
      <TaxChips
        reveal={!editing}
        kind={state.kind}
        date={day}
        amountMinor={minor}
        taxIds={state.taxes ?? []}
        onChange={setTaxes}
        voucher={voucher}
        aside={mark('taxes')}
        {...(unchanged ? { saved: original.taxes } : paperLines === undefined ? {} : { saved: paperLines })}
      />
    </div>
  ) : null;
  const addFiles = (more: readonly File[]) => setFiles((now) => [...now, ...more]);
  const over = useWindowFiles(addFiles, !editing);
  /** La foto o el PDF que se ve arriba. */
  const shown = invoice.file;
  const receiptView = editing ? null : (
    <div className="cap-receipt">
      {/* Lo que ya se ve arriba no se repite. */}
      <PendingReceipts files={files.filter((f) => f !== shown)} onChange={(rest) => setFiles(files.filter((f) => rest.includes(f) || f === shown))} />
      <AddReceipt onFiles={addFiles} over={over} more={files.length > 0} />
    </div>
  );
  // El RNC del papel se queda en la ficha que se elija, si no tiene otro.
  const paperTaxId = paper?.contact === null ? paper.draft.counterparty.taxId : null;
  const who = contactId === undefined ? undefined : state.values[contactId];
  const whoId = who?.type === 'list' ? who.optionId : null;
  const chosenContact = useCuadraQuery({ ...queryDefs.contact(ws, whoId ?? ''), enabled: paperTaxId !== null && whoId !== null }).data;
  const taxIdNote =
    paperTaxId === null || (whoId !== null && chosenContact === undefined)
      ? null
      : t(chosenContact !== undefined && whoId !== null && chosenContact.taxId !== null && chosenContact.taxId.value !== paperTaxId.value ? 'invoice.otherTaxId' : 'invoice.taxId', { id: formatTaxId(paperTaxId) });
  const nameOfPart = (part: PaperPart) => (part === 'taxes' ? t('invoice.vat') : describePart(part).name);
  const onPaper = (part: PaperPart) => {
    if (paper === null) return '';
    if (part === 'amount') return money(paper.amountMinor);
    if (part === 'date' || part === `field:${invoiceDateField(fields)?.id ?? ''}`) return formatDate(paper.draft.date ?? '');
    if (part === `field:${referenceId ?? ''}`) return paper.draft.voucher;
    if (part === 'taxes') return t('invoice.vatOf', { amount: money((paper.paper?.vat ?? []).reduce((n, x) => n + x.amountMinor, 0)) });
    return paper.contact?.name ?? paper.paper?.name ?? '';
  };
  // El nombre que trae el PDF y aún no tiene ficha: se crea de un toque, nunca sola.
  const createContact = useCreateOption(contactId ?? '');
  const toCreate = paper === null || lent || who !== undefined ? null : newContactName(paper, fields);
  const knownAt = repeated && !lent ? knownPath(ws, invoice.reading!.known!) : null;
  const photoView = (fieldsBelow: boolean) => editing ? null : (
    <PhotoBeside
      fieldsBelow={fieldsBelow}
      invoice={invoice}
      marks={marks}
      keypad={keypad}
      nudge={nudge}
      nameOf={nameOfPart}
      paper={marks.other.map(onPaper).join(' · ')}
      onUsePaper={() => putPaper(paper, { force: true, anyway: true })}
      onTurn={(kind) => {
        changeKind(kind);
        // El botón se va con el aviso: el foco vuelve al monto.
        setFocusSignal((n) => n + 1);
      }}
      onPart={goToPart}
      create={toCreate === null || contactId === undefined ? null : { name: toCreate, run: async () => setValue(contactId, { type: 'list', optionId: await createContact(toCreate) }) }}
      onReplace={(next) => setFiles(files.map((f) => (f === shown ? next : f)))}
      onRemove={() => {
        setFiles(files.filter((f) => f !== shown));
        // El botón se va con la foto: el foco vuelve al monto.
        setFocusSignal((n) => n + 1);
      }}
      repeated={
        repeated
          ? {
              onSee:
                knownAt === null
                  ? null
                  : () => {
                      // Con solo el papel de algo que ya está, salir a verlo no pierde nada.
                      if (files.length === 1 && lines === null && !isDirty(baseline, said)) setDirty(false);
                      go(knownAt);
                    },
              onAgain: () => {
                setAgain(invoice.reading);
                putPaper(invoice.reading, { anyway: true });
              },
            }
          : null
      }
      closed={
        paper !== null && paperClosed(paper, closedThrough)
          ? // Los cierres no tienen ficha cada uno: se ven en su lista.
            { date: paper.draft.date!, keptToday: state.date === today, onSee: lent ? null : () => go(`/e/${ws}/cierres`) }
          : null
      }
    />
  );
  const panelProps = { fields, values: state.values, onChange: setValue, today, kind: state.kind, missing };
  const pickCategory = (optionId: Id) => {
    if (category !== undefined) setValue(category.id, { type: 'list', optionId });
  };
  /** Escritorio: el buscador ocupa el sitio de las piezas, ya enfocado. */
  const find = (): HTMLInputElement | null => {
    flushSync(() => setFinding(true));
    const input = root.current?.querySelector<HTMLInputElement>(`[data-part="${CSS.escape(`field:${category?.id}`)}"] input`) ?? null;
    input?.focus();
    return input;
  };
  const categoryShelf =
    category === undefined ? null : (
      <CategoryShelf
        field={category}
        kind={state.kind}
        value={selectedCat}
        onChange={(id) => {
          pickCategory(id);
          if (keypad) setFocusSignal((n) => n + 1);
        }}
        onClear={() => setValue(category.id, undefined)}
        onMore={() => (keypad ? setPanel('category') : find()?.click())}
        error={keypad && missing.has(category.id) ? t('fields.missing') : undefined}
      />
    );
  const restView = (
    <FieldsPanel
      {...panelProps}
      exclude={category === undefined ? undefined : new Set([category.id])}
      notes={(id) => ({
        aside: mark(`field:${id}`),
        ...(id === contactId && taxIdNote !== null ? { help: taxIdNote } : {}),
      })}
    />
  );
  const notes = <NotesField value={state.notes} onChange={(text) => patch({ notes: text })} />;
  /** Escribiendo, se espera a que termine; elegido de la lista, ya está dicho. */
  const writeConcept = (text: string) => {
    concept.type();
    patch({ description: text });
  };
  const pickConcept = (text: string) => {
    concept.settle();
    patch({ description: text });
  };
  const list = proposal.parts.map((p) => (p === 'account' ? accountName(state.accountId) : p === 'taxes' ? tGlobal('common.tax.label') : valueText(p.slice('field:'.length)).value)).filter((x) => x !== '');
  const usualLine =
    list.length === 0 ? null : (
      <p className="cap-usual" role="status">
        <span>{t('fill.line', { list: list.join(', ') })}</span>
        <button type="button" onClick={() => decline(proposal.parts)}>
          {t('fill.remove')}
        </button>
      </p>
    );

  if (!keypad) {
    const wide = moves === null ? 'wide' : false;
    /** Escribir sobre las piezas ya es buscar: la letra cae en el buscador, que se abre en su sitio. */
    const typeToFind = (e: KeyboardEvent<HTMLElement>) => {
      if (finding || e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.metaKey || e.altKey) return;
      e.stopPropagation(); // aquí las letras buscan: no son atajos de la app
      find();
    };
    const doneFinding = () => {
      setFinding(false);
      requestAnimationFrame(() => focusPart(root.current, `field:${category?.id}`));
    };
    return (
      <div className="cap-entry cap-entry--form" ref={root}>
        {kinds}
        <div className="cap-cols" data-photo={(!editing && invoice.file !== null && invoice.locked === null && (invoice.picture !== null || invoice.searching)) || undefined}>
        {photoView(false)}
        <div className="cap-cols__form">
        {quickView}
        {tape.length === 0 ? null : <MiniTape lines={tape} />}
        <AmountEntry
          keypad={false}
          kind={state.kind}
          expr={state.expr}
          onExprChange={(expr, m) => {
            patch({ expr });
            setMinor(m);
          }}
          onSubmit={(m) => submit(m, false)}
          {...(editing ? {} : { onAnother: (m: Minor) => submit(m, true) })}
          submitLabel={submitLabel}
          busy={busy}
          error={saveError}
          autoFocus={!takesText || quick?.open !== true}
          focusSignal={focusSignal}
          beside={
            mark('amount') ??
            (quickView === null || reading !== null ? undefined : (
              <FieldAction aria-expanded={quickOpen} onClick={() => setQuickOpen((o) => !o)}>
                <ClipboardPaste aria-hidden="true" />
                {t('text.open')}
              </FieldAction>
            ))
          }
          fields={
            <>
              <DescriptionInput value={state.description} onChange={writeConcept} onPick={(picked) => pickConcept(picked.description)} kind={state.kind} aside={mark('description')} />
              {category === undefined || lines !== null ? null : (
                <Field
                  label={category.label}
                  part={`field:${category.id}`}
                  {...(divide === null ? {} : { aside: divide })}
                  {...(missing.has(category.id) ? { error: t('fields.missing') } : {})}
                >
                  {finding ? (
                    <span
                      onBlur={(e) => {
                        // Solo si se va a otro campo: la lista y la ventana de crear viven fuera de aquí.
                        if (e.relatedTarget !== null && !e.currentTarget.contains(e.relatedTarget) && e.relatedTarget.closest('form') !== null) setFinding(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') doneFinding();
                      }}
                    >
                      <OptionPicker
                        field={category}
                        kinds={[state.kind]}
                        value={selectedCat}
                        onChange={(id) => {
                          pickCategory(id);
                          doneFinding();
                        }}
                      />
                    </span>
                  ) : (
                    <div onKeyDown={typeToFind}>{categoryShelf}</div>
                  )}
                </Field>
              )}
              <Field
                label={t('account.label')}
                part="account"
                half={wide}
                error={errors.includes('account') ? t('account.required') : undefined}
                {...(moves === null ? {} : { help: moves })}
              >
                <AccountPicker accounts={accounts} value={state.accountId} onChange={setAccount} />
              </Field>
              <DateGroup
                label={t('date.label')}
                part="date"
                half={wide}
                value={state.date}
                onChange={(date) => date !== '' && patch({ date })}
                today={today}
                aside={mark('date')}
                error={errors.includes('date') && state.date === '' ? dateRequired : null}
              />
            </>
          }
        >
          {usualLine}
          {splitView}
          <FieldGroup>
            {restView}
            {notes}
          </FieldGroup>
          {taxesView}
          {receiptView}
          {warningsView}
        </AmountEntry>
        </div>
        </div>
      </div>
    );
  }

  // ── Móvil: teclado propio ───────────────────────────────────────────────────────────
  // Escribir una frase es un paso aparte, con la hoja entera para ella.
  if (quickOpen && quickView !== null) {
    return (
      <div className="cap-entry cap-entry--keypad" ref={root}>
        {kinds}
        {quickView}
      </div>
    );
  }
  const filled = fields.filter((f) => f.id !== category?.id && state.values[f.id] !== undefined).length + (state.notes.trim() === '' ? 0 : 1) + ((state.taxes ?? []).length > 0 ? 1 : 0);
  /** Tocar otra vez lo que está abierto vuelve a las categorías. */
  const turnTo = (s: ShelfOf) => {
    setPanel(null);
    setShelf((now) => (now === s ? 'category' : s));
  };
  const often = frequent(usual, state, 2);
  const blank = state.expr === '' && reading === null && files.length === 0;
  const start =
    editing || !blank ? null : (
      <StartShelf
        often={often}
        fields={fields}
        onPick={(s) => {
          pickConcept(s.description);
          patch({ expr: exprFromMinor(s.usualMinor, currency.minorDigits) });
          setMinor(s.usualMinor);
        }}
      />
    );
  const before = shelf === 'concept' ? visibleSuggestions(similar, state.description, 6) : [];
  const AccountIcon = account === undefined ? CircleDashed : ACCOUNT_ICON[account.type];

  const onTheShelf =
    shelf === 'account' ? (
      <div data-part="account">
        <AccountShelf
          label={t('account.label')}
          accounts={accounts}
          value={state.accountId}
          onChange={(id) => {
            setAccount(id);
            setErrors((e) => e.filter((x) => x !== 'account'));
            back();
          }}
          onMore={() => setPanel('account')}
        />
      </div>
    ) : shelf === 'date' ? (
      <div data-part="date">
        <DayShelf
          posting
          label={t('date.label')}
          value={state.date}
          today={today}
          onChange={(date) => {
            patch({ date });
            back();
          }}
        />
      </div>
    ) : before.length > 0 ? (
      <ConceptShelf
        suggestions={before}
        fields={fields}
        onPick={(s) => {
          pickConcept(s.description);
          back();
        }}
      />
    ) : category === undefined ? null : lines !== null ? (
      <Divided lines={lines} totalMinor={minor ?? 0} category={category} onOpen={() => setPanel('split')} />
    ) : (
      <div data-part={`field:${category.id}`}>{categoryShelf}</div>
    );

  const inPanel =
    panel === 'account' ? (
      <AccountPicker
        accounts={accounts}
        value={state.accountId}
        layout="inline"
        label={t('account.label')}
        onChange={(id) => {
          setAccount(id);
          setErrors((e) => e.filter((x) => x !== 'account'));
          back();
        }}
      />
    ) : panel === 'category' && category !== undefined ? (
      <>
        <OptionPicker
          field={category}
          kinds={[state.kind]}
          value={selectedCat}
          layout="inline"
          label={category.label}
          onChange={(id) => {
            pickCategory(id);
            back();
          }}
        />
      </>
    ) : panel === 'split' ? (
      splitView
    ) : (
      <>
        <FieldGroup>
          {restView}
          {notes}
        </FieldGroup>
        {taxesView}
        {receiptView}
      </>
    );
  const panelTitle = panel === 'account' ? t('account.label') : panel === 'category' ? (category?.label ?? '') : panel === 'split' ? t('split.open') : t('moreFields.label');

  return (
    <div className="cap-entry cap-entry--keypad" data-kind={state.kind} data-panel={panel ?? undefined} ref={root}>
      {kinds}
      <AmountEntry
        keypad
        kind={state.kind}
        expr={state.expr}
        onExprChange={(expr, m) => {
          if (state.expr === '') clearToasts();
          patch({ expr });
          setMinor(m);
        }}
        onSubmit={(m) => submit(m, false)}
        {...(editing ? {} : { onAnother: (m: Minor) => submit(m, true) })}
        submitLabel={submitLabel}
        busy={busy}
        hideKeys={panel !== null}
        aside={
          panel === null ? undefined : (
            <Button variant="secondary" className="ui-btn--key" icon={Keyboard} onClick={back}>
              {t('keys.back')}
            </Button>
          )
        }
        beside={<Beside onText={blank && quickView !== null ? () => setQuickOpen(true) : undefined} tape={tape.map((l) => (l.kind === 'income' ? l.minor : -l.minor))} mark={mark('amount')} />}
        error={saveError ?? (errors.includes('account') ? t('account.required') : errors.includes('date') && state.date === '' ? dateRequired : null)}
        focusSignal={focusSignal}
      >
        {panel !== null ? (
          <PanelIn key={panel} title={panelTitle} aside={panel === 'category' ? divide : panel === 'split' ? joinButton : null}>
            {/* La foto sigue a mano mientras se copian sus datos. */}
            {panel === 'fields' ? photoView(true) : null}
            {inPanel}
          </PanelIn>
        ) : (
          <>
            {photoView(false)}
            {quickView}
            {warningsView}
            {start}
            <FieldGroup className="cap-paper">
              <Field label={t('description.label')} part="description" aside={mark('description')}>
                <Input
                  value={state.description}
                  autoComplete="off"
                  enterKeyHint="done"
                  onChange={(e) => writeConcept(e.currentTarget.value)}
                  onFocus={() => setShelf('concept')}
                  onBlur={() => setShelf((now) => (now === 'concept' ? 'category' : now))}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    concept.settle();
                    back();
                  }}
                />
              </Field>
              <Slots label={t('context.label')}>
                <Slot icon={AccountIcon} name={t('account.change', { name: account?.name ?? '' })} open={shelf === 'account'} warn={account === undefined} onPress={() => turnTo('account')}>
                  {account?.name ?? t('account.choose')}
                </Slot>
                <Slot
                  icon={marks.fromPdf.has('date') ? FileText : marks.read.has('date') ? QrCode : CalendarDays}
                  name={`${t('date.change', { date: state.date === '' ? t('date.missing') : formatDate(state.date) })}${marks.read.has('date') ? `. ${t(marks.fromPdf.has('date') ? 'invoice.fromPdf' : 'invoice.fromQr')}` : ''}`}
                  open={shelf === 'date'}
                  warn={state.date === '' || state.date > today}
                  onPress={() => turnTo('date')}
                >
                  {state.date === '' ? t('date.missing') : formatSlotDay(state.date, today)}
                </Slot>
                {editing ? null : (
                  <TakePhoto onFiles={addFiles}>
                    {(open) => (
                      <Slot small icon={Camera} filled={files.length > 0} name={files.length === 0 ? tGlobal('common.receipt.photo') : files.every(isPhoto) ? tGlobal('common.receipt.photoMore', { n: files.length }) : t('file.more', { n: files.length })} onPress={open}>
                        {files.length === 0 ? t('photo.short') : files.every(isPhoto) ? t('photo.count', { n: files.length }) : t('file.count', { n: files.length })}
                      </Slot>
                    )}
                  </TakePhoto>
                )}
                <Slot small icon={SlidersHorizontal} filled={filled > 0} name={filled > 0 ? t('moreFields.count', { n: filled }) : t('moreFields.label')} open={false} onPress={() => setPanel('fields')}>
                  {t('moreFields.short')}
                </Slot>
              </Slots>
              {moves === null ? null : <p className="cap-paper__line">{moves}</p>}
              {usualLine}
            </FieldGroup>
            {onTheShelf === null ? null : (
              <div className="cap-shelf" data-shelf={shelf}>
                {onTheShelf}
              </div>
            )}
          </>
        )}
      </AmountEntry>
    </div>
  );
}

/** El recibo entero con su reparto: la categoría va en cada parte y no en el recibo. */
function splitDraft(d: TxDraft, lines: readonly PartLine[], categoryId: Id | undefined): SplitDraft {
  const values = Object.fromEntries(Object.entries(d.values ?? {}).filter(([id]) => id !== categoryId));
  return { ...d, values, parts: toParts(d.amountMinor, lines, categoryId === undefined ? undefined : { id: categoryId }) };
}

/** Los campos exigidos que faltan, por su id. */
const missingOf = (errors: readonly EntryError[]): ReadonlySet<Id> => new Set(errors.flatMap((e) => (e.startsWith('field:') ? [e.slice(6)] : [])));

function NotesField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT('capture');
  return (
    <Field label={t('notes.label')}>
      <Textarea value={value} rows={2} onChange={(e) => onChange(e.currentTarget.value)} />
    </Field>
  );
}
