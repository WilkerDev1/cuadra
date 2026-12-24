import type { QuickPart } from '../logic/quick';

/** Lleva el foco al control de un dato: a la opción elegida si es un grupo de opciones; si no, al primer control. */
export function focusPart(root: HTMLElement | null, part: QuickPart): void {
  const group = root?.querySelector<HTMLElement>(part === 'kind' ? '[role="radiogroup"]' : `[data-part="${CSS.escape(part)}"]`);
  const any = 'input, textarea, select, button';
  // El control del campo antes que lo que lo acompaña (una acción junto al rótulo); el trozo puede ser el control mismo.
  const target = group?.matches(any)
    ? group
    : (group?.querySelector<HTMLElement>('[aria-checked="true"], [aria-pressed="true"]') ?? group?.querySelector<HTMLElement>('[data-control]') ?? group?.querySelector<HTMLElement>(any));
  target?.focus();
  target?.scrollIntoView({ block: 'nearest' });
}
