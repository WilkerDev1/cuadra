// Las fotos de una hoja a medias. No caben en el borrador ni son todavía del libro: esperan en el almacén del navegador,
// en este aparato, hasta que la hoja se guarda o se vacía. Donde no lo hay, duran lo que la pantalla abierta.
import type { Id } from '../../../core';

const CACHE = 'cuadra-papel';
const memory = new Map<string, File>();

type Store = Pick<CacheStorage, 'open'>;
const store = (): Store | undefined => globalThis.caches;
const path = (ws: Id, id: string) => `/papel/${encodeURIComponent(ws)}/${encodeURIComponent(id)}`;

export async function keepPaper(ws: Id, id: string, file: File, stored = store()): Promise<void> {
  memory.set(path(ws, id), file);
  try {
    const cache = await stored?.open(CACHE);
    await cache?.put(path(ws, id), new Response(file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-name': encodeURIComponent(file.name) } }));
  } catch {
    // Sin sitio o sin permiso: sigue en memoria mientras la app esté abierta.
  }
}

export async function findPaper(ws: Id, id: string, stored = store()): Promise<File | null> {
  const known = memory.get(path(ws, id));
  if (known !== undefined) return known;
  try {
    const hit = await (await stored?.open(CACHE))?.match(path(ws, id));
    if (hit === undefined) return null;
    const type = hit.headers.get('content-type') ?? '';
    const file = new File([await hit.blob()], decodeURIComponent(hit.headers.get('x-name') ?? 'foto'), { type });
    memory.set(path(ws, id), file);
    return file;
  } catch {
    return null;
  }
}

/** Deja solo las que la hoja sigue usando. */
export async function prunePapers(ws: Id, keep: ReadonlySet<string>, stored = store()): Promise<void> {
  const mine = path(ws, '');
  const kept = new Set([...keep].map((id) => path(ws, id)));
  for (const key of [...memory.keys()]) if (key.startsWith(mine) && !kept.has(key)) memory.delete(key);
  try {
    const cache = await stored?.open(CACHE);
    for (const request of (await cache?.keys()) ?? []) {
      const { pathname } = new URL(request.url, 'https://x.invalid');
      if (pathname.startsWith(mine) && !kept.has(pathname)) await cache!.delete(request);
    }
  } catch {
    // Lo que no se pueda borrar ahora se borra al vaciar la siguiente hoja.
  }
}
