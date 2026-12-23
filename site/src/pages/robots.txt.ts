import type { APIRoute } from 'astro';
import { absolute } from '../lib/site';

// Los buscadores solo leen robots.txt en la raíz del dominio: hoy, en una subruta de github.io, este archivo no manda.
// Queda listo para el día que haya dominio propio.
export const GET: APIRoute = () =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${absolute('sitemap.xml')}\n`, { headers: { 'Content-Type': 'text/plain' } });
