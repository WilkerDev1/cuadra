import type { APIRoute } from 'astro';
import { guidePages } from '../lib/guide';
import { absolute } from '../lib/site';

export const GET: APIRoute = async () => {
  const fixed = ['', 'docs/', 'descargar/', 'novedades/', 'privacidad/', 'terminos/', 'licencias/'];
  const guide = (await guidePages()).map((page) => `docs/${page.id}/`);
  const urls = [...fixed, ...guide].map((to) => `  <url><loc>${absolute(to)}</loc></url>`).join('\n');
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
    { headers: { 'Content-Type': 'application/xml' } },
  );
};
