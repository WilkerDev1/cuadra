// De un paso de la lista a lo que se lee y a dónde lleva. Sin React: se prueba en logic.test.ts.
import type { CloseStep, Id } from '../../core';
import { attentionHref, type Landing } from '../../app/data/attention';

/**
 * A dónde lleva un paso: con una sola cosa, a ella; con varias, a su destino. Sin enlace si está hecho, si su pantalla aún
 * no existe (`opens`) o si es esta misma.
 */
export function stepHref(step: CloseStep, ws: Id, landingOf: Landing, opens: (href: string) => boolean): string | null {
  const first = step.items[0];
  if (step.done || first === undefined) return null;
  const landing = landingOf(first.destination) ?? '';
  // Varias fechas de un mismo fijo son una sola cosa: se abre ella.
  const one = new Set(step.items.map((i) => i.ref?.id ?? i.key)).size === 1;
  const href = one || step.key === 'taxes' ? attentionHref(ws, first, landing) : landing;
  return href === `/e/${ws}/cierres` || !opens(href) ? null : href;
}

/** Los pasos que hablan de cosas con nombre: cuentas, cajas y fijos. */
const NAMED: ReadonlySet<CloseStep['key']> = new Set(['banks', 'cash', 'schedules']);

/** Nombres de lo que falta («Popular y BHD»), sin repetir. Vacío en los pasos que solo se cuentan. */
export function stepNames(step: CloseStep): string[] {
  if (!NAMED.has(step.key)) return [];
  return [...new Set(step.items.flatMap((i) => i.facts['name'] ?? i.facts['description'] ?? []).map(String))];
}

/** ¿Es el último día de su mes? Entonces el cierre se llama por el mes; si no, por el día. */
export function isMonthEnd(iso: string): boolean {
  const next = new Date(`${iso}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCDate() === 1;
}
