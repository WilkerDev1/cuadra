// Las teclas de una lista (RECORRIDOS §5), sin React ni DOM. `Enter` no está: la fila enfocada es un enlace o un botón.
import { create } from 'zustand';

/** Categoría, persona, duplicar, anular y preguntar, sobre la fila o lo marcado. */
export type ListActionKey = 'c' | 'p' | 'd' | 'a' | 'q';

export type ListCommand =
  | { type: 'move'; by: 1 | -1; extend: boolean }
  | { type: 'mark' }
  | { type: 'markAll' }
  | { type: 'edit' }
  | { type: 'act'; key: ListActionKey };

export interface ListKeyInput {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  typing: boolean;
  modalOpen: boolean;
}

export interface ListKeyContext {
  /** La lista deja marcar. */
  marks: boolean;
  /** Tiene algo que editar en el sitio. */
  edits: boolean;
  actions: ReadonlySet<ListActionKey>;
  /** Hay una fila enfocada o algo marcado. */
  aimed: boolean;
  /** Atajos de una sola tecla encendidos (WCAG 2.1.4). */
  singleKey: boolean;
}

const isAction = (key: string): key is ListActionKey => key === 'c' || key === 'p' || key === 'd' || key === 'a' || key === 'q';

export function resolveListKey(e: ListKeyInput, ctx: ListKeyContext): ListCommand | null {
  if (e.typing || e.modalOpen || e.altKey) return null;
  const key = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) return key === 'a' && ctx.marks && !e.shiftKey ? { type: 'markAll' } : null;
  if (e.key === 'F2') return ctx.edits && ctx.aimed ? { type: 'edit' } : null;
  if (!ctx.singleKey) return null;
  if (key === 'j' || key === 'k') return { type: 'move', by: key === 'j' ? 1 : -1, extend: e.shiftKey && ctx.marks };
  if (e.repeat || e.shiftKey || !ctx.aimed) return null;
  if (key === 'x') return ctx.marks ? { type: 'mark' } : null;
  return isAction(key) && ctx.actions.has(key) ? { type: 'act', key } : null;
}

/** La lista que hay en pantalla: qué teclas atiende (hoja «?») y cuáles son suyas antes que del marco. */
export type ShownList = Omit<ListKeyContext, 'aimed' | 'singleKey'>;
interface ListKeysState {
  shown: ShownList | null;
  /** ¿Esta letra es ahora de la lista? Con una fila enfocada, `P` es Persona y no «Escribir o pegar». */
  claims: (key: string) => boolean;
}
export const useListKeysStore = create<ListKeysState>()(() => ({ shown: null, claims: () => false }));
export const listClaims = (key: string): boolean => useListKeysStore.getState().claims(key.toLowerCase());
