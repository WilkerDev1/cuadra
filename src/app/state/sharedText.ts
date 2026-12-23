// Texto que otra app comparte con Cuadra (`share_target` del manifest). Llega en la dirección (`?texto=…`): se saca
// de ahí antes de pintar nada, y espera en memoria y en `sessionStorage` hasta que el formulario lo recoge. Así
// sobrevive a la pantalla de bloqueo y a una recarga, y no queda en la barra de direcciones ni al volver atrás.
// Con la app instalada lo atiende el service worker, sin red. Límite de un `share_target` por GET: el navegador apunta
// la dirección con que se abrió en su propio historial, y eso una página no lo puede borrar (ARCHITECTURE §5.6).
import { MAX_TEXT } from '../../core/quicktext/limits';

/** Parámetros de `share_target` en vite.config.ts. */
export const SHARE_PARAMS = { text: 'texto', title: 'titulo' } as const;
/** Ruta que espera al desbloqueo y abre el formulario (router.tsx). */
export const SHARE_PATH = '/compartir';
const KEY = 'cuadra.shared';

let waiting: string | null = null;

type Win = Pick<Window, 'location' | 'history' | 'sessionStorage'>;

/** `sessionStorage` puede lanzar (modo privado, cuota): entonces solo queda la memoria. */
function store(win: Pick<Win, 'sessionStorage'>, value: string | null): void {
  try {
    if (value === null) win.sessionStorage.removeItem(KEY);
    else win.sessionStorage.setItem(KEY, value);
  } catch {
    /* sin almacenamiento: vale la copia en memoria */
  }
}

/** Recoge el texto de la dirección y la deja limpia. Se llama una vez, antes de arrancar. */
export function receiveSharedText(win: Win = window): void {
  const url = new URL(win.location.href);
  const { text: textKey, title: titleKey } = SHARE_PARAMS;
  if (!url.searchParams.has(textKey) && !url.searchParams.has(titleKey)) return;
  const text = (url.searchParams.get(textKey) ?? '').trim() || (url.searchParams.get(titleKey) ?? '').trim();
  url.searchParams.delete(textKey);
  url.searchParams.delete(titleKey);
  if (text !== '') {
    waiting = text.slice(0, MAX_TEXT);
    store(win, waiting);
    url.hash = SHARE_PATH;
  }
  win.history.replaceState(null, '', url.href);
}

/** La app de Android lo recibe sin pasar por la dirección (app/native.ts). */
export function deliverSharedText(text: string, win: Pick<Win, 'location' | 'sessionStorage'> = window): void {
  const clean = text.trim().slice(0, MAX_TEXT);
  if (clean === '') return;
  waiting = clean;
  store(win, clean);
  win.location.hash = SHARE_PATH;
}

/** El texto que espera, sin gastarlo. */
export function peekSharedText(win: Win = window): string | null {
  if (waiting !== null) return waiting;
  try {
    return win.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Ya está en el formulario: se olvida. */
export function clearSharedText(win: Win = window): void {
  waiting = null;
  store(win, null);
}
