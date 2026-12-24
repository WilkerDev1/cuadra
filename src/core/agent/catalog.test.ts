import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderCatalog } from './catalog';
import { READ_TOOLS, WRITE_TOOLS } from './coverage';

describe('catalogo.json', () => {
  it('está al día, byte a byte (si falla: pnpm build)', () => {
    expect(readFileSync(new URL('./catalogo.json', import.meta.url), 'utf8')).toBe(renderCatalog());
  });

  it('trae cada herramienta con su esquema, y sale igual cada vez', () => {
    const catalog = JSON.parse(renderCatalog()) as { espacio: object; tools: { name: string; inputSchema: { type: string } }[] };
    // Las de leer, las de escribir que ya están (en el orden de coverage.ts) y la de abrir una pantalla.
    const pending: readonly string[] = ['sanes', 'facturar', 'planificar', 'traer_estado_de_cuenta', 'contar_caja', 'organizar_libro', 'responder_al_contador'];
    expect(catalog.tools.map((t) => t.name)).toEqual([...READ_TOOLS, ...WRITE_TOOLS.filter((t) => !pending.includes(t)), 'abrir_en_pantalla']);
    expect(catalog.tools.every((t) => t.inputSchema.type === 'object')).toBe(true);
    expect(renderCatalog()).toBe(renderCatalog());
  });
});
