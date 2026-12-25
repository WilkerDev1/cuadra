// Transferencia (DESIGN §10.7): de dónde sale y a dónde llega, cada lado con su saldo y en qué queda, invertir, monto, fecha
// y concepto. En el teléfono las cuentas están siempre en el estante y van al lado marcado. Al editar, las cuentas quedan
// fijas y solo cambia monto, fecha, concepto y notas.
import { ArrowDownUp, ArrowLeftRight, CalendarDays, CircleDashed, ClipboardPaste, Keyboard, Lock, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccountPicker } from '../../../app/data/pickers';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { recordSaved } from '../../../app/moments';
import { useSheet } from '../../../app/registry/sheet';
import { SheetBar } from '../../../app/registry/SheetBar';
import { useGo } from '../../../app/registry/navigation';
import { isOpenAccount, type AccountWithBalance, type Id, type IsoDate, type Minor, type Transaction, type TransferDraft, type TxPatch } from '../../../core';
import { formatDate } from '../../../i18n/format';
import { t as tGlobal, useT } from '../../../i18n';
import { ACCOUNT_ICON, AmountText, Button, ButtonGroup, DayShelf, Field, FieldAction, FieldGroup, IconButton, InfoTip, Input, Textarea, cx, evaluateExpression, type GroupOption } from '../../../ui';
import { useClearToasts, useCurrency, useKeypadMode, useSignedAmount, useSoftWarnings, useToday } from '../hooks';
import { exprFromMinor } from '../logic/amount';
import { fillTransfer, unfill, type QuickPart, type Reading, type TransferState } from '../logic/quick';
import { choose, defaultPair, previewBalances, swap, validateTransfer, type TransferPair } from '../logic/transfer';
import { AmountEntry } from './AmountEntry';
import { DateGroup } from './DateGroup';
import { focusPart } from './focusPart';
import { formatSlotDay, PanelIn, Slot, Slots } from './Paper';
import { QuickText } from './QuickText';
import { AccountShelf, Beside } from './Shelves';
import { SoftWarnings } from './SoftWarnings';

export interface TransferInitial {
  fromId: Id | null;
  toId: Id | null;
  expr: string;
  date: IsoDate;
  description: string;
  notes: string;
}

export interface TransferFormProps {
  initial: TransferInitial;
  /** Editar: el lado guardado (cualquiera de los dos). */
  original?: Transaction;
  /** Leído en «Nuevo» y resultó ser una transferencia. */
  reading?: Reading | null;
  /** Ya quedó guardada, antes de cerrar. */
  onSaved?: () => void;
}

type SegValue = 'income' | 'expense' | 'transfer';

export function TransferForm({ initial, original, reading: delivered = null, onSaved }: TransferFormProps) {
  const t = useT('capture');
  const ws = useWorkspaceId();
  const go = useGo();
  const sheet = useSheet();
  const keypad = useKeypadMode();
  const today = useToday();
  const currency = useCurrency();
  const money = useSignedAmount();
  const editing = original !== undefined;
  // La misma consulta que espera la pantalla: con otra, el primer pintado no tendría cuentas y «Transferir» callaría.
  const all = useAccounts({ includeArchived: true }).data;
  const accounts = useMemo(() => (all ?? []).filter((a) => editing || isOpenAccount(a)), [all, editing]);

  const minorOf = useCallback(
    (text: string): Minor | null => {
      const r = evaluateExpression(text, currency.minorDigits);
      return r.ok && r.minor > 0 ? r.minor : null;
    },
    [currency.minorDigits],
  );
  const [reading, setReading] = useState<Reading | null>(delivered);
  const [start] = useState(() => {
    const before: TransferState = {
      ...(editing ? { fromId: initial.fromId, toId: initial.toId } : defaultPair(accounts, initial.fromId, initial.toId)),
      expr: initial.expr,
      date: initial.date,
      description: initial.description,
    };
    const draft = delivered?.result.drafts[0];
    return { before, after: draft === undefined ? before : fillTransfer(before, draft, currency.minorDigits) };
  });
  /** El formulario antes y después de la última lectura, para poder quitarla. */
  const filledBy = useRef(delivered === null ? null : start);
  const [quickOpen, setQuickOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const clearToasts = useClearToasts();
  const [focusSignal, setFocusSignal] = useState(0);
  const [pair, setPair] = useState<TransferPair>({ fromId: start.after.fromId, toId: start.after.toId });
  const [expr, setExpr] = useState(start.after.expr);
  const [minor, setMinor] = useState<Minor | null>(() => minorOf(start.after.expr));
  const [date, setDate] = useState(start.after.date);
  const [description, setDescription] = useState(start.after.description);
  const [notes, setNotes] = useState(initial.notes);
  /** Con qué se compara para saber si hay algo sin guardar: cambia al anotar y seguir. */
  const [base, setBase] = useState(initial);
  /** Cuántas van seguidas: la captura por texto empieza en blanco en cada una. */
  const [round, setRound] = useState(0);
  const phrase = useRef('');
  /** El lado al que va la cuenta que se toque: de dónde sale casi siempre ya está bien. */
  const [active, setActive] = useState<'from' | 'to'>('to');
  const [shelf, setShelf] = useState<'accounts' | 'date'>('accounts');
  const [panel, setPanel] = useState<'accounts' | 'more' | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  // `busy` llega un render tarde: dos toques seguidos transferían dos veces.
  const saving = useRef(false);

  // La primera vez que llegan las cuentas (enlace directo), se arma el par por defecto.
  useEffect(() => {
    if (!editing && pair.fromId === null && accounts.length > 0) setPair(defaultPair(accounts, initial.fromId, initial.toId));
  }, [accounts, editing, initial.fromId, initial.toId, pair.fromId]);

  const { setDirty } = sheet;
  useEffect(() => {
    setDirty(expr !== base.expr || description.trim() !== base.description || notes.trim() !== base.notes || date !== base.date);
  }, [expr, description, notes, date, base, setDirty]);

  const from = accounts.find((a) => a.id === pair.fromId);
  const to = accounts.find((a) => a.id === pair.toId);
  const fallbackDescription = from !== undefined && to !== undefined ? t('transfer.defaultDescription', { from: from.name, to: to.name }) : '';
  const effectiveDescription = description.trim() === '' ? fallbackDescription : description.trim();
  const errors = validateTransfer(pair, minor);
  const draft: TransferDraft | null =
    errors.length === 0 && minor !== null && pair.fromId !== null && pair.toId !== null
      ? {
          fromAccountId: pair.fromId,
          toAccountId: pair.toId,
          amountMinor: minor,
          date,
          description: effectiveDescription,
          ...(notes.trim() === '' ? {} : { notes: notes.trim() }),
        }
      : null;
  const warnings = useSoftWarnings(draft, original?.id);
  const previous = original?.amountMinor ?? 0;
  const lines = previewBalances(accounts, pair, minor ?? previous, previous);

  const create = useCuadraMutation((c, d: TransferDraft) => c.transactions.createTransfer(d), {
    successToast: (r) => ({
      key: 'capture.toast.transferred',
      params: { amount: money(r.out.amountMinor), from: from?.name ?? '', to: to?.name ?? '' },
    }),
    undo: (c, r) => c.transactions.void(r.out.id, tGlobal('capture.undoReason')),
    moment: (r) => recordSaved(r.out.id),
    errorToast: false,
  });
  const update = useCuadraMutation((c, input: { id: Id; patch: TxPatch }) => c.transactions.update(input.id, input.patch), {
    successToast: 'capture.toast.updated',
    errorToast: false,
  });
  const busy = create.isPending || update.isPending;

  const save = async (amount: Minor, another = false) => {
    if (saving.current) return;
    setShowErrors(true);
    const errs = validateTransfer(pair, amount);
    if (errs.length > 0 || pair.fromId === null || pair.toId === null) {
      setPanel(null);
      setShelf('accounts');
      // El monto lo señala quien lo pide; aquí se lleva el foco a la cuenta que falta o sobra.
      const side = errs.includes('from') ? 'account' : errs.includes('to') || errs.includes('same') ? 'to_account' : null;
      if (side !== null) {
        setActive(side === 'account' ? 'from' : 'to');
        requestAnimationFrame(() => focusPart(root.current, side));
      }
      return;
    }
    setSaveError(null);
    saving.current = true;
    try {
      if (original !== undefined) {
        const p: TxPatch = {};
        if (amount !== original.amountMinor) p.amountMinor = amount;
        if (date !== original.date) p.date = date;
        if (effectiveDescription !== original.description) p.description = effectiveDescription;
        if (notes.trim() !== original.notes) p.notes = notes.trim();
        if (Object.keys(p).length > 0) await update.mutateAsync({ id: original.id, patch: p });
      } else {
        await create.mutateAsync({
          fromAccountId: pair.fromId,
          toAccountId: pair.toId,
          amountMinor: amount,
          date,
          description: effectiveDescription,
          ...(notes.trim() === '' ? {} : { notes: notes.trim() }),
        });
      }
      onSaved?.();
      if (another) {
        // Se quedan las cuentas y la fecha; lo demás, en blanco para la siguiente.
        setBase({ ...initial, expr: '', description: '', notes: '', date });
        setExpr('');
        setMinor(null);
        setDescription('');
        setNotes('');
        setShowErrors(false);
        setReading(null);
        phrase.current = '';
        filledBy.current = null;
        setQuickOpen(false);
        setRound((n) => n + 1);
        setPanel(null);
        setShelf('accounts');
        setFocusSignal((n) => n + 1);
        saving.current = false;
        return;
      }
      setDirty(false);
      sheet.back();
    } catch (e) {
      saving.current = false;
      setSaveError(errorMessage(e, tGlobal));
    }
  };

  const changeKind = (kind: SegValue) => {
    if (kind === 'transfer') return;
    const q = new URLSearchParams({ tipo: kind === 'income' ? 'entrada' : 'salida' });
    if (expr !== '') q.set('monto', expr);
    if (pair.fromId !== null) q.set('cuenta', pair.fromId);
    setDirty(false);
    go(`/e/${ws}/nuevo?${q.toString()}`, { replace: true });
  };

  // ── Captura por texto ──
  const latest = useRef<TransferState>(start.after);
  latest.current = { ...pair, expr, date, description };
  const onReading = useCallback(
    (r: Reading | null) => {
      const last = filledBy.current;
      const before = last === null ? latest.current : unfill(latest.current, last.before, last.after);
      const draft = r?.result.drafts[0];
      const after = draft === undefined ? before : fillTransfer(before, draft, currency.minorDigits);
      filledBy.current = r === null ? null : { before, after };
      setReading(r);
      setPair({ fromId: after.fromId, toId: after.toId });
      setExpr(after.expr);
      setMinor(minorOf(after.expr));
      setDate(after.date);
      setDescription(after.description);
      setPanel(null);
      setShelf('accounts');
      setSaveError(null);
    },
    [currency.minorDigits, minorOf],
  );
  const describePart = (part: QuickPart): { name: string; value: string } => {
    switch (part) {
      case 'amount':
        return { name: t('amount.label'), value: minor === null ? '' : money(minor) };
      case 'date':
        return { name: t('date.label'), value: formatDate(date) };
      case 'account':
        return { name: t('transfer.from'), value: from?.name ?? '' };
      case 'to_account':
        return { name: t('transfer.to'), value: to?.name ?? '' };
      case 'description':
        return { name: t('description.label'), value: description };
      default:
        return { name: t('kind.label'), value: tGlobal('ui.kind.transfer') };
    }
  };
  const goToPart = (part: QuickPart) => {
    setPanel(null);
    setShelf(part === 'date' ? 'date' : 'accounts');
    if (part === 'account' || part === 'to_account') setActive(part === 'account' ? 'from' : 'to');
    if (part === 'amount') setFocusSignal((n) => n + 1);
    else requestAnimationFrame(() => focusPart(root.current, part));
  };
  const quickView = editing ? null : (
    <QuickText
      key={round}
      form="transfer"
      keypad={keypad}
      open={quickOpen}
      onOpenChange={(o) => {
        setQuickOpen(o);
        if (o) setPanel(null);
      }}
      pending={phrase}
      reading={reading}
      onReading={onReading}
      describe={describePart}
      onPart={goToPart}
      seen={() => true}
      amountMinor={minor}
      onAmount={(m) => {
        setExpr(exprFromMinor(m, currency.minorDigits));
        setMinor(m);
        setFocusSignal((n) => n + 1);
      }}
    />
  );
  const kindOptions: GroupOption<SegValue>[] = [
    { value: 'income', label: tGlobal('ui.kind.income'), tone: 'var(--in)' },
    { value: 'expense', label: tGlobal('ui.kind.expense'), tone: 'var(--out)' },
    { value: 'transfer', label: tGlobal('ui.kind.transfer'), tone: 'var(--xfer)' },
  ];

  const kinds = editing ? (
    <p className="cap-xfer__head">
      <ArrowLeftRight aria-hidden="true" />
      {tGlobal('ui.kind.transfer')}
    </p>
  ) : (
    <SheetBar>
      <ButtonGroup<SegValue> label={t('kind.label')} options={kindOptions} value="transfer" onChange={changeKind} fullWidth />
    </SheetBar>
  );

  /** El saldo de la cuenta y en qué queda. */
  const balance = (a: AccountWithBalance | undefined) => {
    if (a === undefined) return undefined;
    const line = lines.find((l) => l.accountId === a.id);
    return (
      <span className="cap-xfer__balance" aria-live="polite">
        <AmountText minor={line?.beforeMinor ?? a.balanceMinor} size="row" currency={currency} />
        {line === undefined || line.afterMinor === line.beforeMinor ? null : (
          <>
            <span aria-hidden="true">→</span>
            <span className="visually-hidden">{t('transfer.becomes')}</span>
            <AmountText minor={line.afterMinor} size="row" currency={currency} className="cap-xfer__after" />
          </>
        )}
      </span>
    );
  };

  const problemOf = (which: 'from' | 'to') =>
    !showErrors ? undefined : which === 'to' && errors.includes('same') ? tGlobal('errors.transfer_same_account') : errors.includes(which) ? t('account.required') : undefined;
  const entry = {
    keypad,
    kind: 'transfer' as const,
    expr,
    onExprChange: (e: string, m: Minor | null) => {
      if (keypad && expr === '') clearToasts();
      setExpr(e);
      setMinor(m);
      setSaveError(null);
    },
    onSubmit: (m: Minor) => void save(m),
    ...(editing ? {} : { onAnother: (m: Minor) => void save(m, true) }),
    submitLabel: editing ? t('saveChanges') : tGlobal('ui.keypad.submit.transfer'),
    busy,
    focusSignal,
  };
  const swapButton = <IconButton className="cap-xfer__swap" label={t('transfer.swap')} icon={ArrowDownUp} variant="secondary" disabled={editing} onClick={() => setPair((p) => swap(p))} />;
  const notesField = (
    <Field label={t('notes.label')}>
      <Textarea value={notes} rows={keypad ? 3 : 2} onChange={(e) => setNotes(e.currentTarget.value)} />
    </Field>
  );
  const concept = (
    <Field label={t('description.label')} part="description" {...(keypad ? {} : { aside: <InfoTip>{t('transfer.info')}</InfoTip> })}>
      <Input
        value={description}
        placeholder={fallbackDescription}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(e) => setDescription(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (!keypad || e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          setFocusSignal((n) => n + 1);
        }}
      />
    </Field>
  );

  if (!keypad) {
    const side = (which: 'from' | 'to') => {
      const a = which === 'from' ? from : to;
      return (
        <Field
          label={which === 'from' ? t('transfer.from') : t('transfer.to')}
          part={which === 'from' ? 'account' : 'to_account'}
          aside={balance(a)}
          error={problemOf(which)}
          {...(editing && which === 'to' ? { lock: t('transfer.locked') } : {})}
        >
          <AccountPicker accounts={accounts} value={a?.id ?? null} disabled={editing} onChange={(next) => setPair((p) => choose(p, which, next))} />
        </Field>
      );
    };
    return (
      <div className="cap-entry cap-entry--form cap-xfer" data-kind="transfer" ref={root}>
        {kinds}
        {quickView}
        <AmountEntry
          {...entry}
          error={saveError}
          autoFocus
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
              <div className="cap-xfer__pair">
                {side('from')}
                {side('to')}
                <div className="cap-xfer__mid">{swapButton}</div>
              </div>
              <DateGroup label={t('date.label')} part="date" value={date} onChange={(d) => d !== '' && setDate(d)} today={today} />
              {concept}
              {notesField}
            </>
          }
        >
          <SoftWarnings warnings={warnings} />
        </AmountEntry>
      </div>
    );
  }

  // ── Móvil ──
  if (quickOpen && quickView !== null) {
    return (
      <div className="cap-entry cap-entry--keypad cap-xfer" ref={root}>
        {kinds}
        {quickView}
      </div>
    );
  }
  const back = () => {
    setPanel(null);
    setShelf('accounts');
    setFocusSignal((n) => n + 1);
  };
  const other = active === 'from' ? pair.toId : pair.fromId;
  const place = (id: Id) => {
    setPair((p) => choose(p, active, id));
    // Elegido de dónde sale, lo siguiente es a dónde llega.
    setActive('to');
    back();
  };
  const activeLabel = active === 'from' ? t('transfer.from') : t('transfer.to');
  const card = (which: 'from' | 'to') => {
    const a = which === 'from' ? from : to;
    const Icon = editing ? Lock : a === undefined ? CircleDashed : ACCOUNT_ICON[a.type];
    const label = which === 'from' ? t('transfer.from') : t('transfer.to');
    const on = !editing && panel === null && shelf === 'accounts' && active === which;
    return (
      <button
        type="button"
        className={cx('cap-side', 'ui-state', a === undefined && 'is-warn')}
        data-part={which === 'from' ? 'account' : 'to_account'}
        aria-pressed={editing ? undefined : on}
        disabled={editing}
        onClick={() => {
          setPanel(null);
          setShelf('accounts');
          setActive(which);
        }}
      >
        <span className="cap-side__label">
          <Icon aria-hidden="true" />
          {label}
        </span>
        <span className="cap-side__name">{a?.name ?? t('account.choose')}</span>
        {balance(a)}
      </button>
    );
  };
  const problem = problemOf('from') ?? problemOf('to') ?? null;
  return (
    <div className="cap-entry cap-entry--keypad cap-xfer" data-kind="transfer" ref={root}>
      {kinds}
      <AmountEntry
        {...entry}
        hideKeys={panel !== null}
        aside={
          panel === null ? undefined : (
            <Button variant="secondary" className="ui-btn--key" icon={Keyboard} onClick={back}>
              {t('keys.back')}
            </Button>
          )
        }
        beside={quickView === null || reading !== null || expr !== '' ? undefined : <Beside onText={() => setQuickOpen(true)} />}
        error={saveError ?? problem}
      >
        {panel === 'accounts' ? (
          <PanelIn title={activeLabel}>
            <AccountPicker accounts={accounts} value={active === 'from' ? pair.fromId : pair.toId} label={activeLabel} layout="inline" onChange={place} />
          </PanelIn>
        ) : panel === 'more' ? (
          <PanelIn title={t('moreFields.label')}>
            <FieldGroup>{notesField}</FieldGroup>
          </PanelIn>
        ) : (
          <>
            {quickView}
            <SoftWarnings warnings={warnings} />
            <FieldGroup className="cap-paper">
              <div className="cap-sides">
                {card('from')}
                {card('to')}
                {swapButton}
              </div>
              <Slots label={t('context.label')} wide>
                <Slot
                  icon={CalendarDays}
                  part="date"
                  name={t('date.change', { date: formatDate(date) })}
                  open={shelf === 'date'}
                  warn={date > today}
                  onPress={() => setShelf((s) => (s === 'date' ? 'accounts' : 'date'))}
                >
                  {formatSlotDay(date, today)}
                </Slot>
                {concept}
                <Slot small icon={SlidersHorizontal} filled={notes.trim() !== ''} open={false} name={notes.trim() === '' ? t('moreFields.label') : t('moreFields.count', { n: 1 })} onPress={() => setPanel('more')}>
                  {t('moreFields.short')}
                </Slot>
              </Slots>
            </FieldGroup>
            {shelf === 'date' ? (
              <div className="cap-shelf">
                <DayShelf
                  posting
                  label={t('date.label')}
                  value={date}
                  today={today}
                  onChange={(d) => {
                    setDate(d);
                    back();
                  }}
                />
              </div>
            ) : editing ? null : (
              <div className="cap-shelf cap-shelf--accounts">
                <AccountShelf label={activeLabel} accounts={accounts.filter((a) => a.id !== other)} value={active === 'from' ? pair.fromId : pair.toId} onChange={place} onMore={() => setPanel('accounts')} />
              </div>
            )}
          </>
        )}
      </AmountEntry>
    </div>
  );
}
