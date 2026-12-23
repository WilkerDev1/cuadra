// Qué ficha hay abierta encima. La página de detrás lee su propia dirección (`PageAt`), así que se lo pregunta al router.
import { useContext } from 'react';
import { matchPath, UNSAFE_DataRouterStateContext as DataRouterStateContext } from 'react-router';

/** El id de la ficha abierta de esa lista (`personas` → `/e/…/personas/:id`), o `null`: su fila se señala. */
export function useOpenCard(list: string): string | null {
  const pathname = useContext(DataRouterStateContext)?.location.pathname ?? '';
  return matchPath(`/e/:wsId/${list}/:id/*`, pathname)?.params['id'] ?? null;
}
