// Transferencia (DESIGN §10.7): Desde y Hacia como dos campos unidos, con su saldo y en qué queda, invertir, monto,
// fecha y concepto. Al editar, las cuentas quedan fijas y solo cambia monto, fecha, concepto y notas.
import { ArrowDownUp, ArrowLeftRight, CalendarDays, ChevronDown, StickyNote } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccountPicker } from '../../../app/data/pickers';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { recordSaved } from '../../../app/moments';
import { useSheet } from '../../../app/registry/sheet';
import { useGo } from '../../../app/registry/navigation';
import { addDays, isOpenAccount, type AccountWithBalance, type Id, type IsoDate, type Minor, type Transaction, type TransferDraft, type TxPatch } from '../../../core';
import { formatDate } from '../../../i18n/format';
import { t as tGlobal, useT } from '../../../i18n';
import { ACCOUNT_ICON, AmountText, Button, ButtonGroup, Chip, Field, FieldGroup, IconButton, InfoTip, Input, Select, Textarea, cx, evaluateExpression, type GroupOption } from '../../../ui';
import { useCurrency, useKeypadMode, useSignedAmount, useSoftWarnings, useToday } from '../hooks';
import { exprFromMinor } from '../logic/amount';
import { fillTransfer, unfill, type QuickPart, type Reading, type TransferState } from '../logic/quick';
import { choose, defaultPair, previewBalances, swap, validateTransfer, type TransferPair } from '../logic/transfer';
import { AmountEntry } from './AmountEntry';
import { DateGroup } from './DateGroup';
import { focusPart } from './focusPart';
import { QuickText } from './QuickText';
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
}

type SegValue = 'income' | 'expense' | 'transfer';

export function TransferForm({ initial, original, reading: delivered = null }: TransferFormProps) {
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
  const [focusSignal, setFocusSignal] = useState(0);
  const [pair, setPair] = useState<TransferPair>({ fromId: start.after.fromId, toId: start.after.toId });
  const [expr, setExpr] = useState(start.after.expr);
  const [minor, setMinor] = useState<Minor | null>(() => minorOf(start.after.expr));
  const [date, setDate] = useState(start.after.date);
  const [description, setDescription] = useState(start.after.description);
  const [notes, setNotes] = useState(initial.notes);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [panel, setPanel] = useState<'date' | 'note' | null>(null);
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
    setDirty(expr !== initial.expr || description.trim() !== initial.description || notes.trim() !== initial.notes || date !== initial.date);
  }, [expr, description, notes, date, initial, setDirty]);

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

  const save = async (amount: Minor) => {
    if (saving.current) return;
    setShowErrors(true);
    const errs = validateTransfer(pair, amount);
    if (errs.length > 0 || pair.fromId === null || pair.toId === null) {
      // El monto lo señala quien lo pide; aquí se lleva el foco a la cuenta que falta o sobra.
      const side = errs.includes('from') ? 'account' : errs.includes('to') || errs.includes('same') ? 'to_account' : null;
      if (side !== null) requestAnimationFrame(() => focusPart(root.current, side));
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
      setPicking(null);
      setPanel(null);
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
    setPicking(null);
    if (keypad) setPanel(part === 'date' ? 'date' : part === 'description' ? 'note' : null);
    if (part === 'amount') setFocusSignal((n) => n + 1);
    else requestAnimationFrame(() => focusPart(root.current, part));
  };
  const quickView = editing ? null : (
    <QuickText
      form="transfer"
      keypad={keypad}
      open={quickOpen}
      onOpenChange={setQuickOpen}
      reading={reading}
      onReading={onReading}
      describe={describePart}
      onPart={goToPart}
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

  const options = accounts.map((a) => ({ value: a.id, label: a.name, icon: ACCOUNT_ICON[a.type] }));
  const side = (which: 'from' | 'to') => {
    const a = which === 'from' ? from : to;
    const id = which === 'from' ? pair.fromId : pair.toId;
    const problem = !showErrors ? undefined : which === 'to' && errors.includes('same') ? tGlobal('errors.transfer_same_account') : errors.includes(which) ? t('account.required') : undefined;
    return (
      <Field
        label={which === 'from' ? t('transfer.from') : t('transfer.to')}
        part={which === 'from' ? 'account' : 'to_account'}
        aside={balance(a)}
        error={problem}
        {...(editing && which === 'to' ? { lock: t('transfer.locked') } : {})}
      >
        {keypad ? (
          <Select
            value={id ?? ''}
            options={options}
            placeholder={t('account.choose')}
            disabled={editing}
            onChange={() => undefined}
            panel={{
              open: picking === which,
              toggle: () => {
                setQuickOpen(false);
                setPanel(null);
                setPicking((p) => (p === which ? null : which));
              },
            }}
          />
        ) : (
          <AccountPicker accounts={accounts} value={id} disabled={editing} onChange={(next) => setPair((p) => choose(p, which, next))} />
        )}
      </Field>
    );
  };
  const pairView = (
    <div className="cap-xfer__pair">
      {side('from')}
      {side('to')}
      <div className="cap-xfer__swap">
        <IconButton label={t('transfer.swap')} icon={ArrowDownUp} variant="secondary" disabled={editing} onClick={() => setPair((p) => swap(p))} />
      </div>
    </div>
  );
  const concept = (
    <Field label={t('description.label')} part="description" aside={<InfoTip>{t('transfer.info')}</InfoTip>}>
      <Input value={description} placeholder={fallbackDescription} autoComplete="off" enterKeyHint="done" onChange={(e) => setDescription(e.currentTarget.value)} />
    </Field>
  );
  const dateField = (
    <DateGroup
      label={t('date.label')}
      part="date"
      value={date}
      onChange={(d) => {
        if (d === '') return;
        setDate(d);
        if (keypad) setPanel(null);
      }}
      today={today}
    />
  );
  const done = (
    <Button variant="secondary" onClick={() => setPanel(null)}>
      {t('done')}
    </Button>
  );
  const body = keypad ? (
    <>
      <FieldGroup>{pairView}</FieldGroup>
      {picking === null || editing ? null : (
        <div className="cap-panel">
          <AccountPicker
            accounts={accounts}
            value={picking === 'from' ? pair.fromId : pair.toId}
            label={picking === 'from' ? t('transfer.from') : t('transfer.to')}
            layout="inline"
            onChange={(id) => {
              setPair((p) => choose(p, picking, id));
              setPicking(null);
            }}
          />
        </div>
      )}
      <div className="cap-chips cap-chips--scroll" role="group" aria-label={t('context.label')}>
        <Chip icon={CalendarDays} aria-expanded={panel === 'date'} aria-label={t('date.change', { date: formatDate(date) })} onClick={() => setPanel((p) => (p === 'date' ? null : 'date'))} className={cx(date > today && 'cap-chip--warn')}>
          <span className="cap-chip__inline">
            {date === today ? tGlobal('ui.date.today') : date === addDays(today, -1) ? tGlobal('ui.date.yesterday') : formatDate(date)}
            <ChevronDown aria-hidden="true" />
          </span>
        </Chip>
        <Chip icon={StickyNote} aria-expanded={panel === 'note'} onClick={() => setPanel((p) => (p === 'note' ? null : 'note'))} className="cap-chip--suggest">
          {description.trim() === '' ? t('description.label') : description}
        </Chip>
      </div>
      {panel === 'date' ? (
        <div className="cap-panel">
          <FieldGroup>{dateField}</FieldGroup>
          {done}
        </div>
      ) : null}
      {panel === 'note' ? (
        <div className="cap-panel">
          <FieldGroup>{concept}</FieldGroup>
          {done}
        </div>
      ) : null}
      <SoftWarnings warnings={warnings} />
    </>
  ) : (
    <>
      <FieldGroup>
        <Field label={t('notes.label')}>
          <Textarea value={notes} rows={2} onChange={(e) => setNotes(e.currentTarget.value)} />
        </Field>
      </FieldGroup>
      <SoftWarnings warnings={warnings} />
    </>
  );

  return (
    <div className={keypad ? 'cap-entry cap-entry--keypad cap-xfer' : 'cap-entry cap-entry--form cap-xfer'} data-kind="transfer" ref={root}>
      {keypad ? null : quickView}
      {!editing ? (
        <ButtonGroup<SegValue> label={t('kind.label')} options={kindOptions} value="transfer" onChange={changeKind} fullWidth />
      ) : keypad ? null : (
        // En el teléfono ya lo dice el visor, junto al monto.
        <p className="cap-xfer__head">
          <ArrowLeftRight aria-hidden="true" />
          {tGlobal('ui.kind.transfer')}
        </p>
      )}
      {keypad ? quickView : null}
      <AmountEntry
        keypad={keypad}
        kind="transfer"
        expr={expr}
        onExprChange={(e, m) => {
          setExpr(e);
          setMinor(m);
          setSaveError(null);
        }}
        onSubmit={(m) => void save(m)}
        submitLabel={editing ? t('saveChanges') : tGlobal('ui.keypad.submit.transfer')}
        busy={busy}
        hideKeys={picking !== null || panel !== null || quickOpen}
        focusSignal={focusSignal}
        error={saveError}
        autoFocus
        {...(keypad
          ? {}
          : {
              fields: (
                <>
                  {pairView}
                  {dateField}
                  {concept}
                </>
              ),
            })}
      >
        {body}
      </AmountEntry>
    </div>
  );
}
