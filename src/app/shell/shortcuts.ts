// Atajos de teclado del shell (DESIGN §5). Lógica pura: recibe un evento aplanado y devuelve qué hacer.
// Las teclas de una letra solo actúan fuera de campos de texto y sin diálogos modales abiertos;
// Ctrl/⌘+K funciona siempre. Las de filas (`j` `k` `x` `c`…) las atiende `useListKeys`, no el shell.
import { findNavByGoKey, findQuickActionByShortcut } from '../registry/select';
import type { NavEntry, QuickAction } from '../registry/types';

export { isTypingTarget, type TypingTargetLike } from '../state/typing';

export interface KeyInput {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  /** El foco está en un campo de texto o un elemento editable. */
  typing: boolean;
  /** Hay un `<dialog>` modal abierto (hoja, paleta, confirmación). */
  modalOpen?: boolean;
}

export type ShortcutAction =
  | { type: 'palette' }
  | { type: 'newMenu' }
  | { type: 'help' }
  | { type: 'quick'; action: QuickAction }
  | { type: 'go'; entry: NavEntry };

export interface ShortcutContext {
  quickActions: readonly QuickAction[];
  goEntries: readonly NavEntry[];
  /**
   * Atajos de una sola tecla (letras, «/», «?», «g» + letra). Por defecto activos; quien dicta por voz o pulsa
   * teclas sin querer los apaga en la puerta del espacio o en la hoja de atajos (WCAG 2.1.4). Ctrl/⌘+K funciona siempre.
   */
  singleKey?: boolean;
}

export interface ShortcutState {
  /** Marca de tiempo de la `g` pulsada, o null. */
  goAt: number | null;
}

export const INITIAL_SHORTCUT_STATE: ShortcutState = { goAt: null };
/** Tiempo para pulsar la segunda tecla tras `g`. */
export const GO_TIMEOUT_MS = 1500;

export interface ShortcutResult {
  action: ShortcutAction | null;
  state: ShortcutState;
  /** El llamador debe hacer `preventDefault()`. */
  consumed: boolean;
}

const none = (state: ShortcutState, consumed = false): ShortcutResult => ({ action: null, state, consumed });

export function resolveShortcut(
  input: KeyInput,
  ctx: ShortcutContext,
  state: ShortcutState,
  now: number,
): ShortcutResult {
  const cleared: ShortcutState = INITIAL_SHORTCUT_STATE;
  const key = input.key;

  // Ctrl/⌘+K: paleta, incluso escribiendo.
  if ((input.ctrlKey || input.metaKey) && !input.altKey && key.toLowerCase() === 'k') {
    return { action: { type: 'palette' }, state: cleared, consumed: true };
  }
  if (input.ctrlKey || input.metaKey || input.altKey || input.typing || input.modalOpen === true || ctx.singleKey === false) {
    return none(cleared);
  }
  if (input.repeat === true || key.length !== 1) return none(state);

  const lower = key.toLowerCase();

  // Segunda tecla de `g`.
  if (state.goAt !== null && now - state.goAt <= GO_TIMEOUT_MS) {
    const entry = findNavByGoKey(ctx.goEntries, lower);
    if (entry !== undefined) return { action: { type: 'go', entry }, state: cleared, consumed: true };
  }

  if (lower === 'g' && ctx.goEntries.some((e) => e.goKey !== undefined)) {
    return { action: null, state: { goAt: now }, consumed: true };
  }
  if (key === '/') return { action: { type: 'palette' }, state: cleared, consumed: true };
  if (key === '?') return { action: { type: 'help' }, state: cleared, consumed: true };
  if (lower === 'n') return { action: { type: 'newMenu' }, state: cleared, consumed: true };
  const quick = findQuickActionByShortcut(ctx.quickActions, lower);
  if (quick !== undefined) return { action: { type: 'quick', action: quick }, state: cleared, consumed: true };
  return none(cleared);
}

export { buildShortcutHelp, type ShortcutHelpRow } from '../settings/shortcutRows';
