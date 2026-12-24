// El mes, partido: cada fijo ocupa lo que pesa y, si entra algo fijo, lo que queda libre se ve al lado. Es el dibujo de la
// lista de abajo: para quien no lo ve, allí está todo. Tocar una pieza abre su ficha.
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { useCurrency } from '../../../app/data/hooks';
import type { Id, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, tintVars, type Tint } from '../../../ui';
import { gather, mosaic, splitMonth } from '../logic/mosaic';

export interface MosaicItem {
  id: Id;
  name: string;
  monthlyMinor: Minor;
  tint: Tint;
  /** Su icono o su inicial. */
  icon: ReactNode;
  onOpen: () => void;
}
export interface MosaicProps {
  items: readonly MosaicItem[];
  /** Lo que entra fijo al mes; 0, solo lo que sale. */
  inMinor?: Minor;
  /** Lo que se está probando a quitar. */
  cut?: ReadonlySet<Id>;
  /** Cabe una caja ancha y baja. */
  wide: boolean;
}

/** Las proporciones de la caja, en ancho y en el teléfono. */
const ASPECT = { wide: 2.9, narrow: 1.25 } as const;
/** Cuántas piezas se distinguen: las demás, juntas. */
const MOST = { wide: 12, narrow: 8 } as const;
/** Desde aquí la cifra pide una pieza más ancha. */
const LONG = 100_000;

export function Mosaic({ items, inMinor = 0, cut, wide }: MosaicProps) {
  const t = useT();
  const currency = useCurrency();
  const { tiles, rest, free, more } = useMemo(() => {
    const { shown, rest } = gather(items, (i) => i.monthlyMinor, wide ? MOST.wide : MOST.narrow);
    const sum = (list: readonly MosaicItem[]) => list.reduce((n, i) => n + i.monthlyMinor, 0);
    const { share, more } = splitMonth(sum(items), inMinor);
    const all: (MosaicItem | null)[] = rest.length === 0 ? shown : [...shown, null];
    const weight = (i: MosaicItem | null) => (i === null ? sum(rest) : i.monthlyMinor);
    // Lo libre, a la derecha; en el teléfono, debajo.
    const box = wide ? { x: 0, y: 0, w: share, h: 1 } : { x: 0, y: 0, w: 1, h: share };
    return { tiles: mosaic(all.sort((a, b) => weight(b) - weight(a)), weight, wide ? ASPECT.wide : ASPECT.narrow, box), rest, more, free: share < 1 ? (wide ? { x: share, y: 0, w: 1 - share, h: 1 } : { x: 0, y: share, w: 1, h: 1 - share }) : null };
  }, [items, inMinor, wide]);
  const off = items.reduce((n, i) => (cut?.has(i.id) ? n + i.monthlyMinor : n), 0);
  const left = inMinor - items.reduce((n, i) => n + i.monthlyMinor, 0) + off;
  const at = (b: { x: number; y: number; w: number; h: number }) => ({ '--x': b.x, '--y': b.y, '--w': b.w, '--h': b.h }) as CSSProperties;
  const inside = (name: string, minor: Minor, icon?: ReactNode, animate = false) => (
    <div className="up-tile__in" data-long={minor >= LONG * 10 ** currency.minorDigits || undefined}>
      {icon === undefined ? null : <span className="up-tile__icon">{icon}</span>}
      <span className="up-tile__name">{name}</span>
      <AmountText minor={minor} currency={currency} size="row" neutral symbol={false} animate={animate} />
    </div>
  );
  return (
    <div className="up-mosaic" aria-hidden="true">
      {tiles.map(({ item, ...box }) =>
        item === null ? (
          <div key="rest" className="up-tile" data-rest style={at(box)}>{inside(t('upcoming.mosaic.rest', { n: rest.length }), rest.reduce((n, i) => n + i.monthlyMinor, 0))}</div>
        ) : (
          <div key={item.id} className="up-tile" data-cut={cut?.has(item.id) || undefined} style={{ ...at(box), ...tintVars(item.tint) }} onClick={item.onOpen}>{inside(item.name, item.monthlyMinor, item.icon)}</div>
        ),
      )}
      {free === null ? null : <div className="up-tile" data-free data-more={more || undefined} style={at(free)}>{inside(t('upcoming.mosaic.free'), left, undefined, true)}</div>}
    </div>
  );
}
