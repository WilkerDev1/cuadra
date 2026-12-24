// Entrada de texto de «Anotar» (PLAN-0.2 §4): se escribe o se pega, y el formulario se rellena. Queda el mismo texto con
// cada trozo entendido convertido en botón: tocarlo lleva al control para corregirlo. Nunca guarda. Varias filas van a la
// revisión; una transferencia, a su formulario. En el teléfono escribir es un paso aparte, con la hoja entera.
import { CircleAlert, ClipboardCheck, Keyboard, Pencil, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useSheet } from '../../../app/registry/sheet';
import { useGo } from '../../../app/registry/navigation';
import type { Minor, QuickDraft } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Chip, Field, FieldAction, FieldGroup, IconButton, Textarea, cx } from '../../../ui';
import { useCurrency, useQuickReader, useSignedAmount } from '../hooks';
import { deliver } from '../logic/inbox';
import { destination, echo, unseen, type QuickPart, type Reading } from '../logic/quick';
import { AiPrompt } from './AiPrompt';

const ROUTE = { entry: 'nuevo', transfer: 'transferencia', review: 'captura' } as const;

export interface QuickTextProps {
  form: 'entry' | 'transfer';
  keypad: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Lo escrito sin leer, que no se pierde al volver a las teclas. */
  pending: RefObject<string>;
  /** Texto que ya llega puesto (compartido desde otra app): se lee al abrir. */
  incoming?: string | null;
  onIncomingRead?: () => void;
  /** Enfocar el campo al abrir (`?modo=texto`). */
  autoFocus?: boolean;
  /** Lo último leído y puesto en el formulario; `null` si no hay. */
  reading: Reading | null;
  onReading: (reading: Reading | null) => void;
  /** Nombre y valor actual de cada dato, tal como están en el formulario. */
  describe: (part: QuickPart) => { name: string; value: string };
  onPart: (part: QuickPart) => void;
  /** Teclado: los datos que ya se ven en su sitio. De lo leído solo se dice aparte lo que no se ve. */
  seen?: ((part: QuickPart) => boolean) | undefined;
  /** Monto actual del formulario: si ya hay, no se pregunta cuál es. */
  amountMinor: Minor | null;
  onAmount: (minor: Minor) => void;
}

export function QuickText({ form, keypad, open, onOpenChange, pending, incoming = null, onIncomingRead, autoFocus = false, reading, onReading, describe, onPart, seen, amountMinor, onAmount }: QuickTextProps) {
  const t = useT('capture');
  const ws = useWorkspaceId();
  const go = useGo();
  const { setDirty } = useSheet();
  const readText = useQuickReader();
  const [text, setText] = useState(() => incoming ?? (pending.current === '' ? (reading?.result.text ?? '') : pending.current));
  const [editing, setEditing] = useState(reading === null || open);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const pasted = useRef(false);
  const turn = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const focusResult = useRef(false);

  const read = useCallback(
    async (value: string) => {
      if (value.trim() === '') return;
      const mine = (turn.current += 1);
      setBusy(true);
      setProblem(null);
      try {
        const r = await readText(value);
        if (mine !== turn.current) return;
        const to = destination(r.result, form);
        if (to === null) setProblem(r.result.ignored.some((i) => i.reason === 'declined') ? 'text.declined' : 'text.none');
        else if (to === 'stay') {
          pending.current = '';
          focusResult.current = true;
          setEditing(false);
          onReading(r);
          onOpenChange(false);
        } else {
          deliver({ workspaceId: ws, to, reading: r });
          setDirty(false);
          go(`/e/${ws}/${ROUTE[to]}`, { replace: true });
        }
      } catch {
        if (mine === turn.current) setProblem('text.failed');
      } finally {
        if (mine === turn.current) setBusy(false);
      }
    },
    [form, go, onOpenChange, onReading, pending, readText, setDirty, ws],
  );

  // Lo compartido se lee solo, una vez. El texto queda en el campo aunque no se entienda.
  const latest = useRef({ read, onIncomingRead });
  latest.current = { read, onIncomingRead };
  useEffect(() => {
    if (incoming === null) return;
    void latest.current.read(incoming).then(() => latest.current.onIncomingRead?.());
  }, [incoming]);
  useEffect(() => () => void (turn.current += 1), []);

  const writing = editing && open;
  useEffect(() => {
    if (writing && incoming === null) input.current?.focus();
  }, [writing, incoming]);
  // Tras leer, el foco va a lo entendido y no a un campo: un Enter de más no debe guardar nada.
  useEffect(() => {
    if (editing || !focusResult.current) return;
    focusResult.current = false;
    result.current?.focus();
  }, [editing, reading]);

  // En el teléfono lo entendido sale en otro paso: el foco del campo se fue con él.
  useEffect(() => {
    if (keypad && !editing && document.activeElement === document.body) result.current?.focus({ preventScroll: true });
  }, []);

  const edit = () => {
    setEditing(true);
    onOpenChange(true);
    requestAnimationFrame(() => input.current?.focus());
  };
  const remove = () => {
    pending.current = '';
    setText('');
    setEditing(true);
    setProblem(null);
    onReading(null);
    onOpenChange(false);
  };

  if (!editing && reading !== null && reading.result.drafts[0] !== undefined) {
    const draft = reading.result.drafts[0];
    const understood = (
      <p className="visually-hidden" role="status">
        {t('text.understood', { list: partsOf(draft).map((p) => t('text.value', describe(p))).join(', ') })}
      </p>
    );
    // En el teléfono cada dato ya está en su hueco: repetir la frase solo quitaría sitio. Queda cómo volver a ella y qué mirar.
    if (keypad) {
      const doubtful = [...new Set(echo(reading.result.text, draft).flatMap((p) => (p.confidence === 'low' ? p.parts : [])))];
      return (
        <div className="cap-quick" role="group" aria-label={t('text.result')} ref={result} tabIndex={-1}>
          <div className="cap-read">
            <ClipboardCheck aria-hidden="true" />
            <span>{t('text.done')}</span>
            <Button variant="secondary" size="sm" aria-label={t('text.edit')} onClick={edit}>
              {t('text.editShort')}
            </Button>
            <IconButton label={t('text.remove')} icon={X} onClick={remove} />
          </div>
          {doubtful.length === 0 ? null : (
            <div className="cap-chips">
              {doubtful.map((p) => (
                <Chip key={p} icon={CircleAlert} className="cap-chip--warn" aria-label={t('text.markCheck', { text: describe(p).value, names: describe(p).name })} onClick={() => onPart(p)}>
                  {t('text.value', describe(p))}
                </Chip>
              ))}
            </div>
          )}
          <Usual draft={draft} describe={describe} onPart={onPart} seen={seen} />
          <Doubts draft={draft} form={form} amountMinor={amountMinor} onAmount={onAmount} />
          {understood}
        </div>
      );
    }
    return (
      <div className="cap-quick" role="group" aria-label={t('text.result')} ref={result} tabIndex={-1}>
        <div className="cap-quick__row">
          <p className="cap-quick__echo">
            {echo(reading.result.text, draft).map((p, i) => {
              const [first] = p.parts;
              if (first === undefined || p.text.trim() === '') return <span key={i}>{p.text}</span>;
              const check = p.confidence === 'low';
              return (
                <button
                  key={i}
                  type="button"
                  className={cx('cap-quick__mark', check && 'cap-quick__mark--check')}
                  aria-label={t(check ? 'text.markCheck' : 'text.mark', { text: p.text.trim(), names: p.parts.map((x) => describe(x).name).join(', ') })}
                  title={p.parts.map((x) => describe(x).name).join(', ')}
                  onClick={() => onPart(first)}
                >
                  {p.text}
                </button>
              );
            })}
          </p>
          <IconButton label={t('text.edit')} icon={Pencil} onClick={edit} />
          <IconButton label={t('text.remove')} icon={X} onClick={remove} />
        </div>
        <Usual draft={draft} describe={describe} onPart={onPart} />
        <Doubts draft={draft} form={form} amountMinor={amountMinor} onAmount={onAmount} />
        {understood}
      </div>
    );
  }

  if (!writing) return null;
  const cancel = () => {
    setEditing(reading === null);
    onOpenChange(false);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return; // ime-safe-enter-submit
    e.preventDefault();
    if (!e.repeat) void read(text);
  };
  const field = (
    <Field
      label={t('text.label')}
      help={t('text.help')}
      {...(problem === null ? {} : { error: t(problem) })}
      {...(keypad ? {} : { aside: <><AiPrompt compact /><FieldAction onClick={() => void read(text)} disabled={busy || text.trim() === ''}>{t('text.read')}</FieldAction></> })}
    >
      <Textarea
        ref={input}
        rows={keypad ? 5 : 2}
        value={text}
        placeholder={t('text.placeholder')}
        autoComplete="off"
        enterKeyHint="go"
        {...(autoFocus ? { 'data-autofocus': '' } : {})}
        onKeyDown={onKey}
        onPaste={() => {
          pasted.current = true;
        }}
        onChange={(e) => {
          const value = e.currentTarget.value;
          // Lo que se estuviera leyendo era el texto anterior.
          turn.current += 1;
          pending.current = value;
          setBusy(false);
          setText(value);
          setProblem(null);
          // Pegar ya es pedir que se lea; escribir espera a Enter o al botón.
          if (pasted.current) void read(value);
          pasted.current = false;
        }}
      />
    </Field>
  );
  if (!keypad) return <FieldGroup className="cap-quick">{field}</FieldGroup>;
  return (
    <div className="cap-text">
      <FieldGroup>{field}</FieldGroup>
      <AiPrompt />
      <div className="cap-text__actions ui-keypad__actions">
        <Button variant="secondary" className="ui-btn--key" icon={Keyboard} onClick={cancel}>
          {t('keys.back')}
        </Button>
        <Button variant="primary" className="ui-btn--key" onClick={() => void read(text)} loading={busy}>
          {t('text.read')}
        </Button>
      </div>
    </div>
  );
}

/** Todos los datos que puso la lectura, en el orden del formulario. */
function partsOf(d: QuickDraft): QuickPart[] {
  return [
    ...(d.kind === null ? [] : ['kind' as const]),
    ...(d.amountMinor === null ? [] : ['amount' as const]),
    ...(d.description === null ? [] : ['description' as const]),
    ...(d.accountId === null ? [] : ['account' as const]),
    ...(d.toAccountId === null ? [] : ['to_account' as const]),
    ...(d.date === null ? [] : ['date' as const]),
    ...Object.keys(d.values).map((id): QuickPart => `field:${id}`),
  ];
}

/** Lo que salió de la costumbre: sin un trozo del texto que tocar, va como chip. */
function Usual({ draft, describe, onPart, seen }: { draft: QuickDraft } & Pick<QuickTextProps, 'describe' | 'onPart' | 'seen'>) {
  const t = useT('capture');
  const shown = unseen(draft)
    .map((u) => ({ ...u, ...describe(u.part) }))
    .filter((u) => u.value !== '' && seen?.(u.part) !== true);
  if (shown.length === 0) return null;
  return (
    <div className="cap-chips">
      {shown.map((u) => (
        <Chip key={u.part} aria-label={t(u.source === 'history' ? 'text.usual' : 'text.markCheck', { name: u.name, value: u.value, text: u.value, names: u.name })} onClick={() => onPart(u.part)}>
          {t('text.value', { name: u.name, value: u.value })}
        </Chip>
      ))}
    </div>
  );
}

function Doubts({ draft, form, amountMinor, onAmount }: { draft: QuickDraft } & Pick<QuickTextProps, 'form' | 'amountMinor' | 'onAmount'>) {
  const t = useT('capture');
  const currency = useCurrency();
  const money = useSignedAmount();
  const noAmount = draft.amountMinor === null && amountMinor === null;
  const options = [...new Set(draft.amountOptions.map((o) => o.minor))];
  const lines = [
    noAmount && draft.doubts.includes('foreign_currency') ? t('text.foreign', { currency: currency.code }) : null,
    noAmount && !draft.doubts.includes('foreign_currency') && options.length === 0 ? t('text.noAmount') : null,
    draft.doubts.includes('several_dates') ? t('text.severalDates') : null,
    form === 'entry' && draft.kind === null ? t('text.noKind') : null,
    form === 'transfer' && (draft.accountId === null || draft.toAccountId === null) ? t('text.noAccounts') : null,
  ].filter((l) => l !== null);
  const ask = noAmount && options.length > 0;
  if (!ask && lines.length === 0) return null;
  return (
    <div className="cap-quick__doubts">
      {ask ? (
        <div className="cap-chips" role="group" aria-label={t('text.whichAmount')}>
          <span className="cap-label">{t('text.whichAmount')}</span>
          {options.slice(0, 5).map((m) => (
            <Chip key={m} onClick={() => onAmount(m)}>
              {money(m)}
            </Chip>
          ))}
        </div>
      ) : null}
      {lines.map((l) => (
        <p key={l} className="cap-quick__note" role="status">
          {l}
        </p>
      ))}
    </div>
  );
}
