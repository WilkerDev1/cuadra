// Monto + acciones de guardar, en sus dos formas (DESIGN §10.6): teclado propio en móvil (AmountKeypad, con el
// resto del formulario entre el visor y las teclas) y, en escritorio, un campo de texto con el MISMO parser.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Minor } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { AmountKeypad, AmountText, Button, Field, FieldGroup, FieldNote, Input, SheetSave, formatExpression, type AmountKeypadHandle } from '../../../ui';
import { useCurrency } from '../hooks';
import { parseAmountText } from '../logic/amount';
import { useToastBelow } from './useToastBelow';

export type AmountKind = 'income' | 'expense' | 'transfer' | 'opening';

export interface AmountEntryProps {
  keypad: boolean;
  kind: AmountKind;
  expr: string;
  onExprChange: (expr: string, minor: Minor | null) => void;
  onSubmit: (minor: Minor) => void;
  /** «Anotar y otro». Sin él no aparece. */
  onAnother?: (minor: Minor) => void;
  submitLabel: string;
  anotherLabel?: string;
  busy?: boolean;
  /** Teclado: quita las teclas para poner un panel en su sitio (lista de cuentas, fecha, más campos). */
  hideKeys?: boolean;
  /**
   * Teclado: oculta las teclas sin quitarles el sitio mientras se escribe el concepto con el teclado del sistema.
   * No cambia el layout al salir del campo: el toque que sigue (p. ej. «Añadir línea») cae donde se ve.
   */
  dimKeys?: boolean;
  /** Teclado: en el sitio de «Anotar y otro» mientras un panel ocupa el de las teclas. */
  aside?: ReactNode;
  /** Junto al monto: en el teléfono, lo que ya va anotado; en escritorio, una acción sobre el formulario entero. */
  beside?: ReactNode;
  /** Error de guardado en línea (no en un toast). */
  error?: ReactNode;
  /** Escritorio: los campos que van en el mismo bloque que el monto. */
  fields?: ReactNode;
  /** Lo que sigue al monto: en el teléfono, entre el visor y las teclas. */
  children?: ReactNode;
  /** Monto por encima del formulario en escritorio: se enfoca al abrir (el teclado físico va directo aquí). */
  autoFocus?: boolean;
  /** Pide enfocar el monto (tras «Guardar y otro»). Cambia el número para volver a enfocar. */
  focusSignal?: number;
}

export function AmountEntry(props: AmountEntryProps) {
  return props.keypad ? <KeypadEntry {...props} /> : <FieldEntry {...props} />;
}

function KeypadEntry({ kind, expr, onExprChange, onSubmit, onAnother, submitLabel, busy, hideKeys, dimKeys, aside, beside, error, children, focusSignal }: AmountEntryProps) {
  const currency = useCurrency();
  const ref = useRef<AmountKeypadHandle>(null);
  const box = useRef<HTMLDivElement>(null);
  useToastBelow(box, '.ui-keypad__display');
  useEffect(() => {
    if (focusSignal !== undefined && focusSignal > 0) ref.current?.focus();
  }, [focusSignal]);
  return (
    <div className="cap-amount" ref={box}>
      <AmountKeypad
        ref={ref}
        kind={kind}
        currency={currency}
        expression={expr}
        onExpressionChange={onExprChange}
        onSubmit={onSubmit}
        {...(onAnother === undefined ? {} : { onAnother })}
        submitLabel={submitLabel}
        busy={busy === true}
        aside={aside}
        beside={beside}
        {...(hideKeys === true ? { hideKeys: 'collapse' as const } : dimKeys === true ? { hideKeys: 'reserve' as const } : {})}
      >
        {error === undefined || error === null ? null : (
          <FieldNote>{error}</FieldNote>
        )}
        {children}
      </AmountKeypad>
    </div>
  );
}

function FieldEntry({ expr, onExprChange, onSubmit, onAnother, submitLabel, anotherLabel, busy, beside, error, fields, children, autoFocus, focusSignal }: AmountEntryProps) {
  const t = useT('capture');
  const currency = useCurrency();
  const locale = getLocale();
  const inputRef = useRef<HTMLInputElement>(null);
  // El texto se guarda tal cual se escribe; la expresión canónica la decide el parser.
  const [text, setText] = useState(() => (expr === '' ? '' : formatExpression(expr, locale)));
  const [touched, setTouched] = useState(false);
  const [zero, setZero] = useState(false);
  const parsed = parseAmountText(text, locale, currency.minorDigits);
  const minor = parsed.status === 'ok' ? parsed.minor : null;

  // Si el formulario vacía o fija el monto desde fuera (Guardar y otro, duplicar), el campo lo refleja.
  const lastExpr = useRef(expr);
  useEffect(() => {
    if (expr !== lastExpr.current && expr !== parsed.expr) {
      setText(expr === '' ? '' : formatExpression(expr, locale));
      setTouched(false);
    }
    lastExpr.current = expr;
  }, [expr, locale, parsed.expr]);
  useEffect(() => {
    if (autoFocus === true) inputRef.current?.focus();
  }, [autoFocus]);
  useEffect(() => {
    if (focusSignal !== undefined && focusSignal > 0) inputRef.current?.focus();
  }, [focusSignal]);

  const submit = (another: boolean) => {
    if (busy === true) return;
    if (minor === null || minor <= 0) {
      setTouched(true);
      setZero(true);
      inputRef.current?.focus();
      return;
    }
    if (another) onAnother?.(minor);
    else onSubmit(minor);
  };
  const onKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    submit(e.shiftKey && onAnother !== undefined);
  };

  const invalid = touched && (parsed.status === 'invalid' || zero);
  const message = parsed.status === 'invalid' ? t('amount.invalid') : t('amount.zero');
  // Un formulario de verdad: Enter en cualquier campo de una línea guarda, como el botón.
  return (
    <form
      className="cap-form"
      noValidate
      onKeyDown={onKey}
      onSubmit={(e) => {
        e.preventDefault();
        submit(false);
      }}
    >
      <FieldGroup>
        <Field label={t('amount.label')} lead aside={beside} {...(invalid ? { error: message } : {})}>
          <Input
            ref={inputRef}
            className="num"
            // El panel tarda un fotograma en verse: así el marco sabe que el foco empieza aquí y no en su título.
            {...(autoFocus === true ? { 'data-autofocus': '' } : {})}
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            prefix={currency.symbol ?? currency.code}
            value={text}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setText(v);
              setZero(false);
              const p = parseAmountText(v, locale, currency.minorDigits);
              onExprChange(p.expr, p.status === 'ok' ? p.minor : null);
            }}
            onBlur={() => setTouched(text.trim() !== '')}
          />
          {/* La cuenta, solo si hay alguna que hacer: el monto ya se lee en su campo. */}
          <output className="cap-form__result" aria-live="polite">
            {parsed.status === 'ok' && parsed.hasOps ? (
              <>
                {formatExpression(parsed.expr, locale)} = <AmountText reveal minor={parsed.minor} neutral currency={currency} />
              </>
            ) : null}
          </output>
        </Field>
        {fields}
      </FieldGroup>
      {children}
      {error === undefined || error === null ? null : (
        <FieldNote>{error}</FieldNote>
      )}
      <SheetSave>
        <div className="cap-form__actions">
          {onAnother === undefined ? null : (
            <Button variant="secondary" size="lg" onClick={() => submit(true)} disabled={busy === true} aria-keyshortcuts="Control+Shift+Enter" title={t('keys.saveAnother')}>
              {anotherLabel ?? t('saveAnother')}
            </Button>
          )}
          <Button type="submit" variant="primary" size="lg" loading={busy === true} aria-keyshortcuts="Control+Enter" title={t('keys.save')}>
            {submitLabel}
          </Button>
        </div>
      </SheetSave>
    </form>
  );
}
