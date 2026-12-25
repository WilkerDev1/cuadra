// Lo que otra app comparte con Cuadra: un texto o un archivo. Con la app instalada llega por POST y lo atiende el service
// worker sin salir del equipo (`public/compartir-sw.js`): lo deja en una caché y abre la app con `?compartido=1`. Las
// instalaciones de antes mandan el texto en la dirección (`?texto=…`), y Android lo entrega directo (app/native.ts).
// Venga de donde venga, sale de la dirección antes de pintar nada, y espera a que se quite la contraseña. El texto espera
// en memoria y en `sessionStorage`, así sobrevive a una recarga, hasta que una pantalla lo recoge.
import { MAX_TEXT } from '../../core/quicktext/limits';

/** Parámetros de `share_target` en vite.config.ts y en compartir-sw.js. */
export const SHARE_PARAMS = { text: 'texto', title: 'titulo', done: 'compartido' } as const;
/** Ruta que espera al desbloqueo y reparte lo que llegó (router.tsx). */
export const SHARE_PATH = '/compartir';
export const SHARED_CACHE = 'cuadra-compartido';
/** Una lista larga cabe; un libro entero pegado, no. */
export const MAX_SHARED_TEXT = 500_000;
const KEY = 'cuadra.shared';

/** Por qué no llegó lo compartido: no se pudo leer, el texto no cabe entero o el archivo es enorme. */
export type ShareFailure = 'read' | 'long' | 'big';

let waiting: string | null = null;
let waitingFile: SharedFile | null = null;
let failed: ShareFailure | null = null;

export interface SharedFile {
  file: File;
  /** Cuántos más venían con él: se abre uno a la vez. */
  more: number;
}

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

/** Lo que no cabe entero no se corta: una lista a medias parecería completa. */
function keep(text: string, win: Pick<Win, 'sessionStorage'>): boolean {
  if (text.length > MAX_SHARED_TEXT) {
    failed = 'long';
    return false;
  }
  const clean = text.trim();
  if (clean === '') return false;
  waiting = clean;
  store(win, clean);
  return true;
}

/** Recoge lo compartido de la dirección y la deja limpia. Se llama una vez, antes de arrancar. */
export function receiveSharedText(win: Win = window, stored: CacheStorage | undefined = globalThis.caches): void {
  const url = new URL(win.location.href);
  const { text, title, done } = SHARE_PARAMS;
  const { searchParams } = url;
  if (![text, title, done].some((key) => searchParams.has(key))) {
    // Un archivo que nadie llegó a abrir no se queda guardado.
    if (url.hash !== `#${SHARE_PATH}`) void stored?.delete(SHARED_CACHE).catch(() => undefined);
    return;
  }
  const result = searchParams.get(done);
  const typed = (searchParams.get(text) ?? '').trim() || (searchParams.get(title) ?? '').trim();
  for (const key of [text, title, done]) searchParams.delete(key);
  failed = result === 'no' ? 'read' : result === 'grande' ? 'big' : null;
  if (keep(typed, win) || result === '1' || failed !== null) url.hash = SHARE_PATH;
  win.history.replaceState(null, '', url.href);
}

/**
 * Con la app en marcha se llega por su router (App.tsx), que pregunta antes de dejar algo a medias. Cambiar la dirección
 * a mano se lo salta y lo pierde: solo vale al arrancar, cuando aún no hay router.
 */
let travel: ((path: string) => void) | null = null;
export function shareThrough(go: (path: string) => void): () => void {
  travel = go;
  return () => {
    if (travel === go) travel = null;
  };
}
function arrive(win: Pick<Win, 'location'>): void {
  if (travel === null) win.location.hash = SHARE_PATH;
  else travel(SHARE_PATH);
}

/** La app de Android lo recibe sin pasar por la dirección (app/native.ts). */
export function deliverSharedText(text: string, win: Pick<Win, 'location' | 'sessionStorage'> = window): void {
  if (keep(text, win) || failed !== null) arrive(win);
}

/** `null`: Android no pudo leer el archivo. `'big'`: no lo copió por su tamaño. */
export function deliverSharedFile(file: SharedFile | 'big' | null, win: Pick<Win, 'location'> = window): void {
  // Uno que aún esperaba (la contraseña, por ejemplo) cede el sitio, y se dice.
  waitingFile = typeof file === 'string' || file === null ? null : { ...file, more: file.more + (waitingFile === null ? 0 : waitingFile.more + 1) };
  failed = file === null ? 'read' : file === 'big' ? 'big' : null;
  arrive(win);
}

/** Lo que espera, una sola vez: el archivo, o el texto (que se queda en `peekSharedText` hasta que alguien lo lea). */
export async function collectShared(win: Win = window, stored: CacheStorage | undefined = globalThis.caches): Promise<{ file: SharedFile } | { text: string } | { failed: ShareFailure } | null> {
  const gaveUp = () => {
    const why = failed;
    failed = null;
    return why === null ? null : { failed: why };
  };
  const early = gaveUp();
  if (early !== null) return early;
  if (waitingFile !== null) {
    const file = waitingFile;
    waitingFile = null;
    return { file };
  }
  try {
    if (stored !== undefined && (await stored.has(SHARED_CACHE))) {
      const cache = await stored.open(SHARED_CACHE);
      const [request] = await cache.keys();
      const response = request === undefined ? undefined : await cache.match(request);
      if (request !== undefined && response !== undefined) {
        if (request.url.endsWith('/texto')) keep(await response.text(), win);
        else {
          const type = response.headers.get('content-type') ?? '';
          const file = new File([await response.blob()], decodeURIComponent(response.headers.get('x-nombre') ?? ''), { type });
          await stored.delete(SHARED_CACHE);
          return { file: { file, more: Number(response.headers.get('x-mas') ?? 0) } };
        }
      }
      await stored.delete(SHARED_CACHE);
    }
  } catch {
    return { failed: 'read' };
  }
  const late = gaveUp();
  if (late !== null) return late;
  const text = peekSharedText(win);
  return text === null ? null : { text };
}

/** ¿Es una foto? Hay apps que la mandan sin decir de qué tipo es. */
export const isPhoto = (file: { type: string; name?: string }): boolean =>
  file.type.startsWith('image/') || ((file.type === '' || file.type === 'application/octet-stream') && /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp)$/i.test(file.name ?? ''));

/** Dónde se abre un archivo compartido: una foto es un recibo que anotar; lo demás trae movimientos o un libro. */
export function sharedPath(lastWorkspace: string | null, file: { type: string; name: string }): string {
  if (lastWorkspace === null) return /\.(json|cuadra|zip)$/i.test(file.name) ? '/respaldo' : '/';
  return `/e/${lastWorkspace}/${isPhoto(file) ? 'nuevo' : 'importar'}`;
}

/** ¿Una lista o una tabla copiada, y no la frase de un movimiento? */
export function looksLikeList(text: string): boolean {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length > 1 && lines.every((line) => line.includes('\t'))) return true;
  return lines.length > 2 && lines.filter((line) => /\d/.test(line)).length * 2 > lines.length;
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

/** Para el formulario de un movimiento, que no lee más que esto. */
export function trimSharedText(win: Win = window): void {
  keep((peekSharedText(win) ?? '').slice(0, MAX_TEXT), win);
}

/** Ya está en su pantalla: se olvida. */
export function clearSharedText(win: Win = window): void {
  waiting = null;
  store(win, null);
}
