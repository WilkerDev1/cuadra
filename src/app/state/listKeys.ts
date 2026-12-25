// Las teclas de una lista (RECORRIDOS §5), sin React ni DOM. `Enter` no está: la fila enfocada es un enlace o un botón.
import { create } from 'zustand';

/**
 * Sobre la fila o lo marcado: categoría, persona, duplicar, anular, preguntar, emparejar y dejar fuera (o marcar, si la
 * fila se marca sola). `z` deshace lo último y no necesita fila.
 */
export const LIST_ACTION_KEYS = ['c', 'p', 'd', 'a', 'q', 'e', 'x', 'z'] as const;
export type ListActionKey = (typeof LIST_ACTION_KEYS)[number];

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
  /** Cada fila tiene su botón de aceptar: `Enter` lo pulsa. */
  accepts: boolean;
  /** Las flechas recorren la lista: tiene `accepts` y el foco está en ella o recién llegado a la página. */
  arrows: boolean;
  /** Hay una fila enfocada o algo marcado. */
  aimed: boolean;
  /** Atajos de una sola tecla encendidos (WCAG 2.1.4). */
  singleKey: boolean;
}

const isAction = (key: string): key is ListActionKey => (LIST_ACTION_KEYS as readonly string[]).includes(key);

export function resolveListKey(e: ListKeyInput, ctx: ListKeyContext): ListCommand | null {
  if (e.typing || e.modalOpen || e.altKey) return null;
  const key = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) return key === 'a' && ctx.marks && !e.shiftKey ? { type: 'markAll' } : null;
  if (e.key === 'F2') return ctx.edits && ctx.aimed ? { type: 'edit' } : null;
  if (ctx.arrows && !e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) return { type: 'move', by: e.key === 'ArrowDown' ? 1 : -1, extend: false };
  if (!ctx.singleKey) return null;
  if (key === 'j' || key === 'k') return { type: 'move', by: key === 'j' ? 1 : -1, extend: e.shiftKey && ctx.marks };
  if (e.repeat || e.shiftKey) return null;
  if (key === 'z') return ctx.actions.has('z') ? { type: 'act', key } : null;
  if (!ctx.aimed) return null;
  if (key === 'x' && ctx.marks) return { type: 'mark' };
  return isAction(key) && ctx.actions.has(key) ? { type: 'act', key } : null;
}

/** La lista que hay en pantalla: qué teclas atiende (hoja «?») y cuáles son suyas antes que del marco. */
export type ShownList = Omit<ListKeyContext, 'aimed' | 'arrows' | 'singleKey'>;
interface ListKeysState {
  shown: ShownList | null;
  /** ¿Esta letra es ahora de la lista? Con una fila enfocada, `P` es Persona y no «Escribir o pegar». */
  claims: (key: string) => boolean;
}
export const useListKeysStore = create<ListKeysState>()(() => ({ shown: null, claims: () => false }));
export const listClaims = (key: string): boolean => useListKeysStore.getState().claims(key.toLowerCase());
