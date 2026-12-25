// Navegar con transición de vista. React Router envuelve el cambio en `document.startViewTransition`; donde el
// navegador no la tiene, la navegación es instantánea. Las features navegan con `useGo`, no con `useNavigate`.
import { useCallback } from 'react';
import { useNavigate, type NavigateOptions, type To } from 'react-router';
import { startMorph } from '../../ui';

/**
 * `const go = useGo(); go('/e/…/movimientos/…')`. Si antes se tocó una fila (`ListItem`, `morphFrom`), la fila se
 * convierte en la hoja o el panel que se abre.
 */
export function useGo(): (to: To, options?: NavigateOptions) => void {
  const navigate = useNavigate();
  return useCallback(
    (to, options) => {
      startMorph();
      void navigate(to, { viewTransition: true, ...options });
    },
    [navigate],
  );
}
