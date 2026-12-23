// De un paso de la lista a lo que se lee y a dónde lleva. Sin React: se prueba en logic.test.ts.
import type { CloseStep, Id } from '../../core';
import { movementsHref } from '../../app/data/txFilterUrl';

/** Pantallas de otras features a las que lleva un paso. Si aún no existen, el paso se enseña sin enlace. */
const SCREENS = { signals: 'senales', questions: 'preguntas', taxes: 'impuestos', schedule: 'fijos', import: 'importar', accounts: 'cuentas' } as const;

export function stepHref(step: CloseStep, ws: Id, has: (path: string) => boolean): string | null {
  const first = step.items[0];
  if (step.done || first === undefined) return null;
  const to = (path: string, known = path) => (has(known) ? `/e/${ws}/${path}` : null);
  const { target } = first;
  switch (target.to) {
    case 'movements':
      return movementsHref(ws, target.filter);
    case 'movements_of':
      return to('cierres/comprobantes');
    case 'account':
      return step.items.length === 1 ? to(`${SCREENS.accounts}/${target.id}`, SCREENS.accounts) : to(SCREENS.accounts);
    case 'schedule':
      return to(SCREENS.schedule);
    case 'taxes':
    case 'signals':
    case 'questions':
    case 'import':
      return to(SCREENS[target.to]);
  }
}

/** Nombres de lo que falta («Popular y BHD»), sin repetir. Solo cuando el paso habla de cosas con nombre. */
export function stepNames(step: CloseStep): string[] {
  return [...new Set(step.items.flatMap((i) => (typeof i.facts['name'] === 'string' ? [i.facts['name']] : [])))];
}

/** ¿Es el último día de su mes? Entonces el cierre se llama por el mes; si no, por el día. */
export function isMonthEnd(iso: string): boolean {
  const next = new Date(`${iso}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCDate() === 1;
}
