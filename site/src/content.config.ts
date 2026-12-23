import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// La guía vive en docs/guia para que se lea igual en GitHub y en el sitio.
const guia = defineCollection({
  loader: glob({ pattern: '*.md', base: '../docs/guia' }),
  schema: z.object({
    titulo: z.string(),
    descripcion: z.string().max(160),
    orden: z.number(),
    /** Un borrador no se publica ni aparece en el mapa del sitio; en desarrollo sí se ve. */
    borrador: z.boolean().default(false),
  }),
});

const legal = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/legal' }),
  schema: z.object({ titulo: z.string(), descripcion: z.string().max(160), actualizado: z.coerce.date() }),
});

const novedades = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/novedades', generateId: ({ entry }) => entry.replace(/\.md$/, '') }),
  schema: z.object({
    version: z.string(),
    /** Sin fecha: todavía en preparación. */
    fecha: z.coerce.date().optional(),
  }),
});

export const collections = { guia, legal, novedades };
