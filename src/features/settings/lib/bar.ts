// Barra y menú: qué destinos van en la barra del teléfono y cuáles detrás del nombre del espacio. Solo los que se mueven: Inicio abre
// siempre y Ajustes cierra siempre.
import type { DestinationId } from '../../../app/registry/types';

export interface Places {
  bar: DestinationId[];
  more: DestinationId[];
}

/** Uno de los de detrás pasa a la barra. No caben más: el último de la barra toma su sitio. */
export function toBar({ bar, more }: Places, id: DestinationId): Places {
  const out = bar.at(-1);
  if (out === undefined || !more.includes(id)) return { bar, more };
  return { bar: [...bar.slice(0, -1), id], more: more.map((x) => (x === id ? out : x)) };
}

/** Uno de la barra pasa detrás: entra en su hueco el primero que esperaba allí. */
export function toMore({ bar, more }: Places, id: DestinationId): Places {
  const next = more[0];
  if (next === undefined || !bar.includes(id)) return { bar, more };
  return { bar: bar.map((x) => (x === id ? next : x)), more: [id, ...more.slice(1)] };
}
