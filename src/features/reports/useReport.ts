import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import type { Id, ReportRecipe } from '../../core';
import { reportsDefs } from './data';

/** Informe armado por el núcleo; se rearma solo cuando cambian los movimientos, cuentas o campos. */
export function useReportDoc(workspaceId: Id, recipe: ReportRecipe | null) {
  return useCuadraQuery({ ...reportsDefs.build(workspaceId, recipe), enabled: recipe !== null, keepPrevious: true });
}
