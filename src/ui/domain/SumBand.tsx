// La cabecera que cuenta de qué está hecha una cifra: la cifra, una banda repartida en partes y, en cada parte, de quién o
// de qué es. Tocar la cifra o una parte filtra la lista de debajo.
import { Children, isValidElement, type CSSProperties, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import type { Currency, Minor } from '../../core/types';
import { getLocale } from '../../i18n/format';
import { cx } from '../lib';
import { amountParts } from './amountLogic';
import { AmountText } from './AmountText';

/** Cuánto urge la parte (`plan`: lo repartido en cuotas de más adelante). El color dice eso; de quién es lo dice la marca. */
export type SumTone = 'late' | 'now' | 'next' | 'plan' | 'open';

export interface SumPiece {
  id: string;
  minor: Minor;
  /** `PersonMark`, el icono de la cuenta. Sale si cabe. */
  mark?: ReactNode;
}
export interface SumPart {
  id: string;
  /** «Vencido», «Esta semana». */
  label: string;
  minor: Minor;
  /** Sin banda ni dibujo donde se vea ese color, sin él: una muestra que no señala nada confunde. */
  tone?: SumTone;
  /** De más a menos urgente. Unas diez como mucho; el resto, juntas en una sin marca. Sin ninguna en ninguna parte, no hay banda: el dibujo es otro (`SumBands drawing`). */
  pieces: readonly SumPiece[];
}
export interface SumBandProps {
  label: string;
  minor: Minor;
  currency: Currency;
  /** Entra o sale: la flecha del rótulo. */
  way?: 'in' | 'out';
  parts: readonly SumPart[];
  /** Con dibujo propio, cómo se ve esta cifra en él: su muestra, delante del rótulo. */
  swatch?: ReactNode;
  /** De quién es la mayor parte, con su enlace. */
  note?: ReactNode;
  /** Va cambiando mientras se arrastra (`RhythmBars`): la cifra no rueda, o no se podría leer. */
  still?: boolean;
  /** Lo que filtra la lista: toda la cifra (`all`) o una parte. */
  pressed?: string | null;
  /** Se toca la cifra (`all`) o una parte. Quien la usa decide si tocar otra vez lo quita. */
  onPress?: (part: string) => void;
}

/** Una cifra y sus partes. Va sola o con otra dentro de `SumBands`. */
export function SumBand({ label, minor, currency, way, parts, swatch, note, still = false, pressed = null, onPress }: SumBandProps) {
  const Arrow = way === 'in' ? ArrowDownLeft : ArrowUpRight;
  const figure = (
    <>
      <span className="ui-sum__label">
        {way === undefined ? null : <Arrow aria-hidden="true" data-way={way} />}
        {swatch}
        {label}
      </span>
      <AmountText minor={minor} currency={currency} size="l" neutral animate={!still} />
    </>
  );
  return (
    <section className="ui-sum" aria-label={label} data-on={pressed !== null || undefined}>
      <div className="ui-sum__head">
        {onPress === undefined ? <div className="ui-sum__figure">{figure}</div> : <button type="button" className="ui-sum__figure ui-state" aria-pressed={pressed === 'all'} onClick={() => onPress('all')}>{figure}</button>}
        {note === undefined ? null : <p className="ui-sum__note">{note}</p>}
      </div>
      {/* El dibujo repite lo que dicen los botones de debajo: con el ratón también se toca, el lector se lo salta. */}
      {parts.every((p) => p.pieces.length === 0) ? null : <div className="ui-sum__band" aria-hidden="true" data-press={onPress !== undefined || undefined}>
        {parts.map((p) => (
          <span key={p.id} className="ui-sum__part" data-tone={p.tone} data-off={(pressed !== null && pressed !== 'all' && pressed !== p.id) || undefined} style={{ flexGrow: p.minor } as CSSProperties} onClick={() => onPress?.(p.id)}>
            {p.pieces.map((x) => (
              <span key={x.id} className="ui-sum__piece" style={{ flexGrow: x.minor } as CSSProperties}>
                <span>{x.mark}</span>
              </span>
            ))}
          </span>
        ))}
      </div>}
      {parts.length === 0 ? null : <div className="ui-sum__parts" role="group" aria-label={label}>
        {parts.map((p) => {
          const body = (
            <>
              {p.tone === undefined ? null : <span className="ui-sum__key" data-tone={p.tone} aria-hidden="true" />}
              <span className="ui-sum__name">{p.label}</span>
              {/* Con una sola parte, su cifra es la de arriba. */}
              {parts.length < 2 ? null : <AmountText minor={p.minor} currency={currency} size="table" neutral />}
            </>
          );
          return onPress === undefined ? (
            <span key={p.id} className="ui-sum__part-row">{body}</span>
          ) : (
            <button key={p.id} type="button" className="ui-sum__part-row ui-state" aria-pressed={pressed === p.id} onClick={() => onPress(p.id)}>
              {body}
            </button>
          );
        })}
      </div>}
    </section>
  );
}

/**
 * Una o dos `SumBand` a la par. En estrecho, las partes salen al tocar su cifra: la lista no espera. `drawing`: un dibujo
 * propio de la zona en lugar de las bandas, a todo el ancho; entonces las partes se ven siempre. Repite lo que ya dicen las
 * cifras o la lista: el lector se lo salta.
 */
export function SumBands({ children, drawing, even = false, className }: { children: ReactNode; drawing?: ReactNode; /** Las dos cifras, del mismo tamaño: el de la más larga. */ even?: boolean; className?: string }) {
  const list = Children.toArray(children);
  const count = list.length;
  const like = even ? Math.max(0, ...list.map((c) => (isValidElement<SumBandProps>(c) && c.type === SumBand ? amountParts(c.props.minor, { locale: getLocale(), currency: c.props.currency, notation: 'sign' }).chars : 0))) : 0;
  return (
    <div className={cx('ui-sums', className)}>
      <div className="ui-sums__grid" data-count={count} data-drawn={drawing !== undefined || undefined} style={like === 0 ? undefined : ({ '--like': like } as CSSProperties)}>
        {children}
        {drawing === undefined ? null : <div className="ui-sums__drawing" aria-hidden="true">{drawing}</div>}
      </div>
    </div>
  );
}
