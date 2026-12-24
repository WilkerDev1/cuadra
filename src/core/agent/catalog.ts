// El catálogo como dato: lo que necesita quien ofrece las herramientas sin poder importar TypeScript. `pnpm build` lo
// escribe en `catalogo.json`. Ni fechas ni nada del equipo: con el mismo código sale igual byte a byte.
import { SPACE_PROPERTY } from './session';
import { TOOLS } from './tools';

export const renderCatalog = (): string =>
  `${JSON.stringify(
    {
      // Se añade a `inputSchema.properties` cuando la conexión tiene varios libros; obligatorio salvo con `anySpace`.
      espacio: SPACE_PROPERTY,
      tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, risk: t.risk, modules: t.modules ?? [], anySpace: t.anySpace === true, inputSchema: t.input })),
    },
    null,
    2,
  )}\n`;
