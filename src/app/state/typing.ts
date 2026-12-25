const NON_TEXT_INPUT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image']);

export interface TypingTargetLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
}

/** ¿El foco está donde se escribe texto? Casillas, botones y demás controles no cuentan. */
export function isTypingTarget(target: TypingTargetLike | null | undefined): boolean {
  if (target === null || target === undefined) return false;
  if (target.isContentEditable === true) return true;
  const tag = target.tagName?.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return !NON_TEXT_INPUT.has((target.type ?? 'text').toLowerCase());
  const role = target.getAttribute?.('role');
  return role === 'textbox' || role === 'combobox' || role === 'searchbox';
}

/** El foco está donde lo dejó la app al entrar (el título, o la página si no tiene), no donde lo puso la persona. */
export function onPageTitle(): boolean {
  return document.activeElement?.matches('h1[tabindex="-1"], main[tabindex="-1"]') === true;
}
