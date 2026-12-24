// Nuevo movimiento y editar (RECORRIDOS R1 y R5). Basta el monto: lo demás es opcional y lo habitual se rellena solo, a la
// vista y con cómo quitarlo (`logic/propose`). Móvil: teclado propio; tocar la cuenta, la fecha, «Otra» o «Más campos» pone
// su panel en el sitio de las teclas. Escritorio: una columna de campos, con Ctrl+Enter / Ctrl+Mayús+Enter.
import { CalendarDays, QrCode, Search, SlidersHorizontal, Split, Tag } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccountPicker, OptionPicker } from '../../../app/data/pickers';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useAuth, useFormSchema, usePushToast, useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { recordSaved } from '../../../app/moments';
import { AddReceipt, PendingReceipts, PhotoChip, useAttach, useWindowFiles } from '../../../app/record/Receipts';
import { problemOf, restOf, toParts, type PartLine } from '../../../app/record/split';
import { SplitParts } from '../../../app/record/SplitParts';
import { TaxChips } from '../../../app/record/TaxChips';
import { useModule } from '../../../app/registry/hooks';
import { useSheet } from '../../../app/registry/sheet';
import { useGo } from '../../../app/registry/navigation';
import { isPhoto } from '../../../app/state/sharedText';
import { backWithEcf, knownPath } from '../../../app/record/ecfPhoto';
import { useBackMovement } from '../../../app/record/useBackMovement';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { addDays, electronicExempts, formatTaxId, isDomainError, isOpenAccount, type EcfReading, type FieldValue, type Id, type Minor, type SplitDraft, type Transaction, type TxDraft, type TxPatch } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AccountChip, Banner, Button, Chip, Field, Segmented, Textarea, cx, evaluateExpression, type SegmentedOption } from '../../../ui';
import { useCurrency, useFillContext, useKeypadMode, useOptionCounts, useRequiredFields, useSignedAmount, useSoftWarnings, useSuggestions, useToday } from '../hooks';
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
  topOptions,
  validateEntry,
  type EntryError,
  type EntryState,
} from '../logic/entry';
import { exprFromMinor } from '../logic/amount';
import { fillInvoice, invoiceDateField, invoiceMarks, NO_MARKS, paperClosed, type PaperPart } from '../logic/invoice';
import { propose, type ProposedPart } from '../logic/propose';
import { fillEntry, unfill, type QuickPart, type Reading } from '../logic/quick';
import { AmountEntry } from './AmountEntry';
import { DateGroup } from './DateGroup';
import { DescriptionInput } from './DescriptionInput';
import { FieldsPanel } from './FieldsPanel';
import { focusPart } from './focusPart';
import { PaperMark, PhotoBeside } from './PhotoBeside';
import { QuickText } from './QuickText';
import { MiniTape, type TapeLine } from './Tape';
import { SoftWarnings } from './SoftWarnings';
import { usePhotoInvoice } from './usePhotoInvoice';
import { useTransferTax } from './useTransferTax';

type Panel = 'account' | 'date' | 'category' | 'fields' | 'split' | null;
type SegValue = 'income' | 'expense' | 'transfer';

const NOTHING: ReadonlySet<ProposedPart> = new Set();

export interface EntryFormProps {
  initial: EntryState;
  /** La cuenta la pidió la persona o el enlace, y no es solo la de siempre. */
  accountSaid?: boolean;
  /** Las partes de la compra dividida que se duplica. */
  parts?: readonly PartLine[];
  /** Editar: el movimiento tal como está guardado. */
  original?: Transaction;
  /** Solo al crear desde cero: la entrada de texto y lo que ya traiga puesto. Es también cuando se rellena lo habitual. */
  quick?: EntryQuick;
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

export function EntryForm({ initial, accountSaid: asked = false, parts, original, quick }: EntryFormProps) {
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
  const [declined, setDeclined] = useState<ReadonlySet<ProposedPart>>(NOTHING);
  const [lines, setLines] = useState<readonly PartLine[] | null>(parts ?? null);
  const [files, setFiles] = useState<readonly File[]>(() => (quick?.file == null ? [] : [quick.file]));
  /** El formulario antes y después de la última lectura, para poder quitarla. */
  const filledBy = useRef(reading === null ? null : { before: initial, after: said });
  const [quickOpen, setQuickOpen] = useState(takesText && quick !== undefined && (quick.open || quick.incoming !== null));
  const [quickRev, setQuickRev] = useState(0);
  const root = useRef<HTMLDivElement>(null);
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
  const [descFocused, setDescFocused] = useState(false);
  const [errors, setErrors] = useState<EntryError[]>([]);
  const [tried, setTried] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [tape, setTape] = useState<TapeLine[]>([]);
  const [focusSignal, setFocusSignal] = useState(0);
  // `busy` llega un render tarde: dos toques seguidos anotaban el movimiento dos veces.
  const saving = useRef(false);
  const cuadra = useCuadra();
  const pushToast = usePushToast();
  const [, saveLastAccount] = useWorkspaceSetting('capture.lastAccountId');
  const { attach } = useAttach();

  const schema = useFormSchema(said.kind);
  const fields = useMemo(() => (lent ? lentFields(schema.data?.fields ?? []) : (schema.data?.fields ?? [])), [schema.data, lent]);
  const category = categoryField(fields);
  const taxesOn = useModule('taxes');
  /** Sin la fecha del papel, lo que depende del día se calcula con hoy. No se guarda así: antes hay que ponerla. */
  const day = said.date === '' ? today : said.date;
  const ctx = useFillContext(quick !== undefined);
  // Con un comprobante electrónico escrito, la retención de siempre del 30 % ya no se propone (Norma 02-26).
  const referenceId = fields.find((f) => f.role === 'reference')?.id;
  const contactId = fields.find((f) => f.role === 'contact')?.id;
  const typed = referenceId === undefined ? undefined : said.values[referenceId];
  const voucher = typed?.type === 'text' ? typed.value : '';
  const allTaxes = useCuadraQuery({ ...queryDefs.allTaxes(ws), enabled: taxesOn }).data;
  const unwanted = useMemo(
    () => (electronicExempts(voucher.trim().toUpperCase(), day) ? new Set((allTaxes ?? []).filter((x) => x.key === 'ret_itbis_30').map((x) => x.id)) : undefined),
    [allTaxes, voucher, day],
  );
  const proposal = useMemo(
    () => propose({ ...said, date: day }, { ctx: quick === undefined ? undefined : ctx, fields: lines === null ? fields : fields.filter((f) => f.id !== category?.id), accountSaid, declined, taxes: taxesOn, ...(unwanted === undefined ? {} : { drop: unwanted }) }),
    [said, day, ctx, quick, fields, lines, category, accountSaid, declined, taxesOn, unwanted],
  );
  const state: EntryState = { ...proposal.state, date: said.date };
  const word = tGlobal(`ui.kind.${state.kind}`);

  // Editar y cambiar de tipo: el formulario del tipo original dice qué valores dejan de aplicar (se vacían al guardar).
  const originalKind = original?.kind === 'income' || original?.kind === 'expense' ? original.kind : initial.kind;
  const fromSchema = useFormSchema(originalKind);
  const fromFields = fromSchema.data?.fields;
  const stale = editing && state.kind !== originalKind && fromFields !== undefined && schema.data !== undefined ? staleValues(state.values, fromFields, fields) : [];
  const required = useRequiredFields();
  const counts = useOptionCounts(category?.id, state.kind);
  const usual = useSuggestions('', state.kind);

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
  const busy = create.isPending || createSplit.isPending || update.isPending || tax.busy;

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
  const back = () => {
    setPanel(null);
    setFocusSignal((n) => n + 1);
  };

  const changeKind = (kind: SegValue) => {
    if (kind === 'transfer') {
      const q = new URLSearchParams();
      if (state.expr !== '') q.set('monto', state.expr);
      if (state.accountId !== null) q.set('cuenta', state.accountId);
      setDirty(false);
      go(`/e/${ws}/transferencia?${q.toString()}`, { replace: true });
      return;
    }
    if (kind === state.kind) return;
    // Al crear, las categorías de un tipo no sirven para el otro: se vacían. Al editar se conservan.
    patch(editing ? { kind } : { kind, values: {} });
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
      if (after.accountId !== before.accountId) setAccountSaid(true);
      setSaid(after);
      setMinor(minorOf(after.expr));
      setErrors([]);
      setSaveError(null);
      setPanel(null);
    },
    [currency.minorDigits, minorOf],
  );

  // ── Factura electrónica leída de su foto ──
  /** El formulario antes y después de leerla: al quitar la foto se va con ella lo que puso. */
  const paperBy = useRef<{ before: EntryState; after: EntryState } | null>(null);
  /** La ya anotada que se quiere anotar otra vez. */
  const [again, setAgain] = useState<EcfReading | null>(null);
  const closingQuery = useCuadraQuery(queryDefs.closing(ws));
  const closedThrough = closingQuery.data?.closing?.throughDate ?? null;
  /** `anyway`: aunque ya esté anotada. */
  const putPaper = (reading: EcfReading | null, { force = false, anyway = false } = {}) => {
    const last = paperBy.current;
    const before = last === null ? latest.current : unfill(latest.current, last.before, last.after);
    const after = reading === null || (reading.known !== null && !anyway) ? before : fillInvoice(before, reading, { fields, currency, openedOn: baseline.date, closedThrough, force, again: reading.known !== null });
    paperBy.current = after === before ? null : { before, after };
    setSaid(after);
    setMinor(minorOf(after.expr));
    setErrors([]);
    setSaveError(null);
  };
  // Con el cierre a la vista antes de leer: una fecha de entonces no llega a ponerse.
  const invoice = usePhotoInvoice({ files, ready: !editing && schema.data !== undefined && closingQuery.data !== undefined, wanted: !editing && currency.code === 'DOP', onReading: putPaper });
  const repeated = invoice.reading !== null && invoice.reading.known !== null && again !== invoice.reading;
  const paper = repeated ? null : invoice.reading;
  const marks = paper === null ? NO_MARKS : invoiceMarks(state, paper, { fields, currency, closedThrough, taxes: taxesOn });
  const mark = (part: PaperPart) => (paper === null ? undefined : <PaperMark part={part} marks={marks} />);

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
    if (keypad) setPanel(part === 'account' || part === 'date' ? part : part === `field:${category?.id}` ? 'category' : part === 'taxes' || part.startsWith('field:') ? 'fields' : null);
    requestAnimationFrame(() => focusPart(root.current, part));
  };
  const often = keypad ? frequent(usual, state) : [];
  // En el móvil es un atajo para empezar: con el monto puesto, su sitio es de las teclas. Con una foto se copia de ella: se
  // quita al ponerla, y no al llegar lo leído, para que nada salte después.
  const hasPhoto = files.some(isPhoto);
  const quickView =
    quick === undefined || !takesText || (hasPhoto && reading === null && !quickOpen) || (invoice.reading !== null && reading === null) || (keypad && state.expr !== '' && !quickOpen && reading === null) ? null : (
      <QuickText
        key={quickRev}
        form="entry"
        keypad={keypad}
        open={quickOpen}
        onOpenChange={(o) => {
          setQuickOpen(o);
          if (o) setPanel(null);
        }}
        incoming={quickRev === 0 ? quick.incoming : null}
        onIncomingRead={quick.onIncomingRead}
        autoFocus={quick.open}
        reading={reading}
        onReading={onReading}
        describe={describePart}
        onPart={goToPart}
        amountMinor={minor}
        onAmount={(m) => {
          patch({ expr: exprFromMinor(m, currency.minorDigits) });
          setMinor(m);
          setFocusSignal((n) => n + 1);
        }}
        beside={often.map((s) => (
          <Chip
            key={s.description}
            onClick={() => {
              patch({ description: s.description, expr: exprFromMinor(s.usualMinor, currency.minorDigits) });
              setMinor(s.usualMinor);
            }}
          >
            {t('frequent.one', { name: s.description, amount: money(s.usualMinor) })}
          </Chip>
        ))}
      />
    );

  const backMovement = useBackMovement();
  const save = async (amount: Minor, another: boolean) => {
    if (saving.current) return;
    // La misma factura no entra dos veces sin decirlo.
    if (repeated) {
      setSaveError(t('invoice.known'));
      requestAnimationFrame(() => focusPart(root.current, 'repeated'));
      return;
    }
    // Lo ya anotado se corrige sin que falte de pronto un campo que entonces no se pedía. Dividido, la categoría va en cada parte.
    const divided = lines !== null && lines.every((l) => l.optionId !== null);
    const errs = validateEntry(state, amount, fields, editing ? [] : divided ? required.filter((id) => id !== category?.id) : required);
    setErrors(errs);
    if (errs.length > 0) {
      if (errs.includes('account')) setPanel('account');
      else if (errs.includes('date')) goToPart('date');
      else if (missingOf(errs).size > 0) {
        const first = errs.find((e) => e.startsWith('field:')) as QuickPart;
        if (keypad) setPanel(first === `field:${category?.id}` ? 'category' : 'fields');
        requestAnimationFrame(() => focusPart(root.current, first));
      }
      return;
    }
    const problem = lines === null ? null : problemOf(amount, lines);
    if (problem !== null) {
      setTried(true);
      setPanel('split');
      setSaveError(tGlobal(`common.split.${problem}`, { amount: money(-restOf(amount, lines!)) }));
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
        sheet.back();
        return;
      }
      const d = buildTxDraft(state, amount, fields, word);
      if (d === null) {
        saving.current = false;
        return;
      }
      const saved = lines !== null ? (await createSplit.mutateAsync(splitDraft(d, lines, category?.id))).value.parts[0]! : tax.on ? (await tax.pay(d)).value.payment : (await create.mutateAsync(d)).value;
      if (accountSaid) void saveLastAccount(d.accountId).catch(() => undefined);
      // La foto se prepara después: nunca frena el guardado.
      void attach(saved.id, files, { quiet: true });
      if (paper !== null && paper.known === null) backWithPaper(saved.id, paper);
      // Anotado antes de que el QR se dejara leer: se le pone al acabar, como a cualquiera ya anotado.
      else if (invoice.searching) void backMovement(saved.id, files);
      if (another) {
        // Lo que puso una factura no sirve para la siguiente: su número, el que menos.
        const next = nextEntry(paperBy.current === null ? said : unfill(said, paperBy.current.before, paperBy.current.after));
        paperBy.current = null;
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
        setReading(null);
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
      setSaveError(errorMessage(e, tGlobal));
      if (isDomainError(e) && e.code === 'period_closed') goToPart('date');
    }
  };

  /** El número ya va en su campo; esto dice que salió del QR, la fecha del papel y de quién es. */
  const backWithPaper = (id: Id, reading: EcfReading) => {
    const written = referenceId === undefined ? undefined : state.values[referenceId];
    // Se corrigió a mano: manda lo escrito.
    if (written !== undefined && (written.type !== 'text' || written.value.trim().toUpperCase() !== reading.draft.voucher)) return;
    const who = contactId === undefined ? undefined : state.values[contactId];
    backWithEcf(cuadra, id, reading, { contactId: who?.type === 'list' ? who.optionId : null, vatIsGuess: proposal.parts.includes('taxes') && (state.taxes ?? []).length > 0 }).catch((error: unknown) =>
      pushToast({ message: 'capture.invoice.unbacked', params: { message: errorMessage(error, tGlobal) }, tone: 'warn' }),
    );
  };

  const kindOptions: SegmentedOption<SegValue>[] = [
    { value: 'income', label: tGlobal('ui.kind.income'), tone: 'var(--in)' },
    { value: 'expense', label: tGlobal('ui.kind.expense'), tone: 'var(--out)' },
    ...(editing || lent ? [] : [{ value: 'transfer' as const, label: tGlobal('ui.kind.transfer'), tone: 'var(--xfer)' }]),
  ];
  const lockedKind = original !== undefined && original.kind !== 'income' && original.kind !== 'expense';
  const segmented = lockedKind ? null : (
    <Segmented<SegValue> label={t('kind.label')} options={kindOptions} value={state.kind} onChange={changeKind} fullWidth />
  );

  const description = (
    <div data-part="description">
      <DescriptionInput
        value={state.description}
        onChange={(text) => patch({ description: text })}
        onPick={(s) => {
          patch({ description: s.description });
          if (keypad) setFocusSignal((n) => n + 1);
        }}
        kind={state.kind}
        {...(keypad ? { onDone: () => setFocusSignal((n) => n + 1), suggestWhenIdle: false } : {})}
        onFocusChange={setDescFocused}
        aside={keypad ? undefined : mark('description')}
      />
    </div>
  );

  const account = accounts.find((a) => a.id === state.accountId);
  const moves = original !== undefined && state.accountId !== original.accountId ? t('account.moves', { from: accountName(original.accountId), to: accountName(state.accountId) }) : null;
  const usualFields = new Set(proposal.parts.flatMap((p) => (p.startsWith('field:') ? [p.slice('field:'.length)] : [])));
  const proposed = (part: ProposedPart) => proposal.parts.includes(part);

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
  const saveErr =
    saveError ??
    (errors.includes('account') ? t('account.required') : errors.includes('date') && state.date === '' ? t('date.required') : missing.size > 0 ? t('fields.required', { list: fields.filter((f) => missing.has(f.id)).map((f) => f.label).join(', ') }) : null);
  const submitLabel = editing ? t('saveChanges') : keypad ? tGlobal(`ui.keypad.submit.${state.kind}`) : t('save');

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
  };
  const join = () => {
    setLines(null);
    setTried(false);
    setSaveError(null);
    setPanel(null);
  };
  const splitView =
    lines === null || editing ? null : (
      <div className="cap-split">
        <SplitParts reveal totalMinor={minor ?? 0} lines={lines} category={category} kind={state.kind} tried={tried} onChange={(next) => { setLines(next); setSaveError(null); }} />
        <Button variant="ghost" size="sm" onClick={join}>
          {t('split.join')}
        </Button>
      </div>
    );
  const splitButton =
    canSplit && lines === null ? (
      <Button variant="secondary" icon={Split} className="cap-split__open" onClick={startSplit}>
        {t('split.open')}
      </Button>
    ) : null;
  const unchanged = original !== undefined && minor === original.amountMinor && (state.taxes ?? []).join() === original.taxes.map((x) => x.taxId).join();
  const taxesView = taxesOn ? (
    <div data-part="taxes">
      <TaxChips
        reveal={!editing}
        kind={state.kind}
        date={day}
        amountMinor={minor}
        taxIds={state.taxes ?? []}
        onChange={setTaxes}
        voucher={voucher}
        {...(unchanged ? { saved: original.taxes } : {})}
        {...(proposed('taxes') ? { help: t('fill.usual') } : {})}
        aside={keypad ? undefined : mark('taxes')}
      />
    </div>
  ) : null;
  const addFiles = (more: readonly File[]) => setFiles((now) => [...now, ...more]);
  const over = useWindowFiles(addFiles, !editing);
  /** El PDF que se enseña arriba cuando no hay ninguna foto. */
  const doc = invoice.photo === null ? (files.find((f) => f.type === 'application/pdf') ?? null) : null;
  const shown = invoice.photo ?? doc;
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
  const fieldsView = (
    <FieldsPanel
      fields={fields}
      values={state.values}
      onChange={setValue}
      today={today}
      kind={state.kind}
      missing={missing}
      usual={usualFields}
      notes={(id) => ({
        ...(paper === null || keypad ? {} : { aside: mark(`field:${id}`) }),
        ...(id === contactId && taxIdNote !== null ? { help: taxIdNote } : {}),
      })}
      {...(category !== undefined && (keypad || lines !== null) ? { exclude: new Set([category.id]) } : {})}
    />
  );
  const notes = <NotesField value={state.notes} onChange={(text) => patch({ notes: text })} />;
  const nameOfPart = (part: PaperPart) => (part === 'taxes' ? t('invoice.vat') : describePart(part).name);
  const onPaper = (part: PaperPart) => (paper === null ? '' : part === 'amount' ? money(paper.amountMinor) : part === 'date' || part === `field:${invoiceDateField(fields)?.id ?? ''}` ? formatDate(paper.draft.date ?? '') : part === `field:${referenceId ?? ''}` ? paper.draft.voucher : (paper.contact?.name ?? ''));
  const photoView = editing ? null : (
    <PhotoBeside
      invoice={invoice}
      doc={doc}
      marks={marks}
      wide={!keypad}
      nameOf={nameOfPart}
      paper={marks.other.map(onPaper).join(' · ')}
      onUsePaper={() => putPaper(paper, { force: true, anyway: true })}
      onPart={goToPart}
      onRemove={() => {
        setFiles(files.filter((f) => f !== shown));
        // El botón se va con la foto: el foco vuelve al monto.
        setFocusSignal((n) => n + 1);
      }}
    />
  );
  // Lo que hay que saber antes de llenar nada. Uno cada vez: la repetida manda, porque de ella no entra nada.
  const knownAt = repeated && !lent ? knownPath(ws, invoice.reading!.known!) : null;
  const notice = repeated ? (
    <div data-part="repeated">
      <Banner
        tone="warn"
        action={
          <div className="cap-notice__actions">
            {knownAt === null ? null : (
              <Button variant="primary" onClick={() => go(knownAt)}>
                {t('invoice.see')}
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                setAgain(invoice.reading);
                putPaper(invoice.reading, { anyway: true });
              }}
            >
              {t('invoice.again')}
            </Button>
          </div>
        }
      >
        {t('invoice.known')}
      </Banner>
    </div>
  ) : paper !== null && paperClosed(paper, closedThrough) ? (
    // Los cierres no tienen ficha cada uno: se ven en su lista.
    <Banner tone="warn" {...(lent ? {} : { action: <Button variant="secondary" onClick={() => go(`/e/${ws}/cierres`)}>{tGlobal('ledger.lock.open.closing')}</Button> })}>
      {t('invoice.closed', { date: formatDate(paper.draft.date!) })} {state.date === today ? t('invoice.closedToday') : null}
    </Banner>
  ) : null;

  if (!keypad) {
    return (
      <div className="cap-entry cap-entry--form" ref={root}>
        {notice}
        <div className="cap-beside" data-photo={(!editing && invoice.photo !== null) || undefined}>
          {photoView}
          <div className="cap-beside__form">
            {quickView}
            {segmented}
            <AmountEntry
              keypad={false}
              kind={state.kind}
              expr={state.expr}
              onExprChange={(expr, m) => {
                patch({ expr });
                setMinor(m);
              }}
              onSubmit={(m) => void save(m, false)}
              {...(editing ? {} : { onAnother: (m: Minor) => void save(m, true) })}
              submitLabel={submitLabel}
              busy={busy}
              error={saveErr}
              autoFocus={!takesText || quick?.open !== true}
              focusSignal={focusSignal}
              aside={mark('amount')}
            >
              {tape.length === 0 ? null : <MiniTape lines={tape} />}
              {description}
              <div className="cap-group" data-part="account">
                <Field label={t('account.label')} {...(moves !== null ? { help: moves } : proposed('account') ? { help: t('fill.usual') } : {})}>
                  <AccountPicker accounts={accounts} value={state.accountId} onChange={setAccount} />
                </Field>
              </div>
              <div data-part="date">
                <DateGroup label={t('date.label')} value={state.date} onChange={(date) => date !== '' && patch({ date })} today={today} aside={mark('date')} error={errors.includes('date') && state.date === '' ? t('date.required') : null} />
              </div>
              {splitView}
              {fieldsView}
              {splitButton}
              {taxesView}
              {receiptView}
              {notes}
              {warningsView}
            </AmountEntry>
          </div>
        </div>
      </div>
    );
  }

  // ── Móvil: teclado propio ───────────────────────────────────────────────────────────
  const dateLabel = state.date === '' ? t('date.missing') : state.date === today ? tGlobal('ui.date.today') : state.date === addDays(today, -1) ? tGlobal('ui.date.yesterday') : formatDate(state.date);
  const filled = fields.filter((f) => f.id !== category?.id && state.values[f.id] !== undefined).length + (state.notes.trim() === '' ? 0 : 1) + ((state.taxes ?? []).length > 0 ? 1 : 0);
  const toggle = (p: Exclude<Panel, null>) => {
    setQuickOpen(false);
    setPanel((cur) => (cur === p ? null : p));
  };
  const top = category === undefined ? [] : topOptions(category.options, counts, 9);
  const chosen = category?.options.find((o) => o.id === selectedCat);
  const cats = chosen === undefined || top.includes(chosen) ? top : [chosen, ...top.slice(0, 8)];
  const done = (
    <Button variant="secondary" onClick={back}>
      {t('done')}
    </Button>
  );
  const list = proposal.parts.map((p) => (p === 'account' ? accountName(state.accountId) : p === 'taxes' ? tGlobal('common.tax.label') : valueText(p.slice('field:'.length)).value)).filter((x) => x !== '');

  return (
    <div className="cap-entry cap-entry--keypad" data-kind={state.kind} ref={root}>
      {notice}
      {photoView}
      {segmented}
      {tape.length === 0 ? null : <MiniTape lines={tape} />}
      <AmountEntry
        keypad
        kind={state.kind}
        expr={state.expr}
        onExprChange={(expr, m) => {
          patch({ expr });
          setMinor(m);
        }}
        onSubmit={(m) => void save(m, false)}
        {...(editing ? {} : { onAnother: (m: Minor) => void save(m, true) })}
        submitLabel={submitLabel}
        busy={busy}
        aside={mark('amount')}
        hideKeys={panel !== null || quickOpen}
        dimKeys={descFocused}
        error={saveErr}
        focusSignal={focusSignal}
      >
        {quickView}
        {description}
        {category === undefined || panel === 'category' || panel === 'split' ? null : lines !== null ? (
          <div className="cap-chips">
            <Chip selected icon={Split} aria-expanded={false} aria-label={t('split.change', { n: lines.length })} onClick={() => toggle('split')}>
              {t('split.count', { n: lines.length })}
            </Chip>
          </div>
        ) : (
          <div className="cap-chips cap-chips--scroll cap-cats" role="group" aria-label={category.label}>
            {cats.map((o) => (
              <Chip key={o.id} selected={selectedCat === o.id} onClick={() => setValue(category.id, selectedCat === o.id ? undefined : { type: 'list', optionId: o.id })}>
                {o.label}
              </Chip>
            ))}
            <Chip icon={Search} aria-expanded={false} onClick={() => toggle('category')}>
              {t('category.other')}
            </Chip>
          </div>
        )}
        {list.length === 0 ? null : (
          <p className="cap-usual" role="status">
            <span>{t('fill.line', { list: list.join(', ') })}</span>
            <button type="button" onClick={() => decline(proposal.parts)}>
              {t('fill.remove')}
            </button>
          </p>
        )}
        <div className="cap-chips cap-chips--scroll cap-context" role="group" aria-label={t('context.label')}>
          <AccountChip
            name={account?.name ?? t('account.choose')}
            accountType={account?.type ?? 'cash'}
            currency={currency}
            aria-expanded={panel === 'account'}
            aria-label={t('account.change', { name: account?.name ?? '' })}
            onClick={() => toggle('account')}
          />
          <Chip
            icon={marks.read.has('date') ? QrCode : CalendarDays}
            aria-expanded={panel === 'date'}
            aria-label={`${t('date.change', { date: state.date === '' ? dateLabel : formatDate(state.date) })}${marks.read.has('date') ? `. ${t('invoice.fromQr')}` : ''}`}
            onClick={() => toggle('date')}
            className={cx((state.date === '' || state.date > today) && 'cap-chip--warn')}
          >
            {dateLabel}
          </Chip>
          {editing ? null : <PhotoChip count={files.length} onFiles={addFiles} />}
          {/* En una pantalla baja con foto, las categorías se pliegan aquí (capture.css). */}
          {category === undefined || lines !== null ? null : (
            <Chip icon={Tag} selected={chosen !== undefined} aria-expanded={panel === 'category'} className="cap-context__cat" onClick={() => toggle('category')}>
              {chosen?.label ?? category.label}
            </Chip>
          )}
          <Chip icon={SlidersHorizontal} aria-expanded={panel === 'fields'} onClick={() => toggle('fields')}>
            {filled > 0 ? t('moreFields.count', { n: filled }) : t('moreFields.label')}
          </Chip>
        </div>
        {moves === null ? null : <p className="cap-meta">{moves}</p>}
        {panel === 'account' ? (
          <div className="cap-panel" data-part="account">
            <AccountPicker
              accounts={accounts}
              value={state.accountId}
              layout="inline"
              label={t('account.label')}
              onChange={(accountId) => {
                setAccount(accountId);
                setErrors((e) => e.filter((x) => x !== 'account'));
                back();
              }}
            />
          </div>
        ) : null}
        {panel === 'category' && category !== undefined ? (
          <div className="cap-panel" data-part={`field:${category.id}`}>
            <OptionPicker
              field={category}
              kinds={[state.kind]}
              value={selectedCat}
              layout="inline"
              label={category.label}
              onChange={(optionId) => {
                setValue(category.id, { type: 'list', optionId });
                back();
              }}
            />
          </div>
        ) : null}
        {panel === 'date' ? (
          <div className="cap-panel" data-part="date">
            <DateGroup label={t('date.label')} value={state.date} onChange={(date) => date !== '' && patch({ date })} today={today} />
            {done}
          </div>
        ) : null}
        {panel === 'split' && splitView !== null ? (
          <div className="cap-panel">
            {splitView}
            {done}
          </div>
        ) : null}
        {panel === 'fields' ? (
          <div className="cap-panel">
            {splitButton}
            {fieldsView}
            {taxesView}
            {receiptView}
            {notes}
            {done}
          </div>
        ) : null}
        {warningsView}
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
