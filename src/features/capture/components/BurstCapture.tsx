// Ráfaga (DESIGN §10.9): en móvil, la captura de un lote con el teclado propio. Cada línea se anota con «Añadir»,
// la minicinta muestra las últimas tres con la suma (y lo que falta si hay control) y tocar una línea la devuelve
// al visor para corregirla. «Cerrar lote (n)» guarda todo como UN lote; si no cuadra con el control, pide confirmar.
import { Target } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccountPicker } from '../../../app/data/pickers';
import { useAccounts, useFormSchema, useWorkspaceId } from '../../../app/data/hooks';
import { useUiStore } from '../../../app/state/uiStore';
import { isOpenAccount, paperSum } from '../../../core';
import type { CaptureDrafts, FieldValues, Id, Minor } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { AccountChip, Button, ButtonGroup, CategoryMark, Chip, Dialog, Field, FieldGroup, Input } from '../../../ui';
import { useCurrency, useOptionCounts, useRequiredFields, useSignedAmount, useToday, useWhenReady } from '../hooks';
import { exprFromMinor, parseAmountText } from '../logic/amount';
import { burstItems, controlGate, removeLine, remaining, toCaptureRows, upsertLine, type BurstLine } from '../logic/burst';
import { categoryField, missingFields, resolveDescription, topOptions, type EntryKind } from '../logic/entry';
import { AmountEntry } from './AmountEntry';
import { DescriptionInput } from './DescriptionInput';
import { rowErrorText } from './rowError';
import { MiniTape } from './Tape';
import { defaultBatchLabel, isNotSaved, useSaveBatch } from './useSaveBatch';

type Draft = CaptureDrafts['keypad'];

export function BurstCapture({ initialAccountId, initialKind, draft, onDraft, beforeSave }: { initialAccountId: Id; initialKind: EntryKind; draft?: Draft; onDraft: (draft: Draft) => void; beforeSave: () => Promise<void> }) {
  const t = useT('capture');
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const money = useSignedAmount();
  const locale = getLocale();
  const accounts = useAccounts().data ?? [];
  const pushToast = useUiStore((s) => s.pushToast);
  const seq = useRef(draft?.lines.length ?? 0);

  // La cuenta del borrador, si todavía se puede anotar en ella.
  const [accountId, setAccountId] = useState<Id>(() => (accounts.some((a) => a.id === draft?.accountId && isOpenAccount(a)) ? draft!.accountId : initialAccountId));
  const [kind, setKind] = useState<EntryKind>(draft?.kind ?? initialKind);
  const [controlText, setControlText] = useState(draft?.control ?? '');
  const [lines, setLines] = useState<BurstLine[]>(() => (draft?.lines ?? []).map((l, i) => ({ id: `b${i + 1}`, ...l })));
  /** Se retomó y todavía no se ha tocado: se dice de dónde salen esas líneas. */
  const [resumed, setResumed] = useState(draft !== undefined);
  const [editing, setEditing] = useState<number | null>(null);
  const [expr, setExpr] = useState('');
  const [description, setDescription] = useState('');
  const [values, setValues] = useState<FieldValues>({});
  const [descFocused, setDescFocused] = useState(false);
  const [panel, setPanel] = useState<'account' | 'control' | null>(null);
  const pickAccount = panel === 'account';
  const [confirm, setConfirm] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** Lo que el núcleo no aceptó al cerrar, por línea: sigue en pantalla (y en el borrador) con su motivo. */
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map());
  const forget = (id: string | undefined) =>
    setRefused((m) => {
      if (id === undefined || !m.has(id)) return m;
      const next = new Map(m);
      next.delete(id);
      return next;
    });
  const [focusSignal, setFocusSignal] = useState(0);

  const schema = useFormSchema(kind);
  const fields = useMemo(() => schema.data?.fields ?? [], [schema.data]);
  const category = categoryField(fields);
  const { required, pending: requiredPending } = useRequiredFields();
  /** Los chips de categoría: lo que se señala cuando falta. */
  const strip = useRef<HTMLDivElement>(null);
  const counts = useOptionCounts(category?.id, kind);
  const topCats = category === undefined ? [] : topOptions(category.options, counts, 6);
  const catValue = category === undefined ? undefined : values[category.id];
  const selectedCat = catValue?.type === 'list' ? catValue.optionId : null;

  const control = parseAmountText(controlText, locale, currency.minorDigits);
  const controlMinor = control.status === 'ok' ? control.minor : null;
  const sum = paperSum(burstItems(lines, kind, accountId), accountId, 'net').sumMinor;
  const diff = remaining(controlMinor, sum);
  const account = accounts.find((a) => a.id === accountId);
  const save = useSaveBatch();
  useEffect(() => {
    onDraft(lines.length === 0 ? undefined : { accountId, kind, control: controlText, lines: lines.map(({ minor, description: text, values: v }) => ({ minor, description: text, values: v })) });
  }, [accountId, kind, controlText, lines, onDraft]);

  /** Vaciar lo retomado para empezar otro. Vuelve con «Deshacer». */
  const startOver = () => {
    const before = lines;
    const control = controlText;
    setLines([]);
    setEditing(null);
    setControlText('');
    setResumed(false);
    pushToast({ message: 'capture.draft.dropped', params: { n: before.length }, undo: () => { setLines(before); setControlText(control); } });
  };

  const add = (minor: Minor) => {
    const desc = resolveDescription(description, values, fields, tGlobal(`ui.kind.${kind}`));
    // En la ráfaga el único campo que se elige es la categoría: es el único que se puede exigir.
    const missing = category === undefined ? [] : missingFields(values, [category], required);
    if (missing.length > 0) {
      setSaveError(t('fields.required', { list: missing.map((f) => f.label).join(', ') }));
      strip.current?.querySelector<HTMLElement>('[data-category]')?.focus();
      return;
    }
    seq.current += 1;
    const line: BurstLine = { id: editing !== null ? (lines[editing]?.id ?? `b${seq.current}`) : `b${seq.current}`, minor, description: desc, values };
    setLines((l) => upsertLine(l, line, editing));
    forget(line.id);
    setEditing(null);
    setExpr('');
    setDescription('');
    setSaveError(null);
    setResumed(false);
    setFocusSignal((n) => n + 1);
  };

  // Sin los campos todavía no se sabe qué se exige ni cómo se llama la línea: se añade al llegar.
  const later = useWhenReady(!schema.isPending && !requiredPending, add);

  const edit = (index: number) => {
    const l = lines[index];
    if (l === undefined) return;
    if (editing === index) {
      setEditing(null);
      setExpr('');
      setDescription('');
      return;
    }
    setEditing(index);
    setExpr(exprFromMinor(l.minor, currency.minorDigits));
    setDescription(l.description);
    setValues(l.values);
  };

  // Un cierre a la vez (doble toque en «Cerrar lote» o en «Cerrar igual»): el ref se marca en el mismo evento.
  const saving = useRef(false);
  const tryClose = () => {
    if (saving.current) return;
    const gate = controlGate(control, diff);
    if (gate === 'block') {
      setPanel('control');
      setSaveError(t('batch.controlInvalid'));
      return;
    }
    if (gate === 'confirm') setConfirm(true);
    else void close();
  };
  const close = async () => {
    if (saving.current) return;
    saving.current = true;
    setConfirm(false);
    setSaveError(null);
    const sent = lines;
    const reasons = (errors: ReadonlyArray<{ index: number; error: string }>) => new Map(errors.map((e) => [sent[e.index]!.id, e.error]));
    try {
      await beforeSave();
      const { value } = await save.mutateAsync({
        workspaceId: ws,
        accountId,
        kind,
        date: today,
        label: defaultBatchLabel(),
        rows: toCaptureRows(sent),
        controlTotalMinor: controlMinor,
        acceptControlMismatch: true,
        draft: { slot: 'keypad', rows: sent.map((_, i) => i) },
      });
      // Solo sale lo que se guardó.
      const saved = new Set(value.savedRowIndexes.map((i) => sent[i]!.id));
      setLines((now) => now.filter((l) => !saved.has(l.id)));
      setRefused(reasons(value.rowErrors));
      setResumed(false);
      setEditing(null);
      if (saved.size === sent.length) setControlText('');
      setExpr('');
      setDescription('');
    } catch (e) {
      if (isNotSaved(e) && e.result.status === 'nothing_to_save' && e.result.rowErrors.length > 0) setRefused(reasons(e.result.rowErrors));
      else setSaveError(isNotSaved(e) ? t('grid.nothing') : tGlobal('common.error.unknown'));
    } finally {
      saving.current = false;
    }
  };

  const tapeLines = lines.map((l) => ({ id: l.id, minor: l.minor, kind, description: l.description }));
  const left = lines.filter((l) => refused.has(l.id));
  return (
    <div className="cap-entry cap-entry--keypad cap-burst" data-kind={kind}>
      <div className="cap-burst__top">
        <ButtonGroup<EntryKind>
          label={t('kind.label')}
          value={kind}
          onChange={(k) => {
            if (lines.length > 0) return;
            setKind(k);
            setValues({});
          }}
          options={[
            { value: 'income', label: tGlobal('ui.kind.income'), tone: 'var(--in)', disabled: lines.length > 0 && kind !== 'income' },
            { value: 'expense', label: tGlobal('ui.kind.expense'), tone: 'var(--out)', disabled: lines.length > 0 && kind !== 'expense' },
          ]}
        />
        {lines.length === 0 ? null : (
          <Button variant={diff === 0 ? 'filled' : 'secondary'} className="cap-burst__close" onClick={tryClose} loading={save.isPending}>
            {t('burst.close', { n: lines.length })}
          </Button>
        )}
      </div>
      {!resumed || lines.length === 0 ? null : (
        <p className="cap-usual" role="status">
          <span>{t('draft.resumed', { n: lines.length })}</span>
          <button type="button" onClick={startOver}>
            {t('draft.startOver')}
          </button>
        </p>
      )}
      {left.length === 0 ? null : (
        <div className="cap-refused" role="status">
          <p>{t('refused.kept', { n: left.length })}</p>
          <ul aria-label={t('refused.label')}>
            {left.map((l) => (
              <li key={l.id}>
                <span className="truncate">{l.description}</span>
                <span>{rowErrorText(refused.get(l.id)!)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {lines.length === 0 ? null : (
        <MiniTape lines={tapeLines} sumMinor={sum} controlMinor={controlMinor} onSelect={edit} selected={editing} />
      )}
      <AmountEntry
        keypad
        kind={kind}
        expr={expr}
        onExprChange={(e) => {
          setExpr(e);
          setSaveError(null);
        }}
        onSubmit={later.ask}
        busy={later.waiting}
        submitLabel={editing !== null ? t('burst.fix') : t('burst.add', { n: lines.length + 1 })}
        hideKeys={panel !== null}
        dimKeys={descFocused}
        error={saveError}
        focusSignal={focusSignal}
      >
        <DescriptionInput
          value={description}
          onChange={setDescription}
          onPick={(s) => {
            setDescription(s.description);
            setValues((cur) => ({ ...s.lastValues, ...cur }));
            setFocusSignal((n) => n + 1);
          }}
          kind={kind}
          onDone={() => setFocusSignal((n) => n + 1)}
          limit={4}
          onFocusChange={setDescFocused}
        />
        {/* Chips de contexto, como en Nuevo movimiento: cuenta, total de control y las categorías frecuentes */}
        <div className="cap-chips cap-chips--scroll" role="group" aria-label={t('context.label')} ref={strip}>
          <AccountChip
            name={account?.name ?? t('account.choose')}
            accountType={account?.type ?? 'cash'}
            currency={currency}
            aria-expanded={pickAccount}
            aria-label={t('account.change', { name: account?.name ?? '' })}
            disabled={lines.length > 0}
            onClick={() => setPanel((p) => (p === 'account' ? null : 'account'))}
          />
          <Chip icon={Target} aria-expanded={panel === 'control'} onClick={() => setPanel((p) => (p === 'control' ? null : 'control'))}>
            {control.status === 'invalid' ? t('batch.controlBad') : controlMinor === null ? t('batch.controlShort') : t('batch.controlValue', { amount: money(controlMinor) })}
          </Chip>
          {category === undefined
            ? null
            : topCats.map((o) => (
              <Chip
                key={o.id}
                data-category=""
                mark={<CategoryMark category={o} size="sm" />}
                selected={selectedCat === o.id}
                onClick={() =>
                  setValues((v) => {
                    const next = { ...v };
                    if (selectedCat === o.id) delete next[category.id];
                    else next[category.id] = { type: 'list', optionId: o.id };
                    return next;
                  })
                }
              >
                {o.label}
              </Chip>
            ))}
        </div>
        {pickAccount ? (
          <div className="cap-panel">
            <AccountPicker
              accounts={accounts}
              value={accountId}
              layout="inline"
              label={t('account.label')}
              onChange={(id) => {
                setAccountId(id);
                setPanel(null);
                setFocusSignal((n) => n + 1);
              }}
            />
          </div>
        ) : null}
        {panel === 'control' ? (
          <div className="cap-panel">
            <FieldGroup>
              <Field label={t('batch.control')} lead {...(control.status === 'invalid' ? { error: t('amount.invalid') } : {})}>
                <Input
                  className="num"
                  inputMode="decimal"
                  prefix={currency.symbol ?? currency.code}
                  autoComplete="off"
                  enterKeyHint="done"
                  autoFocus
                  value={controlText}
                  onChange={(e) => {
                    setControlText(e.currentTarget.value);
                    setSaveError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    setPanel(null);
                    setFocusSignal((n) => n + 1);
                  }}
                />
              </Field>
            </FieldGroup>
            <Button variant="secondary" onClick={() => { setPanel(null); setFocusSignal((n) => n + 1); }}>
              {t('done')}
            </Button>
          </div>
        ) : null}
        {editing === null ? null : (
          <Button
            variant="danger"
            onClick={() => {
              forget(lines[editing]?.id);
              setLines((l) => removeLine(l, editing));
              setEditing(null);
              setExpr('');
              setDescription('');
            }}
          >
            {t('burst.remove')}
          </Button>
        )}
      </AmountEntry>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t('grid.confirmTitle')}
        description={diff === null ? '' : t('grid.confirmMismatch', { amount: money(Math.abs(diff)) })}
        confirmLabel={t('burst.closeAnyway')}
        confirmLoading={save.isPending}
        onConfirm={() => void close()}
      />
    </div>
  );
}
