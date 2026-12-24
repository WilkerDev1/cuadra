import type { QuickPart } from '../logic/quick';

/** Lleva el foco al control de un dato: a la opción elegida si es un grupo de opciones; si no, al primer control. */
export function focusPart(root: HTMLElement | null, part: QuickPart | 'taxes' | 'repeated'): void {
  // El tipo va en la barra de la hoja o del panel, fuera del formulario.
  const scope = part === 'kind' ? (root?.closest<HTMLElement>('dialog, .inspector__panel') ?? root) : root;
  const group = scope?.querySelector<HTMLElement>(part === 'kind' ? '[role="radiogroup"]' : `[data-part="${CSS.escape(part)}"]`);
  const any = 'input, textarea, select, button';
  // El control del campo antes que lo que lo acompaña (una acción junto al rótulo); el trozo puede ser el control mismo.
  const target = group?.matches(any)
    ? group
    : (group?.querySelector<HTMLElement>('[aria-checked="true"], [aria-pressed="true"]') ?? group?.querySelector<HTMLElement>('[data-control], .ui-shelf [tabindex="0"]') ?? group?.querySelector<HTMLElement>(any));
  target?.focus();
  target?.scrollIntoView({ block: 'nearest' });
}
