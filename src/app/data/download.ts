// Archivos que salen de la app (respaldo, CSV, Excel, plantilla, clave de recuperación): guardar y compartir. Un solo
// sitio para todas las features. Al guardar, en el navegador es el selector de archivos si existe y se pide, o una
// descarga; en Tauri, el diálogo nativo «Guardar como» que el arranque registra con `setNativeSaver` (app/data no
// importa `data/**`). Para tablas no hace falta llamar aquí: usa `ExportButton`.
import { useUiStore } from '../state/uiStore';

export type NativeSaver = (suggestedName: string, data: Blob) => Promise<string | null>;

let native: NativeSaver | null = null;

/** Lo llama el arranque cuando el adaptador es Tauri. */
export function setNativeSaver(saver: NativeSaver | null): void {
  native = saver;
}

/** ¿Los archivos salen por el diálogo nativo? */
export function hasNativeSaver(): boolean {
  return native !== null;
}

/** `sent`: se lanzó una descarga normal del navegador, que nunca dice si el archivo llegó. */
export type SaveOutcome = 'saved' | 'sent' | 'cancelled';

interface SaveHandle {
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
}
type SavePicker = (opts: { suggestedName: string; types?: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<SaveHandle>;

function savePicker(): SavePicker | undefined {
  const picker = (globalThis as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  return typeof picker === 'function' ? (picker as SavePicker) : undefined;
}

export interface SaveOptions {
  /**
   * Preguntar dónde guardarlo si el navegador sabe. Para lo que importa saber si se guardó de verdad (un respaldo):
   * una descarga normal nunca lo dice. Es la descripción que enseña el selector.
   */
  ask?: string;
}

/**
 * Entrega `blob` como archivo `name`. `saved`: escrito. `cancelled`: la persona cerró el diálogo sin guardar. `sent`:
 * quedó en manos del navegador. Si se eligió sitio y no se pudo escribir (disco lleno), lanza.
 */
export async function saveFile(blob: Blob, name: string, opts: SaveOptions = {}): Promise<SaveOutcome> {
  if (native !== null) return (await native(name, blob)) === null ? 'cancelled' : 'saved';
  const picker = opts.ask === undefined ? undefined : savePicker();
  if (picker !== undefined) {
    const mime = blob.type.split(';')[0] || 'application/octet-stream';
    const extension = /\.[^.]+$/.exec(name)?.[0];
    let handle: SaveHandle | null = null;
    try {
      handle = await picker({
        suggestedName: name,
        ...(extension === undefined ? {} : { types: [{ description: opts.ask ?? '', accept: { [mime]: [extension] } }] }),
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      // Cualquier otro fallo del selector (iframe, permisos): se intenta la descarga normal.
    }
    if (handle !== null) {
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return 'saved';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revocar en el mismo tick puede cortar la descarga en algunos navegadores.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'sent';
}

/** Igual que `saveFile` con texto. */
export function saveTextFile(text: string, name: string, mime = 'text/plain;charset=utf-8', opts: SaveOptions = {}): Promise<SaveOutcome> {
  return saveFile(new Blob([text], { type: mime }), name, opts);
}

/** ¿Este navegador comparte archivos como este? Depende del tipo: muchos aceptan CSV y no Excel. */
export function canShareFile(name: string, mime: string): boolean {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function' || typeof navigator.share !== 'function') return false;
    return navigator.canShare({ files: [new File([''], name, { type: mime.split(';')[0] ?? mime })] });
  } catch {
    return false;
  }
}

/**
 * Abre el menú de compartir del sistema. `cancelled` si se cierra sin elegir. `blocked`: preparar el archivo tardó más de
 * lo que el navegador concede tras un toque; hace falta otro toque.
 */
export async function shareFile(blob: Blob, name: string, title = name): Promise<'shared' | 'cancelled' | 'blocked'> {
  const file = new File([blob], name, { type: blob.type.split(';')[0] ?? blob.type });
  try {
    await navigator.share({ files: [file], title });
    return 'shared';
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    if (e instanceof DOMException && e.name === 'NotAllowedError') return 'blocked';
    throw e;
  }
}

/** Comparte un texto por el menú del sistema o, donde no lo hay, lo copia. */
export async function shareText(text: string): Promise<'shared' | 'copied' | 'cancelled'> {
  if (typeof navigator.share !== 'function') {
    await navigator.clipboard.writeText(text);
    return 'copied';
  }
  try {
    await navigator.share({ text });
    return 'shared';
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    throw e;
  }
}

/** Nombre de archivo sin caracteres problemáticos: «Informe-Colmado-La-Esquina-noviembre-2026». */
export function fileStem(...parts: readonly string[]): string {
  const clean = parts
    .map((p) =>
      p
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, ''),
    )
    .filter((p) => p !== '');
  return clean.join('-').slice(0, 80).replace(/-+$/, '') || 'informe';
}

/**
 * `saveFile` para quien no trata el error: si no se pudo escribir (disco lleno, carpeta sin permiso) lo dice con un
 * aviso y cuenta como no guardado.
 */
export async function saveFileOrWarn(blob: Blob, name: string): Promise<SaveOutcome> {
  try {
    return await saveFile(blob, name);
  } catch {
    useUiStore.getState().pushToast({ message: 'common.saveFailed', params: { name }, tone: 'warn' });
    return 'cancelled';
  }
}

/** Una dirección local para enseñar un archivo dentro de la app. Quien la pide la suelta al dejar de enseñarlo. */
export function localUrl(blob: Blob): { url: string; release: () => void } {
  const url = URL.createObjectURL(blob);
  return { url, release: () => URL.revokeObjectURL(url) };
}
