// Service worker de relevo. Hasta la 0.1 la app vivía en la raíz del sitio y su service worker (este mismo archivo,
// `sw.js`) atendía toda la raíz. Ahora la raíz es el sitio público y la app está en `app/`, con el suyo.
//
// Solo lo reciben los navegadores que ya tenían el anterior: el sitio nuevo no registra ninguno. Hace tres cosas:
//   1. Antes de relevar al viejo, guarda la app nueva entera, para que nadie se quede sin app si pierde la red.
//   2. No interrumpe: si la app vieja está abierta, espera a que la persona pulse «Actualizar» o la cierre.
//   3. Se queda, muy pequeño, para que las instalaciones que siguen apuntando a la raíz abran la app sin conexión.
//
// `scripts/pages/assemble.ts` rellena la versión y la lista de archivos.
const VERSION = '__VERSION__';
const APP_FILES = ['__APP_FILES__'];

const ROOT = self.registration.scope;
const APP = new URL('app/', ROOT).href;
const OLD_PRECACHE = `workbox-precache-v2-${ROOT}`;
const PREFIX = 'cuadra-relevo-';
const APP_COPY = PREFIX + VERSION;
/** Marca de que la app ya tiene su propio service worker: la copia de aquí sobra. */
const HANDED_OVER = `${PREFIX}hecho`;

const isRoot = (href) => {
  const { origin, pathname } = new URL(href);
  return origin + pathname === ROOT || origin + pathname === `${ROOT}index.html`;
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      if (!(await caches.has(HANDED_OVER))) {
        const copy = await caches.open(APP_COPY);
        await copy.addAll(APP_FILES.map((file) => new Request(new URL(file, APP), { cache: 'no-cache' })));
      }
      // Con la app vieja en la raíz puede haber una anotación a medias: ella misma ofrece «Actualizar». En cualquier
      // otra dirección el service worker viejo enseña una página rota, así que se le releva ya.
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (!pages.some((page) => isRoot(page.url))) await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      const stale = names.filter(
        (name) => name === OLD_PRECACHE || (name.startsWith(PREFIX) && name !== APP_COPY && name !== HANDED_OVER),
      );
      if (names.includes(OLD_PRECACHE)) await reopenBrokenPages();
      await Promise.all(stale.map((name) => caches.delete(name)));
    })(),
  );
});

/** Vuelve a abrir las páginas de `docs/`, `app/`… a las que el service worker viejo respondió con la app vieja. */
async function reopenBrokenPages() {
  for (const page of await self.clients.matchAll({ type: 'window' })) {
    if (isRoot(page.url)) continue;
    const url = new URL(page.url);
    // Navegar a la misma dirección con `#` no recarga: la app se reabre pasando por la raíz, que conserva la ruta.
    const target = url.href.startsWith(APP) ? ROOT + (url.hash.startsWith('#/') ? url.hash : '#/') : url.href.replace(/#.*$/, '');
    // Sin esperar: la navegación no avanza hasta que termine de activarse este service worker.
    page.navigate(target).catch(() => undefined);
  }
}

self.addEventListener('message', (event) => {
  // El botón «Actualizar» de la app vieja.
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
  // La app nueva ya funciona sin conexión por su cuenta (src/app/pwa.ts).
  if (event.data?.type === 'CUADRA_APP_READY') {
    event.waitUntil(caches.open(HANDED_OVER).then(() => caches.delete(APP_COPY)));
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(ROOT)) return;
  const inApp = request.url.startsWith(APP);
  if (request.mode === 'navigate') {
    if (inApp) event.respondWith(fetch(request).catch(() => fromCopy(new URL('index.html', APP).href)));
    // Sin la caché HTTP: durante unos minutos aún tiene la página de la app vieja. La redirección conserva el `#/…`.
    else if (isRoot(request.url)) {
      event.respondWith(fetch(request.url, { cache: 'no-store' }).catch(() => Response.redirect(APP)));
    }
  } else if (inApp) {
    event.respondWith(caches.match(request, { ignoreVary: true }).then((hit) => hit ?? fetch(request)));
  }
});

async function fromCopy(href) {
  return (await caches.match(href, { cacheName: APP_COPY, ignoreVary: true })) ?? Response.error();
}
