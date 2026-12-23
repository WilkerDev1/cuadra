// Vacío, o casi: lo que casi todo el mundo pone, en piezas que se tocan. Cada una abre el formulario con su nombre escrito.
import { useId } from 'react';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { StartTiles, type StartTile } from '../../../ui';

/** Con menos de estos, la pantalla queda medio vacía: debajo se propone lo que falta. */
export const FEW = 3;
/** Cuántos se proponen entonces: una fila en ancho, dos en el teléfono. */
export const MORE = 4;

export type StartItem = Omit<StartTile, 'href' | 'onOpen'> & { to: string };

export function Starts({ ask, items, more = false }: { ask: string; items: readonly StartItem[]; more?: boolean }) {
  const go = useGo();
  const id = useId();
  return (
    <section className="up-part" aria-labelledby={id}>
      <h2 id={id} className="t-title-lg">{ask}</h2>
      <StartTiles labelledBy={id} fill={!more} items={items.map(({ to, ...item }) => ({ ...item, href: hrefOf(to), onOpen: () => go(to) }))} />
    </section>
  );
}
