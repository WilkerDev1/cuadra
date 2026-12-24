// Lo que Informes lee. El informe se arma entero en el núcleo.
import { CLOSING_TABLES, def, filteredTables } from '../../app/data/queryDefs';
import type { Id, ReportRecipe } from '../../core';

export const reportsDefs = {
  /** `recipe` null: todavía no hay qué armar (la consulta va apagada). */
  build: (ws: Id, recipe: ReportRecipe | null) =>
    def(['reports.build', ws, recipe], filteredTables(recipe?.filter ?? {}), (c) => {
      if (recipe === null) throw new Error('sin receta');
      return c.reports.build(ws, recipe);
    }),
  /** Los que ya salieron con su código. */
  issued: (ws: Id) => def(['reports.issued', ws], CLOSING_TABLES, (c) => c.integrity.issued(ws)),
};
