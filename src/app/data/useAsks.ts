// ¿Se pregunta aquí? Donde alguien revisa el libro: las copias y los negocios que declaran.
import { useModule } from '../registry/hooks';
import { useWorkspaceId } from './hooks';
import { queryDefs } from './queryDefs';
import { useCuadraQuery } from './useCuadraQuery';

export function useAsks(): boolean {
  const copy = useCuadraQuery(queryDefs.bookCopy(useWorkspaceId())).data;
  const declares = useModule('taxes');
  return declares || (copy !== undefined && copy !== null);
}
