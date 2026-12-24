import type { QuickPart } from '../logic/quick';

/** Lleva el foco al control de un dato: a la opción elegida si es un grupo de opciones; si no, al primer control. */
export function focusPart(root: HTMLElement | null, part: QuickPart | 'taxes' | 'repeated'): void {
  const group = root?.querySelector<HTMLElement>(part === 'kind' ? '[role="radiogroup"]' : `[data-part="${CSS.escape(part)}"]`);
  const target = group?.querySelector<HTMLElement>('[aria-checked="true"], [aria-pressed="true"]') ?? group?.querySelector<HTMLElement>('input, textarea, select, button');
  target?.focus();
  target?.scrollIntoView({ block: 'nearest' });
}
