import { defineConfig } from 'astro/config';

// Dirección pública del sitio. Es lo único que hay que cambiar si un día hay dominio propio:
// CUADRA_SITE_URL=https://ejemplo.org/ pnpm build:pages
const publicUrl = new URL(process.env['CUADRA_SITE_URL'] ?? 'https://wilkerdev1.github.io/cuadra/');

export default defineConfig({
  site: publicUrl.origin,
  base: publicUrl.pathname,
  trailingSlash: 'always',
  // Los iconos son los mismos de la app.
  publicDir: '../public',
  devToolbar: { enabled: false },
  // Nada en línea: la CSP solo admite estilos del propio sitio.
  build: { format: 'directory', inlineStylesheets: 'never' },
  vite: { build: { assetsInlineLimit: 0 } },
});
