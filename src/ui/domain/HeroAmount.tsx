import type { ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import type { Currency, Minor } from '../../core/types';
import { useT } from '../../i18n';
import { cx } from '../lib';
import { AmountText } from './AmountText';

export interface HeroAmountProps {
  /** Qué es la cifra: «Saldo total». */
  label: ReactNode;
  minor: Minor;
  currency?: Currency;
  /** Un dato corto debajo: «en 3 cuentas». */
  meta?: ReactNode;
  /** A la derecha del rótulo: `InfoTip`, `IconButton`. */
  action?: ReactNode;
  /** Gráfica o desglose. En ancho va al lado; en móvil, debajo. */
  children?: ReactNode;
  /** `forest` la pieza protagonista; `plain` cuando la pantalla ya tiene otra. */
  tone?: 'forest' | 'plain';
  /** Trazo de resaltador (por defecto sí con `forest`). */
  highlight?: boolean;
  className?: string;
}

/** La cifra por la que se abre la pantalla. Una por pantalla. */
export function HeroAmount({ label, minor, currency, meta, action, children, tone = 'forest', highlight = tone === 'forest', className }: HeroAmountProps) {
  return (
    <section className={cx('ui-hero', `ui-hero--${tone}`, className)}>
      <div className="ui-hero__main">
        <div className="ui-hero__head">
          <h2 className="ui-hero__label">{label}</h2>
          {action}
        </div>
        <div className="ui-hero__figure">
          <AmountText minor={minor} size="hero" animate highlight={highlight} onForest={tone === 'forest'} {...(currency === undefined ? {} : { currency })} />
        </div>
        {meta === undefined ? null : <div className="ui-hero__meta">{meta}</div>}
      </div>
      {children === undefined ? null : <div className="ui-hero__aside">{children}</div>}
    </section>
  );
}

export interface InOutProps {
  /** Lo que entró y lo que salió, en positivo. */
  inMinor: Minor;
  outMinor: Minor;
  currency?: Currency;
  /** Bajo cada cifra: «1.7 % más que noviembre». */
  inMeta?: ReactNode;
  outMeta?: ReactNode;
  /** Tocar una mitad: ver esos movimientos. */
  onOpenIn?: () => void;
  onOpenOut?: () => void;
  /** Cuando no son «Entró» y «Salió»: «Te deben» y «Debes». */
  inLabel?: string;
  outLabel?: string;
  /** Las mitades filtran lo de abajo: cuál está puesta. `null`, ninguna. */
  pressed?: 'in' | 'out' | null;
  className?: string;
}

/** Lo que entró y lo que salió, en dos piezas conectadas. Las cifras se ajustan solas al ancho. */
export function InOut({ inMinor, outMinor, currency, inMeta, outMeta, onOpenIn, onOpenOut, inLabel, outLabel, pressed, className }: InOutProps) {
  const t = useT();
  const half = (side: 'in' | 'out', minor: Minor, meta: ReactNode, onOpen: (() => void) | undefined) => {
    const Icon = side === 'in' ? ArrowDownLeft : ArrowUpRight;
    const body = (
      <>
        <span className="ui-inout__label">
          <Icon aria-hidden="true" />
          {(side === 'in' ? inLabel : outLabel) ?? t(`ui.chart.${side}`)}
        </span>
        <AmountText minor={minor} size="m" {...((side === 'in' ? inLabel : outLabel) === undefined ? { kind: side === 'in' ? 'income' : 'expense' } : { neutral: true })} animate {...(currency === undefined ? {} : { currency })} />
        {meta === undefined ? null : <span className="ui-inout__meta">{meta}</span>}
      </>
    );
    const cls = cx('ui-inout__half', `ui-inout__half--${side}`, onOpen !== undefined && 'ui-state');
    return onOpen === undefined ? (
      <div className={cls}>{body}</div>
    ) : (
      <button type="button" className={cls} onClick={onOpen} {...(pressed === undefined ? {} : { 'aria-pressed': pressed === side })}>
        {body}
      </button>
    );
  };
  return (
    <div className={cx('ui-inout', className)}>
      {half('in', inMinor, inMeta, onOpenIn)}
      {half('out', outMinor, outMeta, onOpenOut)}
    </div>
  );
}
