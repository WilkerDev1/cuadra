import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import type { Currency, Minor, TxKind } from '../../core/types';
import { useT } from '../../i18n';
import { getLocale } from '../../i18n/format';
import { cx, prefersReducedMotion } from '../lib';
import { amountParts, type AmountNotation } from './amountLogic';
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
  /** Trazo de resaltador bajo la cifra. Solo una instancia por pantalla. */
  highlight?: boolean;
  /** Al cambiar, las cifras que cambian ruedan hasta la nueva. */
  animate?: boolean;
  /** Sobre la pieza bosque. */
  onForest?: boolean;
  /** Sin color de tipo (p. ej. totales neutros). */
  neutral?: boolean;
  /** Mostrar el símbolo de moneda (por defecto sí; tablas con la moneda en la cabecera: no). */
  symbol?: boolean;
  /** Lectura completa para lectores de pantalla; por defecto se genera en palabras. */
  label?: string;
  className?: string;
  /** Raya bajo la cifra: `single` subtotal, `double` total . */
  rule?: 'none' | 'single' | 'double';
}

let highlightCount = 0;

const DIGIT = /\d/;

/** Mientras dura el giro, el texto anterior; después, null. */
function usePrevious(text: string, enabled: boolean): string | null {
  const [from, setFrom] = useState<string | null>(null);
  const last = useRef(text);
  useEffect(() => {
    const before = last.current;
    last.current = text;
    if (!enabled || before === text || prefersReducedMotion()) return;
    setFrom(before);
    const ms = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur-count')) || 700;
    const id = window.setTimeout(() => setFrom(null), ms + 250);
    return () => window.clearTimeout(id);
  }, [text, enabled]);
  return from;
}

/** Cada cifra que cambia es una columna del 0 al 9 que rueda hasta su sitio; las demás no se tocan. */
function rolling(text: string, from: string): ReactNode {
  return [...text].map((ch, i) => {
    // Se comparan por la derecha: las unidades con las unidades.
    const place = text.length - i;
    const old = from[from.length - place];
    if (!DIGIT.test(ch) || old === ch) return ch;
    const start = old !== undefined && DIGIT.test(old) ? Number(old) : 0;
    return (
      <span key={`${place}`} className="ui-roll" style={{ '--from': start, '--to': Number(ch), '--i': i } as CSSProperties}>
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
  animate = false,
  onForest = false,
  neutral = false,
  symbol = true,
  label,
  className,
  rule = 'none',
}: AmountTextProps) {
  const t = useT();
  const loc = locale ?? getLocale();
  const mode: AmountNotation = notation === 'columns' ? 'plain' : notation;
  const parts = amountParts(minor, { locale: loc, currency, kind, notation: mode, symbol });
  const before = usePrevious(parts.integer + parts.fraction, animate);
  const integer = before === null ? parts.integer : rolling(parts.integer, before.slice(0, before.length - parts.fraction.length));
  const fraction = before === null ? parts.fraction : rolling(parts.fraction, before.slice(before.length - parts.fraction.length));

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

  const tone = neutral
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
  const aria =
    label ??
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
      <span className="ui-amount__figure" aria-hidden="true" key={highlight ? minor : undefined}>
        {kind === 'transfer' && notation === 'sign' ? <ArrowLeftRight className="ui-amount__glyph" /> : null}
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
