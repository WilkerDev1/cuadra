// Lo que otra app comparte con Cuadra (`share_target` del manifest, por POST). Lo carga el service worker generado
// (`workbox.importScripts` en vite.config.ts) y responde él: ni el archivo ni el texto salen hacia el servidor. Esperan en
// la caché del equipo, y la app los recoge y los borra al abrirse (src/app/state/sharedText.ts, que comparte estos nombres).
const SHARED_CACHE = 'cuadra-compartido';
const MAX_FILE = 200 * 1024 * 1024;

self.addEventListener('fetch', (event) => {
  const { method, url } = event.request;
  if (method !== 'POST' || new URL(url).pathname !== new URL('compartir', self.registration.scope).pathname) return;
  event.respondWith(receiveShared(event.request));
});

async function receiveShared(request) {
  const back = (result) => Response.redirect(`${self.registration.scope}?compartido=${result}`, 303);
  try {
    const form = await request.formData();
    const files = form.getAll('archivos').filter((f) => typeof f !== 'string' && (f.size > 0 || f.name !== ''));
    const text = ['texto', 'titulo'].map((name) => form.get(name)).find((v) => typeof v === 'string' && v.trim() !== '');
    // Uno con algo antes que uno vacío. Vacío y solo también se entrega: Traer dice que no trae nada.
    const file = files.find((f) => f.size > 0) ?? (text === undefined ? files[0] : undefined);
    if (file === undefined && text === undefined) return back('nada');
    if (file !== undefined && file.size > MAX_FILE) return back('grande');
    await caches.delete(SHARED_CACHE);
    const cache = await caches.open(SHARED_CACHE);
    const headers = { 'content-type': (file === undefined ? '' : file.type) || 'application/octet-stream', 'x-nombre': file === undefined ? '' : encodeURIComponent(file.name), 'x-mas': String(Math.max(0, files.length - 1)) };
    await cache.put(new URL(file === undefined ? 'compartido/texto' : 'compartido/archivo', self.registration.scope).href, new Response(file ?? text, { headers }));
    return back('1');
  } catch {
    // Sin espacio o sin caché: se dice, en vez de abrir la app como si nada.
    return back('no');
  }
}
