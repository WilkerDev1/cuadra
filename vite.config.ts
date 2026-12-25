import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, runnerImport, type HtmlTagDescriptor, type IndexHtmlTransformContext, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

/** La CLI de Tauri pone esta variable al compilar para escritorio o Android: allí la web viaja dentro del ejecutable. */
const NATIVE = process.env['TAURI_ENV_PLATFORM'] !== undefined;

/**
 * Política de contenido para la compilación: todo es local (SQLite WASM en un worker, fuentes empaquetadas, logos
 * `data:`), así que nada necesita red y una XSS no podría sacar datos del equipo. `wasm-unsafe-eval` es para compilar
 * sqlite3.wasm; `ipc:`/`ipc.localhost` para la cáscara Tauri. `frame-ancestors` no vale en <meta>: va en las
 * cabeceras del hosting. Solo en build: en desarrollo Vite inyecta scripts en línea (react-refresh).
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "connect-src 'self' ipc: http://ipc.localhost",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * Bloques de la app y del Inicio (la pantalla con la que casi siempre se abre), con lo que importan. Sin esto se
 * descubren en tres viajes seguidos: el bloque principal pide el de la app y este, el de la ruta.
 */
function firstScreenChunks(bundle: NonNullable<IndexHtmlTransformContext['bundle']>): string[] {
  const chunks = Object.values(bundle).filter((c) => c.type === 'chunk');
  const byFile = new Map(chunks.map((c) => [c.fileName, c]));
  const linked = new Set<string>();
  const visit = (file: string, into: Set<string>): void => {
    if (into.has(file)) return;
    into.add(file);
    for (const dep of byFile.get(file)?.imports ?? []) visit(dep, into);
  };
  for (const c of chunks) if (c.isEntry) visit(c.fileName, linked);
  const wanted = new Set<string>();
  for (const c of chunks) if (/\/src\/(app\/App|features\/home\/routes\/Home)\.tsx$/.test(c.facadeModuleId ?? '')) visit(c.fileName, wanted);
  return [...wanted].filter((f) => byFile.has(f) && !linked.has(f));
}

/**
/**
 * Lectores que solo hacen falta con un PDF o una foto en la mano: 2,8 MB (1 MB comprimidos) que mucha gente no usa nunca.
 * Fuera de lo que la app instalada se descarga de entrada; se guardan la primera vez que se abre su pantalla
 * (src/app/data/readers.ts), y desde ahí valen sin conexión.
 */
const READERS = /\/assets\/(lector-pdf|pdf\.worker|pdf\.renderer\.worker|jbig2|openjpeg|qr\.worker|zxing_reader)-[\w-]+\.(js|wasm)$/;

/**
 * Las hojas de estilo, al final de <body>: así la marca de `.boot` (con su estilo en el propio HTML) se pinta sin
 * esperarlas, en vez de una página en blanco mientras bajan. La app no se monta sin ellas: `src/main.tsx`.
 */
function stylesLast(html: string): string {
  const links = html.match(/[ \t]*<link rel="stylesheet"[^>]*>\n?/g) ?? [];
  return links.reduce((out, link) => out.replace(link, ''), html).replace('</body>', `${links.join('')}  </body>`);
}

/**
 * Arranque sin cascada: el worker de SQLite y su .wasm se piden desde el HTML, a la vez que el bloque principal, en
 * lugar de esperar a que este se ejecute y cree el worker. Y la CSP de arriba.
 */
function bootHints(): Plugin {
  let base = './';
  return {
    name: 'cuadra-boot-hints',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(source, ctx) {
        const html = stylesLast(source);
        const tags: HtmlTagDescriptor[] = [
          { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
        ];
        // En la app nativa SQLite es el de Rust: ni worker ni wasm.
        if (NATIVE) return { html, tags };
        const files = Object.keys(ctx.bundle ?? {});
        const wasm = files.find((f) => /(^|\/)sqlite3-[\w-]+\.wasm$/.test(f));
        const worker = files.find((f) => /(^|\/)db\.worker-[\w-]+\.js$/.test(f));
        if (wasm !== undefined) {
          tags.push({ tag: 'link', attrs: { rel: 'preload', href: base + wasm, as: 'fetch', type: 'application/wasm', crossorigin: '' }, injectTo: 'head' });
        }
        if (worker !== undefined) {
          tags.push({ tag: 'link', attrs: { rel: 'preload', href: base + worker, as: 'fetch', crossorigin: '' }, injectTo: 'head' });
        }
        // Detrás del worker y el .wasm: sin el libro abierto, la pantalla no tiene nada que enseñar.
        for (const file of firstScreenChunks(ctx.bundle ?? {})) {
          tags.push({ tag: 'link', attrs: { rel: 'modulepreload', href: base + file, crossorigin: '' }, injectTo: 'head' });
        }
        return { html, tags };
      },
    },
  };
}

/**
 * Las herramientas del asistente en un archivo, para quien no puede importarlas (el puente nativo y la documentación). Va
 * en el repositorio y solo se escribe si cambió; `catalog.test.ts` falla si se quedó atrás.
 */
function agentCatalog(): Plugin {
  const file = fileURLToPath(new URL('./src/core/agent/catalogo.json', import.meta.url));
  return {
    name: 'cuadra-agent-catalog',
    apply: 'build',
    async buildStart() {
      // Con el motor de Vite: el núcleo usa `import.meta.glob`, que en este archivo no existe.
      const { module } = await runnerImport<{ renderCatalog: () => string }>(fileURLToPath(new URL('./src/core/agent/catalog.ts', import.meta.url)));
      const next = module.renderCatalog();
      let now = '';
      try {
        now = readFileSync(file, 'utf8');
      } catch {
        // Todavía no existe.
      }
      if (now !== next) writeFileSync(file, next);
    },
  };
}

export default defineConfig({
  base: './',
  // Versión de package.json para los respaldos (src/app/boot.ts → CuadraDeps.appVersion).
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version) },
  plugins: [
    react(),
    bootHints(),
    agentCatalog(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      // Los archivos de public/ ya entran por globPatterns: sin includeAssets ni los iconos del manifest repetidos.
      includeManifestIcons: false,
      manifest: {
        name: 'Cuadra',
        short_name: 'Cuadra',
        description:
          'Libreta financiera para tu negocio: anota lo que entra y lo que sale, y cuadra tus cuentas sin enredos.',
        lang: 'es',
        dir: 'ltr',
        display: 'standalone',
        orientation: 'any',
        start_url: './',
        scope: './',
        // No cambiar: se resuelve contra el origen, no contra esta carpeta, y por eso las instalaciones de cuando la
        // app vivía en la raíz del sitio se reconocen como la misma app y pasan solas a abrir `/app/`.
        id: './',
        categories: ['finance', 'business', 'productivity'],
        theme_color: '#eff4ec',
        background_color: '#eff4ec',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Compartir un archivo o un texto con Cuadra desde otra app (Android). Por POST, que lo atiende el service worker
        // (public/compartir-sw.js) y no deja nada en la dirección. El teléfono ofrece Cuadra por el tipo del archivo, y hay
        // quien manda un CSV como si fuera un Excel viejo y un OFX sin tipo ninguno.
        share_target: {
          action: './compartir',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'titulo',
            text: 'texto',
            files: [
              {
                name: 'archivos',
                accept: [
                  'image/*', 'application/pdf',
                  'text/csv', 'text/comma-separated-values', 'text/tab-separated-values', 'text/plain', 'text/xml',
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel',
                  'application/json', 'application/zip', 'application/xml', 'application/x-ofx', 'application/octet-stream',
                  '.pdf', '.csv', '.tsv', '.txt', '.xlsx', '.ofx', '.qfx', '.qif', '.sta', '.mt940', '.xml', '.json', '.zip', '.cuadra',
                ],
              },
            ],
          },
        },
        shortcuts: [
          {
            name: 'Anotar entrada',
            short_name: 'Entrada',
            description: 'Anotar dinero que entra',
            url: './#/atajo/entrada',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Anotar salida',
            short_name: 'Salida',
            description: 'Anotar dinero que sale',
            url: './#/atajo/salida',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2,wasm,json}'],
        // sqlite-wasm emite su worker1 y el proxy del VFS "opfs"; Cuadra usa su propio worker con
        // opfs-sahpool, así que no hacen falta sin conexión.
        // Los juegos vietnamita y aborigen de la fuente nunca se descargan para texto en español (unicode-range).
        globIgnores: ['compartir-sw.js', '**/sqlite3-worker1-*.js', '**/sqlite3-opfs-async-proxy-*.js', '**/*vietnamese*', '**/*canadian-aboriginal*', '**/lector-pdf-*', '**/pdf.worker-*', '**/pdf.renderer.worker-*', '**/jbig2-*', '**/openjpeg-*', '**/qr.worker-*', '**/zxing_reader-*'],
        runtimeCaching: [{ urlPattern: READERS, handler: 'CacheFirst', options: { cacheName: 'cuadra-lectores', expiration: { maxEntries: 16 } } }],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        importScripts: ['compartir-sw.js'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  worker: { format: 'es' },
  optimizeDeps: {
    exclude: ['@sqlite.org/sqlite-wasm'],
    // Se cargan con import() perezoso: sin esto, la primera lectura de un .xlsx en desarrollo da «504 Outdated Optimize Dep».
    include: ['read-excel-file/browser', 'read-excel-file/universal', 'write-excel-file/browser', 'write-excel-file/universal', 'papaparse'],
  },
  build: {
    target: 'es2023',
    sourcemap: !NATIVE,
    rolldownOptions: {
      output: {
        // El bloque de entrada solo arranca (boot, loading); React y el núcleo van en bloques propios que se piden
        // en paralelo (modulepreload) y cambian poco entre versiones, así la caché los conserva. La app (router,
        // features, pantallas) ya va aparte por import() (src/app/shell/loadApp.ts).
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 20 },
            // Solo su código: las direcciones de sus decodificadores (`?url`) van con quien las pide. Si cayeran aquí, abrir
            // Traer o Nuevo cargaría pdf.js entero, y sin conexión la pantalla no abriría.
            { name: 'lector-pdf', test: /node_modules[\\/]pdfjs-dist[\\/].+\.mjs$/, priority: 20 },
            // Los libros de ejemplo quedan fuera: solo se piden al cargar uno (src/core/services/demo.ts).
            { name: 'core', test: /src[\\/]core[\\/](?!demo[\\/](?!plan|profiles))|node_modules[\\/]papaparse[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
  server: { port: 5173 },
});
