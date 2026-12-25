// Salir de las preguntas sin dejarlas en el historial: Atrás vuelve a donde se estaba antes de empezarlas.
import { useLocation, useNavigate } from 'react-router';

/** El sitio que ocupa la pantalla en el historial de la sesión; lo apunta React Router. */
const place = (): number => (window.history.state as { idx?: number } | null)?.idx ?? 0;

/**
 * `from`: dónde empezaron las preguntas. Quien pase de una a otra lo lleva en el estado de la navegación, así aguanta una
 * recarga. `leave(to)` retrocede hasta ahí y pone `to` en su lugar.
 */
export function useLeave(): { from: number; leave: (to: string) => void } {
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: number } | null)?.from ?? place();
  const leave = (to: string): void => {
    const replace = (): void => void navigate(to, { replace: true, viewTransition: true });
    const behind = place() - from;
    if (behind <= 0) return replace();
    window.addEventListener('popstate', replace, { once: true });
    void navigate(-behind);
  };
  return { from, leave };
}
