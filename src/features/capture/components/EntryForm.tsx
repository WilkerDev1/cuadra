// Nuevo movimiento y editar (RECORRIDOS R1 y R5). Basta el monto: lo demás es opcional y lo habitual se rellena solo, a la
// vista y con cómo quitarlo (`logic/propose`). Móvil: monto, papel, estante y teclas, siempre en el mismo sitio; tocar la
// cuenta o la fecha cambia lo que ofrece el estante, y solo las listas largas ocupan el de las teclas. Escritorio: una columna
// de campos, con Ctrl+Enter / Ctrl+Mayús+Enter.
import { Camera, CalendarDays, CircleDashed, ClipboardPaste, Keyboard, SlidersHorizontal, Split } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { AccountPicker, OptionPicker } from '../../../app/data/pickers';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useAuth, useFormSchema, useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { recordSaved } from '../../../app/moments';
import { AddReceipt, PendingReceipts, TakePhoto, useAttach, useFileDrop } from '../../../app/record/Receipts';
import { problemOf, restOf, toParts, type PartLine } from '../../../app/record/split';
import { SplitParts } from '../../../app/record/SplitParts';
import { TaxChips } from '../../../app/record/TaxChips';
import { useModule } from '../../../app/registry/hooks';
import { useSheet } from '../../../app/registry/sheet';
import { SheetBar } from '../../../app/registry/SheetBar';
import { useGo } from '../../../app/registry/navigation';
import { electronicExempts, isOpenAccount, type FieldValue, type Id, type Minor, type SplitDraft, type Transaction, type TxDraft, type TxPatch } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { ACCOUNT_ICON, Button, ButtonGroup, CategoryMark, DayShelf, Field, FieldAction, FieldGroup, Input, Textarea, evaluateExpression, type GroupOption } from '../../../ui';
import { useCurrency, useFillContext, useClearToasts, useKeypadMode, useRequiredFields, useSignedAmount, useSoftWarnings, useSuggestions, useToday, useWhenReady } from '../hooks';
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
import { propose, type ProposedPart } from '../logic/propose';
import { fillEntry, unfill, type QuickPart, type Reading } from '../logic/quick';
import { AmountEntry } from './AmountEntry';
import { DateGroup } from './DateGroup';
import { DescriptionInput } from './DescriptionInput';
import { FieldsPanel } from './FieldsPanel';
import { focusPart } from './focusPart';
import { formatSlotDay, PanelIn, Slot, Slots } from './Paper';
import { QuickText } from './QuickText';
import { AccountShelf, Beside, CategoryShelf, ConceptShelf, StartShelf } from './Shelves';
import { MiniTape, type TapeLine } from './Tape';
import { SoftWarnings } from './SoftWarnings';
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
  const [files, setFiles] = useState<readonly File[]>([]);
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
  const [, saveLastAccount] = useWorkspaceSetting('capture.lastAccountId');
  const { attach } = useAttach();

  const schema = useFormSchema(said.kind);
  const fields = useMemo(() => (lent ? lentFields(schema.data?.fields ?? []) : (schema.data?.fields ?? [])), [schema.data, lent]);
  const category = categoryField(fields);
  const taxesOn = useModule('taxes');
  const fill = useFillContext(quick !== undefined);
  const ctx = fill.ctx;
  // Con un comprobante electrónico escrito, la retención de siempre del 30 % ya no se propone (Norma 02-26).
  const referenceId = fields.find((f) => f.role === 'reference')?.id;
  const typed = referenceId === undefined ? undefined : said.values[referenceId];
  const voucher = typed?.type === 'text' ? typed.value : '';
  const allTaxes = useCuadraQuery({ ...queryDefs.allTaxes(ws), enabled: taxesOn }).data;
  const unwanted = useMemo(
    () => (electronicExempts(voucher.trim().toUpperCase(), said.date) ? new Set((allTaxes ?? []).filter((x) => x.key === 'ret_itbis_30').map((x) => x.id)) : undefined),
    [allTaxes, voucher, said.date],
  );
  const proposal = useMemo(
    () => propose(said, { ctx: quick === undefined ? undefined : ctx, fields: lines === null ? fields : fields.filter((f) => f.id !== category?.id), accountSaid, declined, taxes: taxesOn, ...(unwanted === undefined ? {} : { drop: unwanted }) }),
    [said, ctx, quick, fields, lines, category, accountSaid, declined, taxesOn, unwanted],
  );
  const { state } = proposal;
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
  const tax = useTransferTax({ enabled: !editing && lines === null, state, minor, fields, account: accounts.find((a) => a.id === state.accountId) });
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
      setShelf('category');
    },
    [currency.minorDigits, minorOf],
  );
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
        return { name: t('date.label'), value: formatDate(state.date) };
      case 'account':
      case 'to_account':
        return { name: t('account.label'), value: accountName(state.accountId) };
      case 'description':
        return { name: t('description.label'), value: state.description };
      default:
        return valueText(part.slice('field:'.length));
    }
  };
  const goToPart = (part: QuickPart) => {
    if (part === 'amount') {
      back();
      return;
    }
    const own = part === `field:${category?.id}`;
    setShelf(part === 'account' || part === 'date' ? part : 'category');
    setPanel(keypad && part.startsWith('field:') && !own ? 'fields' : null);
    requestAnimationFrame(() => focusPart(root.current, part));
  };
  const quickView =
    quick === undefined || !takesText ? null : (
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

  const save = async (amount: Minor, another: boolean) => {
    if (saving.current) return;
    // Lo ya anotado se corrige sin que falte de pronto un campo que entonces no se pedía. Dividido, la categoría va en cada parte.
    const divided = lines !== null && lines.every((l) => l.optionId !== null);
    const errs = validateEntry(state, amount, fields, editing ? [] : divided ? required.filter((id) => id !== category?.id) : required);
    setErrors(errs);
    if (errs.length > 0) {
      if (errs.includes('account')) {
        setPanel(null);
        setShelf('account');
        requestAnimationFrame(() => focusPart(root.current, 'account'));
      } else if (missingOf(errs).size > 0) {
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
      if (another) {
        const next = nextEntry(said);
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
      setSaveError(errorMessage(e, tGlobal));
    }
  };

  const later = useWhenReady(!waiting, (another: boolean) => {
    if (minor !== null) void save(minor, another);
  });
  const submit = (amount: Minor, another: boolean) => (waiting ? later.ask(another) : void save(amount, another));
  const busy = create.isPending || createSplit.isPending || update.isPending || tax.busy || later.waiting;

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
  const splitView =
    lines === null || editing ? null : (
      <div className="cap-split">
        <SplitParts reveal totalMinor={minor ?? 0} lines={lines} category={category} kind={state.kind} tried={tried} onChange={(next) => { setLines(next); setSaveError(null); }} />
        <Button variant="ghost" size="sm" onClick={join}>
          {t('split.join')}
        </Button>
      </div>
    );
  // Siempre en su sitio, aunque aún no haya monto: que salga al escribirlo movería las categorías.
  const divide =
    !editing && category !== undefined && lines === null ? (
      <FieldAction aria-label={t('split.open')} disabled={!canSplit} onClick={startSplit}>
        {t('split.short')}
      </FieldAction>
    ) : null;
  const unchanged = original !== undefined && minor === original.amountMinor && (state.taxes ?? []).join() === original.taxes.map((x) => x.taxId).join();
  const taxesView = taxesOn ? (
    <TaxChips
      reveal={!editing}
      kind={state.kind}
      date={state.date}
      amountMinor={minor}
      taxIds={state.taxes ?? []}
      onChange={setTaxes}
      voucher={voucher}
      {...(unchanged ? { saved: original.taxes } : {})}
    />
  ) : null;
  const addFiles = (more: readonly File[]) => setFiles((now) => [...now, ...more]);
  const { over, drop } = useFileDrop(addFiles, !editing);
  const receiptView = editing ? null : (
    <div className="cap-receipt">
      <PendingReceipts files={files} onChange={setFiles} />
      <AddReceipt onFiles={addFiles} over={over} more={files.length > 0} />
    </div>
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
  const restView = <FieldsPanel {...panelProps} exclude={category === undefined ? undefined : new Set([category.id])} />;
  const notes = <NotesField value={state.notes} onChange={(text) => patch({ notes: text })} />;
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
      <div className="cap-entry cap-entry--form" ref={root} {...drop}>
        {kinds}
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
            quickView === null || reading !== null ? undefined : (
              <FieldAction aria-expanded={quickOpen} onClick={() => setQuickOpen((o) => !o)}>
                <ClipboardPaste aria-hidden="true" />
                {t('text.open')}
              </FieldAction>
            )
          }
          fields={
            <>
              <DescriptionInput value={state.description} onChange={(text) => patch({ description: text })} onPick={(picked) => patch({ description: picked.description })} kind={state.kind} />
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
              <DateGroup label={t('date.label')} part="date" half={wide} value={state.date} onChange={(date) => date !== '' && patch({ date })} today={today} />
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
  const blank = state.expr === '' && reading === null;
  const start =
    editing || !blank ? null : (
      <StartShelf
        often={often}
        fields={fields}
        onPick={(s) => {
          patch({ description: s.description, expr: exprFromMinor(s.usualMinor, currency.minorDigits) });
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
          patch({ description: s.description });
          back();
        }}
      />
    ) : category === undefined ? null : lines !== null ? (
      <button type="button" className="cap-divided ui-state" aria-label={t('split.change', { n: lines.length })} onClick={() => setPanel('split')}>
        <span className="cap-divided__marks">
          {lines.map((l) => {
            const o = category.options.find((x) => x.id === l.optionId);
            return o === undefined ? <Split key={l.key} aria-hidden="true" /> : <CategoryMark key={l.key} category={o} />;
          })}
        </span>
        <span>{t('split.count', { n: lines.length })}</span>
      </button>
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
        beside={<Beside onText={blank && quickView !== null ? () => setQuickOpen(true) : undefined} tape={tape.map((l) => (l.kind === 'income' ? l.minor : -l.minor))} />}
        error={saveError ?? (errors.includes('account') ? t('account.required') : null)}
        focusSignal={focusSignal}
      >
        {panel !== null ? (
          <PanelIn key={panel} title={panelTitle} aside={panel === 'category' ? divide : null}>
            {inPanel}
          </PanelIn>
        ) : (
          <>
            {quickView}
            {warningsView}
            {start}
            <FieldGroup className="cap-paper">
              <Field label={t('description.label')} part="description">
                <Input
                  value={state.description}
                  autoComplete="off"
                  enterKeyHint="done"
                  onChange={(e) => patch({ description: e.currentTarget.value })}
                  onFocus={() => setShelf('concept')}
                  onBlur={() => setShelf((now) => (now === 'concept' ? 'category' : now))}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    back();
                  }}
                />
              </Field>
              <Slots label={t('context.label')}>
                <Slot icon={AccountIcon} name={t('account.change', { name: account?.name ?? '' })} open={shelf === 'account'} warn={account === undefined} onPress={() => turnTo('account')}>
                  {account?.name ?? t('account.choose')}
                </Slot>
                <Slot icon={CalendarDays} name={t('date.change', { date: formatDate(state.date) })} open={shelf === 'date'} warn={state.date > today} onPress={() => turnTo('date')}>
                  {formatSlotDay(state.date, today)}
                </Slot>
                {editing ? null : (
                  <TakePhoto onFiles={addFiles}>
                    {(open) => (
                      <Slot small icon={Camera} filled={files.length > 0} name={files.length === 0 ? tGlobal('common.receipt.photo') : tGlobal('common.receipt.photoMore', { n: files.length })} onPress={open}>
                        {files.length === 0 ? t('photo.short') : t('photo.count', { n: files.length })}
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
            {onTheShelf === null ? null : <div className="cap-shelf">{onTheShelf}</div>}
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
