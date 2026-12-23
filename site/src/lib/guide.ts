import { getCollection, type CollectionEntry } from 'astro:content';
import { path } from './site';

export type GuidePage = CollectionEntry<'guia'>;

/** Páginas publicadas de la guía, en orden. Los borradores solo salen en desarrollo. */
export async function guidePages(): Promise<GuidePage[]> {
  const pages = await getCollection('guia', ({ data }) => import.meta.env.DEV || !data.borrador);
  return pages.sort((a, b) => a.data.orden - b.data.orden);
}

export const guidePath = (page: GuidePage): string => path(`docs/${page.id}/`);

/** Los enlaces entre páginas se escriben `otra.md`, que funciona en GitHub; aquí pasan a la ruta del sitio. */
export function guideHtml(page: GuidePage): string {
  return (page.rendered?.html ?? '').replace(
    /href="(?:\.\/)?([\w-]+)\.md(#[^"]*)?"/g,
    (_all, id: string, hash: string | undefined) => `href="${path(`docs/${id}/`)}${hash ?? ''}"`,
  );
}
