import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import type { Currency, Minor, TxKind } from '../../core/types';
import { useT } from '../../i18n';
import { getLocale } from '../../i18n/format';
import { cx, prefersReducedMotion } from '../lib';
import { isStill } from '../motion';
import { amountParts, rollBetween, type AmountNotation, type Roll } from './amountLogic';
import { MASK, useAmountsHidden } from './hidden';
import { spokenMoney } from './spoken';

export const DEFAULT_CURRENCY: Currency = { code: 'DOP', minorDigits: 2, symbol: 'RD$' };

export type AmountSize = 'hero' | 'l' | 'm' | 'row' | 'table';

export interface AmountTextProps {
  /** Entero en unidad menor. Con `kind` llega positivo; sin `kind` es un saldo con signo. */
  minor: Minor;
  currency?: Currency;
  locale?: string;
  /** `hero` protagonista (usa `HeroAmount`), `l` saldo de una cuenta, `m` totales y fichas, `row` filas, `table` tablas. */
  size?: AmountSize;
  /** `sign` (móvil y listas), `parens` (tablas e informes: negativos entre paréntesis), `columns` (Entra/Sale sin signo). */
  notation?: 'sign' | 'parens' | 'columns';
  /** Tipo del movimiento: decide signo, glifo y color. */
  kind?: TxKind;
  /** Tachado; sigue visible y no suma. */
  voided?: boolean;
  /** Trazo de resaltador bajo la cifra. Solo una instancia por pantalla. Se traza al llegar; si la cifra cambia, se queda quieto. */
  highlight?: boolean;
  /** De qué habla la cifra (el periodo). Al cambiar, el resaltador se vuelve a trazar. */
  highlightKey?: string;
  /** Al cambiar, las cifras que cambian ruedan hasta la nueva. Con movimiento reducido, la nueva se funde. */
  animate?: boolean;
  /** Sobre la pieza bosque. */
  onForest?: boolean;
  /** Sin color de tipo (p. ej. totales neutros). */
  neutral?: boolean;
  /** Mostrar el símbolo de moneda (por defecto sí; tablas con la moneda en la cabecera: no). */
  symbol?: boolean;
  /** Lo acaba de escribir quien mira: «Esconder montos» no lo tapa. */
  reveal?: boolean;
  /** Lectura completa para lectores de pantalla; por defecto se genera en palabras. */
  label?: string;
  className?: string;
  /** Raya bajo la cifra: `single` subtotal, `double` total . */
  rule?: 'none' | 'single' | 'double';
}

let highlightCount = 0;

/** Lo que tarda en rodar la última cifra después de la primera, con margen. */
const ROLL_TAIL_MS = 250;

/** Mientras dura el cambio: qué cifras ruedan, o `fade` si la persona pidió menos movimiento. Después, null. */
function useChange(text: string, enabled: boolean): Roll | 'fade' | null {
  const [change, setChange] = useState<Roll | 'fade' | null>(null);
  const last = useRef(text);
  // Antes de pintar: el número nuevo no llega a verse quieto un instante para después volver atrás y rodar.
  useLayoutEffect(() => {
    const before = last.current;
    last.current = text;
    if (before === text) return;
    if (!enabled || isStill()) setChange(null);
    else if (prefersReducedMotion()) setChange('fade');
    else setChange((now) => rollBetween(before, text, now instanceof Map ? now : null));
  }, [text, enabled]);
  useEffect(() => {
    if (change === null) return;
    const token = change === 'fade' ? '--dur-fade' : '--dur-count';
    const ms = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(token)) || 700;
    const id = window.setTimeout(() => setChange(null), ms + ROLL_TAIL_MS);
    return () => window.clearTimeout(id);
  }, [change]);
  return change;
}

/** Cada cifra que cambia es una columna del 0 al 9 que rueda hasta su sitio; las demás no se tocan. */
function rolling(text: string, roll: Roll, after = 0): ReactNode {
  return [...text].map((ch, i) => {
    const place = after + text.length - i;
    const from = roll.get(place);
    if (from === undefined) return ch;
    if (!/\d/.test(ch)) {
      return (
        <span key={place} className="ui-roll-sep" style={{ '--i': i } as CSSProperties}>
          {ch}
        </span>
      );
    }
    return (
      <span key={place} className="ui-roll" style={{ '--from': from, '--to': Number(ch), '--i': i } as CSSProperties}>
        {ch}
      </span>
    );
  });
}

/** Toda cifra de dinero de la app: signo antes que color, tabular, nunca truncada, leída en palabras. */
export function AmountText({
  minor,
  currency = DEFAULT_CURRENCY,
  locale,
  size = 'row',
  notation = 'sign',
  kind,
  voided = false,
  highlight = false,
  highlightKey,
  animate = false,
  onForest = false,
  neutral = false,
  symbol = true,
  reveal = false,
  label,
  className,
  rule = 'none',
}: AmountTextProps) {
  const t = useT();
  const loc = locale ?? getLocale();
  const mode: AmountNotation = notation === 'columns' ? 'plain' : notation;
  const hidden = useAmountsHidden() && !reveal;
  const real = amountParts(minor, { locale: loc, currency, kind, notation: mode, symbol });
  // Tapado no deja pistas: ni signo, ni color, ni cuántas cifras tiene.
  const parts = hidden ? { ...real, sign: '', integer: MASK, decimal: '', fraction: '', parens: false, chars: MASK.length } : real;
  const change = useChange(parts.integer + parts.fraction, animate && !hidden);
  const roll = change === 'fade' ? null : change;
  const integer = roll === null ? parts.integer : rolling(parts.integer, roll, parts.fraction.length);
  const fraction = roll === null ? parts.fraction : rolling(parts.fraction, roll);

  useEffect(() => {
    if (!highlight) return;
    highlightCount += 1;
    if (import.meta.env.DEV && highlightCount > 1) {
      console.warn('[ui] Más de un AmountText con highlight en pantalla: el resaltador va una sola vez (DESIGN §9).');
    }
    return () => {
      highlightCount -= 1;
    };
  }, [highlight]);

  const tone = neutral || hidden
    ? 'neutral'
    : kind === 'income'
      ? 'in'
      : kind === 'expense'
        ? 'out'
        : kind === 'transfer'
          ? 'xfer'
          : kind === 'opening'
            ? 'opening'
            : minor < 0
              ? 'out'
              : 'neutral';

  const spoken = spokenMoney(kind === undefined ? minor : Math.abs(minor), currency);
  const aria = hidden
    ? t('ui.amountHidden')
    : label ??
    (() => {
      const base = kind === undefined ? spoken : t(`ui.spoken.${kind}`, { amount: spoken });
      return voided ? t('ui.spoken.voided', { amount: base }) : base;
    })();

  const anatomy = size === 'hero' || size === 'l';
  return (
    <span
      className={cx(
        'ui-amount',
        `ui-amount--${size}`,
        `ui-amount--${tone}`,
        voided && 'ui-amount--voided',
        highlight && 'ui-amount--hl',
        onForest && 'ui-amount--forest',
        rule !== 'none' && `ui-amount--rule-${rule}`,
        className,
      )}
      style={{ '--chars': parts.chars, '--sym': parts.symbol.length } as CSSProperties}
      role="img"
      aria-label={aria}
      data-amount=""
    >
      <span className="ui-amount__figure" aria-hidden="true" key={highlightKey} data-fresh={change === 'fade' || undefined}>
        {kind === 'transfer' && notation === 'sign' && !hidden ? <ArrowLeftRight className="ui-amount__glyph" /> : null}
        {parts.parens ? <span className="ui-amount__paren">(</span> : null}
        {parts.sign === '' ? null : <span className="ui-amount__sign">{parts.sign}</span>}
        {parts.symbol === '' ? null : <span className="ui-amount__symbol">{parts.symbol}</span>}
        <span className="ui-amount__int">{integer}</span>
        {parts.fraction === '' ? null : (
          <span className={cx('ui-amount__frac', anatomy && 'ui-amount__frac--sup')}>
            {parts.decimal}
            {fraction}
          </span>
        )}
        {parts.parens ? <span className="ui-amount__paren">)</span> : null}
      </span>
    </span>
  );
}
