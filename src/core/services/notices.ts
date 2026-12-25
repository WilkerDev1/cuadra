// De qué hay que avisar en los próximos días, en todos los espacios que avisan. Solo lee: programar y mostrar es de la app
// (`app/notices`), y lo que ya sonó vive allí. Los avisos no escuchan hechos: se recalculan del libro, así uno perdido no
// deja nada colgado.
import { addDays } from '../dates';
import { PLAN_DAYS, ringsBetween, type Ring } from '../notices/rings';
import { readTx, type CoreDeps } from '../uow';
import { datedSource, loudSpaces } from './attention';

export interface NoticesService {
  /** De hoy a 35 días, en orden. Lo de la instalación (el respaldo), una sola vez. */
  rings(): Promise<Ring[]>;
}

export function createNoticesService(deps: CoreDeps): NoticesService {
  return {
    async rings() {
      const today = deps.clock.today();
      const out: Ring[] = [];
      for (const { id } of await loudSpaces(deps.driver)) {
        const source = await readTx(deps, (tx) => datedSource(tx, id, deps.clock, PLAN_DAYS));
        if (source !== null) out.push(...ringsBetween({ workspaceId: id, ...source }, today, addDays(today, PLAN_DAYS - 1)));
      }
      const shared = new Set<string>();
      return out
        .filter((r) => r.workspaceId !== null || (!shared.has(`${r.key}|${r.on}`) && shared.add(`${r.key}|${r.on}`)))
        .sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
    },
  };
}
