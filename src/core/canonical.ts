// Por quién cuenta una opción que se fusionó con otra. Fusionar no toca lo cerrado ni lo emitido: eso conserva la
// opción que tenía y aquí se dice a quién se suma. `mergedIntoId` no hace cadenas (mergeOptions las aplana): un salto.
import type { Id } from './types';

type Merged = ReadonlyMap<Id, { mergedIntoId: Id | null }>;

export const canonicalOf = (options: Merged, id: Id): Id => options.get(id)?.mergedIntoId ?? id;

/** Las opciones pedidas con las que absorbieron: con esto se busca lo de una persona, aunque parte siga en la vieja. */
export function withMerged(options: Merged, ids: readonly Id[]): Id[] {
  const wanted = new Set(ids);
  for (const [id, o] of options) if (o.mergedIntoId !== null && wanted.has(o.mergedIntoId)) wanted.add(id);
  return [...wanted];
}
