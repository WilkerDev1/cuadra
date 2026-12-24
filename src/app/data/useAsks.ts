// ¿Se pregunta aquí? En los libros que llevan entre varios: los de un negocio, un despacho o una organización, las copias y
// todo el que declara. En el de la casa no hay a quién.
import { useModule } from '../registry/hooks';
import { useSpaceProfile, useWorkspaceId } from './hooks';
import { queryDefs } from './queryDefs';
import { useCuadraQuery } from './useCuadraQuery';

export function useAsks(): boolean {
  const copy = useCuadraQuery(queryDefs.bookCopy(useWorkspaceId())).data;
  const { templateId } = useSpaceProfile();
  const declares = useModule('taxes');
  return templateId !== 'personal' || declares || (copy !== undefined && copy !== null);
}
