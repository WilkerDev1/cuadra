import { forwardRef, useId, useImperativeHandle, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Delete } from 'lucide-react';
import type { Currency, Minor, TxKind } from '../../core/types';
import { useT } from '../../i18n';
import { getLocale } from '../../i18n/format';
import { haptic } from '../haptics';
import { cx } from '../lib';
import { AmountText } from './AmountText';
import { appendKey, evaluateExpression, formatExpression, localeSeparators, sanitizePastedAmount, type KeypadKey } from './amountLogic';
import { pastedAmountExpr } from './typedAmount';
import { KIND_TONE } from './Marks';

export interface AmountKeypadHandle {
  /** Enfoca el campo real (teclado físico y lector de pantalla). */
  focus: () => void;
  /** Vacía la expresión. */
  clear: () => void;
}

export interface AmountKeypadProps {
  /** `amount` Nuevo movimiento; `opening` saldos iniciales (sin «+ otro»). */
  variant?: 'amount' | 'opening';
  /** Decide el signo y su color. Sin él, un monto sin dirección (un cobro, un saldo). */
  kind?: TxKind;
  currency: Currency;
  locale?: string;
  /** Expresión canónica (`1500+350`). Controlada si se pasa. */
  expression?: string;
  onExpressionChange?: (expression: string, result: Minor | null) => void;
  /** `expression` es una propuesta (lo que falta por cobrar): la primera cifra la sustituye y borrar la quita entera. */
  proposed?: boolean;
  /** Guardar con el monto resultante (> 0). */
  onSubmit: (minor: Minor) => void;
  /** «Anotar y otro»: guarda y deja la hoja abierta. Si falta, no aparece. */
  onAnother?: (minor: Minor) => void;
  /** Texto del botón principal; por defecto «Anotar salida»/«Anotar entrada»/«Transferir». */
  submitLabel?: string;
  /** El botón no es el que guarda, solo suma una más: sin el lima. */
  adding?: boolean;
  /** Mostrar el visor de monto encima de las teclas (por defecto sí). */
  showDisplay?: boolean;
  /** A la izquierda del visor: otra forma de empezar, lo que ya va anotado en esta tanda. */
  beside?: ReactNode;
  /** En el sitio de «Anotar y otro»: volver a las teclas mientras un panel ocupa su hueco. */
  aside?: ReactNode;
  /** Contenido entre el visor y las teclas (concepto, chips de contexto…). */
  children?: ReactNode;
  /** Usar el teclado del sistema (`inputmode="decimal"`) en lugar del propio (Ajustes, accesibilidad). */
  systemKeyboard?: boolean;
  /**
   * Oculta las teclas (el campo sigue): `collapse` las quita del flujo (un panel ocupa su sitio); `reserve` las deja
   * invisibles conservando su alto (sin saltos al alternar).
   */
  hideKeys?: 'collapse' | 'reserve';
  /** Guardando: bloquea el envío. */
  busy?: boolean;
  /** Etiqueta del campo para lectores de pantalla. */
  label?: string;
}

type KeyDef = { key: KeypadKey; text: ReactNode; aria: string; kind?: 'op' | 'del' };

/** Teclado numérico propio 4×4 con aritmética (+ − ×), campo real `inputmode="none"` y respuesta táctil. */
export const AmountKeypad = forwardRef<AmountKeypadHandle, AmountKeypadProps>(function AmountKeypad(
  {
    variant = 'amount',
    kind,
    currency,
    locale,
    expression,
    onExpressionChange,
    proposed = false,
    onSubmit,
    onAnother,
    submitLabel,
    adding = false,
    showDisplay = true,
    beside,
    aside,
    children,
    systemKeyboard = false,
    hideKeys,
    busy = false,
    label,
  },
  ref,
) {
  const t = useT();
  const loc = locale ?? getLocale();
  const digits = currency.minorDigits;
  const { decimal } = localeSeparators(loc);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const hintId = useId();
  const msgId = useId();
  const [inner, setInner] = useState('');
  /** El campo oculto es de texto y siempre cumple :focus-visible; el anillo solo se dibuja si la última interacción fue de teclado. */
  const [byKeyboard, setByKeyboard] = useState(() => typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches);
  const expr = expression ?? inner;
  const [shake, setShake] = useState(0);
  const [zeroMsg, setZeroMsg] = useState(false);
  const holdTimer = useRef<number | undefined>(undefined);
  const pointerFired = useRef(false);

  const result = evaluateExpression(expr, digits);
  /** Con una expresión inválida (negativa, enorme) no hay monto: nunca se guarda ni se muestra el último resultado válido. */
  const failure = result.ok ? null : result.reason;
  const minor = result.ok ? result.minor : 0;

  const update = (next: string) => {
    if (expression === undefined) setInner(next);
    const r = evaluateExpression(next, digits);
    onExpressionChange?.(next, r.ok ? r.minor : null);
    if (zeroMsg) setZeroMsg(false);
  };
  const press = (key: KeypadKey) => {
    const over = proposed && !['+', '-', '*'].includes(key);
    update(over && key === 'backspace' ? '' : appendKey(over ? '' : expr, key, digits));
  };
  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus(), clear: () => update('') }));

  const submit = (another: boolean) => {
    if (busy) return;
    if (failure !== null || minor <= 0) {
      setShake((n) => n + 1);
      setZeroMsg(true);
      haptic('warn');
      inputRef.current?.focus();
      return;
    }
    if (another) onAnother?.(minor);
    else onSubmit(minor);
  };

  const onPhysicalKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (systemKeyboard) {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit(e.ctrlKey && e.shiftKey);
      }
      return;
    }
    const map: Record<string, KeypadKey> = { '+': '+', '-': '-', '*': '*', x: '*', X: '*', Backspace: 'backspace', Delete: 'clear', Escape: 'clear' };
    let k: KeypadKey | undefined = map[e.key];
    if (/^[0-9]$/.test(e.key)) k = e.key as KeypadKey;
    if (e.key === decimal || e.key === '.' || e.key === ',') k = '.';
    if (e.key === 'Enter') {
      e.preventDefault();
      submit(e.ctrlKey && e.shiftKey);
      return;
    }
    if (k === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (k === 'clear' && expr === '') return;
    press(k);
  };

  const keyDown = (key: KeypadKey) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault(); // conserva el foco en el campo real
    pointerFired.current = true;
    haptic('key');
    press(key);
    // Las teclas son del monto: si se estaba escribiendo otra cosa, el teclado del sistema se va.
    if (document.activeElement instanceof HTMLInputElement && document.activeElement !== inputRef.current) inputRef.current?.focus({ preventScroll: true });
    if (key === 'backspace') {
      holdTimer.current = window.setTimeout(() => {
        haptic('hold');
        update('');
      }, 500);
    }
  };
  const keyUp = () => window.clearTimeout(holdTimer.current);
  const keyClick = (key: KeypadKey) => () => {
    // Activación por teclado/lector (Enter/Espacio sobre la tecla) sin doble pulsación tras pointerdown.
    if (pointerFired.current) {
      pointerFired.current = false;
      return;
    }
    haptic('key');
    press(key);
  };

  const keys: KeyDef[] = [
    { key: '7', text: '7', aria: t('ui.keypad.key.7') },
    { key: '8', text: '8', aria: t('ui.keypad.key.8') },
    { key: '9', text: '9', aria: t('ui.keypad.key.9') },
    { key: 'backspace', text: <Delete aria-hidden="true" />, aria: t('ui.keypad.key.backspace'), kind: 'del' },
    { key: '4', text: '4', aria: t('ui.keypad.key.4') },
    { key: '5', text: '5', aria: t('ui.keypad.key.5') },
    { key: '6', text: '6', aria: t('ui.keypad.key.6') },
    { key: '*', text: '×', aria: t('ui.keypad.key.times'), kind: 'op' },
    { key: '1', text: '1', aria: t('ui.keypad.key.1') },
    { key: '2', text: '2', aria: t('ui.keypad.key.2') },
    { key: '3', text: '3', aria: t('ui.keypad.key.3') },
    { key: '+', text: '+', aria: t('ui.keypad.key.plus'), kind: 'op' },
    { key: '00', text: '00', aria: t('ui.keypad.key.00') },
    { key: '0', text: '0', aria: t('ui.keypad.key.0') },
    { key: '.', text: decimal, aria: t('ui.keypad.key.dot') },
    { key: '-', text: '−', aria: t('ui.keypad.key.minus'), kind: 'op' },
  ];
  const label2 = submitLabel ?? t(`ui.keypad.submit.${kind ?? 'expense'}`);
  const showAnother = variant === 'amount' && onAnother !== undefined;
  const msgText = failure === 'negative' || failure === 'too_large' ? t(`ui.keypad.error.${failure}`) : zeroMsg ? t(failure === 'invalid' ? 'ui.keypad.error.invalid' : 'ui.keypad.zero') : '';
  const hasOps = /[+\-*]/.test(expr);

  return (
    <div
      className={cx('ui-keypad', `ui-keypad--${variant}`, kind !== undefined && `ui-keypad--${kind}`)}
      style={{ '--kind-tone': KIND_TONE[kind ?? 'opening'] } as CSSProperties}
      data-kbd={byKeyboard || undefined}
      onKeyDownCapture={() => setByKeyboard(true)}
      onPointerDownCapture={() => setByKeyboard(false)}
    >
      {showDisplay ? (
        <div className="ui-keypad__display" data-empty={expr === '' || undefined}>
          {beside === undefined || beside === null ? null : <div className="ui-keypad__beside">{beside}</div>}
          <output className="ui-keypad__out" role="status" aria-live="polite" htmlFor={inputId}>
            <span className="ui-keypad__expr num" aria-hidden={!hasOps}>
              {hasOps ? formatExpression(expr, loc) : ' '}
            </span>
            <span key={shake} className={cx('ui-keypad__value', shake > 0 && 'is-shaking')}>
              <AmountText minor={minor} {...(kind === undefined || kind === 'opening' ? { neutral: true } : { kind })} size="hero" reveal highlight={minor > 0} currency={currency} locale={loc} />
            </span>
            <span id={msgId} className="ui-keypad__msg" data-visible={msgText !== '' || undefined}>
              {msgText}
            </span>
          </output>
        </div>
      ) : null}
      <input
        ref={inputRef}
        id={inputId}
        className={cx('ui-keypad__input', systemKeyboard && 'is-visible')}
        inputMode={systemKeyboard ? 'decimal' : 'none'}
        enterKeyHint="done"
        autoComplete="off"
        aria-label={label ?? t('ui.keypad.amount')}
        aria-describedby={`${hintId} ${msgId}`}
        aria-invalid={msgText !== '' || undefined}
        value={systemKeyboard ? formatExpression(expr, loc) : expr}
        onChange={(e) => {
          if (systemKeyboard) update(sanitizePastedAmount(e.currentTarget.value, loc, digits));
        }}
        onKeyDown={onPhysicalKey}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text');
          // Un archivo copiado no es un monto: que lo coja quien sepa, sin vaciar lo escrito.
          if (text === '' && e.clipboardData.files.length > 0) return;
          e.preventDefault();
          update(pastedAmountExpr(text, loc, digits));
        }}
      />
      <span id={hintId} className="visually-hidden">
        {t('ui.keypad.hint')}
      </span>
      {children}
      {systemKeyboard ? null : (
        <div
          className={cx('ui-keypad__keys', hideKeys === 'reserve' && 'ui-keypad__keys--reserve')}
          role="group"
          aria-label={t('ui.keypad.amount')}
          hidden={hideKeys === 'collapse'}
        >
          {keys.map((k) => (
            <button
              key={k.key}
              type="button"
              className={cx('ui-key', k.kind === 'op' && 'ui-key--op', k.kind === 'del' && 'ui-key--del')}
              aria-label={k.aria}
              title={k.kind === 'del' ? t('ui.keypad.key.backspaceHint') : undefined}
              tabIndex={-1}
              onPointerDown={keyDown(k.key)}
              onPointerUp={keyUp}
              onPointerLeave={keyUp}
              onPointerCancel={keyUp}
              onClick={keyClick(k.key)}
              onContextMenu={(e) => e.preventDefault()}
            >
              {k.text}
            </button>
          ))}
        </div>
      )}
      <div className={cx('ui-keypad__actions', !showAnother && aside === undefined && 'is-single')}>
        {aside ??
          (showAnother ? (
            <button type="button" className="ui-btn ui-btn--secondary ui-btn--key" onClick={() => submit(true)} disabled={busy}>
              <span className="ui-btn__label">{t('ui.keypad.another')}</span>
            </button>
          ) : null)}
        <button type="button" className={cx('ui-btn ui-btn--key', adding ? 'ui-btn--filled' : 'ui-btn--primary')} onClick={() => submit(false)} disabled={busy} aria-busy={busy || undefined}>
          <span className="ui-btn__label">{label2}</span>
        </button>
      </div>
    </div>
  );
});
