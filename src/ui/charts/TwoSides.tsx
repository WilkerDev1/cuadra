// Dos sumas que tienen que dar lo mismo, una sobre otra y a la misma escala: lo que hay y de quién es, lo que entró y en
// qué se fue. Si cuadra, acaban en el mismo sitio, y se ve antes de leer una cifra.
import type { CSSProperties, ReactNode } from 'react';
import { cx } from '../lib';
import { useWidth } from './Charts';

export interface SidePart {
  id: string;
  name: string;
  /** Positivo: lo que resta va en el otro lado. */
  value: number;
  /** La cifra, ya escrita. */
  amount: ReactNode;
  /** Color (`var(--tint-3)`). */
  tint: string;
  /** Lo que se pregunta: va en lima, con tinta oscura. Una por dibujo. */
  strong?: boolean;
  href?: string;
}
export interface TwoSidesProps {
  /** Nombre accesible del dibujo. */
  label: string;
  sides: readonly [readonly SidePart[], readonly SidePart[]];
  /** Cómo se llama cada lado y cuánto suma, si no se entiende solo («Debe», «Haber»). */
  heads?: readonly [ReactNode, ReactNode] | undefined;
  onOpen?: (href: string) => void;
  className?: string;
}

/** Lo que se vino a mirar va en lima, que pone la hoja de estilos: un color puesto en la línea le ganaría. */
const colour = (p: SidePart): Record<string, string> => (p.strong === true ? {} : { '--part': p.tint });

/** Lo que ocupan el nombre y la cifra dentro de su trozo. La cifra lleva una coma cada tres dígitos. */
const roomFor = (name: string, value: number) => Math.max(116, Math.min(name.length, 22) * 7.5 + 32, String(value).length * 11.5 + 36);

export function TwoSides({ label, sides, heads, onOpen, className }: TwoSidesProps) {
  const [ref, width] = useWidth<HTMLDivElement>(720);
  const total = Math.max(1, ...sides.map((s) => s.reduce((n, p) => n + p.value, 0)));
  return (
    <div ref={ref} role="group" aria-label={label} className={cx('ui-sides', className)}>
      {sides.map((parts, side) => {
        const out = parts.filter((p) => (p.value / total) * width < roomFor(p.name, p.value));
        const words = (p: SidePart) => (
          <>
            <span>{p.name}</span>
            {p.amount}
          </>
        );
        const body = (p: SidePart, props: { className: string; style?: CSSProperties }, inside: ReactNode) =>
          p.href === undefined ? (
            <span {...props}>{inside}</span>
          ) : (
            <a
              {...props}
              href={p.href}
              onClick={(e) => {
                if (onOpen === undefined || e.metaKey || e.ctrlKey || e.shiftKey) return;
                e.preventDefault();
                onOpen(p.href!);
              }}
            >
              {inside}
            </a>
          );
        return (
          <div key={side} className="ui-sides__side">
            {heads === undefined ? null : <p className="ui-sides__head">{heads[side]}</p>}
            <ul className="ui-sides__bar">
              {parts.map((p) => {
                const fits = !out.includes(p);
                return (
                  <li key={p.id} style={{ '--w': p.value / total, ...colour(p) } as CSSProperties} data-strong={p.strong === true || undefined}>
                    {fits ? body(p, { className: 'ui-sides__part' }, words(p)) : <i aria-hidden="true" className="ui-sides__part" />}
                  </li>
                );
              })}
            </ul>
            {out.length === 0 ? null : (
              <ul className="ui-sides__rest">
                {out.map((p) => (
                  <li key={p.id} style={colour(p) as CSSProperties} data-strong={p.strong === true || undefined}>
                    {body(p, { className: 'ui-sides__name' }, words(p))}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
