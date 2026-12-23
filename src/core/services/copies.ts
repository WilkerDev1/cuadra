// Copias de seguridad que Cuadra guarda sola antes de cambiar el libro por otro (restaurar, abrir el libro de un
// cliente encima, migrar). Aquí está la regla de cuántas se quedan; dónde se guardan lo pone cada plataforma
// (contrato en core/ports, almacén en src/data/copies.ts).
import { DomainError } from '../errors';
import type { CopyReason, CopyStore, SafetyCopy } from '../ports';
import type { Id } from '../types';

export type { CopyReason, CopyStore, SafetyCopy } from '../ports';

/** Cuántas se guardan de las que se hacen antes de reemplazar el libro. La más vieja sale cuando la nueva ya sirvió. */
export const MAX_COPIES = 3;
const ROTATED: readonly CopyReason[] = ['restore', 'review'];

export const newestFirst = (a: SafetyCopy, b: SafetyCopy): number => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1);

/** Deja las MAX_COPIES más recientes. Las de otro libro no se tocan nunca: pueden ser lo único que queda de él. */
export async function rotateCopies(store: CopyStore): Promise<void> {
  const rotated = (await store.list()).filter((c) => ROTATED.includes(c.reason)).sort(newestFirst);
  for (const old of rotated.slice(MAX_COPIES)) await store.remove(old.id);
}

/** En memoria: pruebas, y navegadores que no dejan guardar nada (allí tampoco sobrevive el libro). */
export function createMemoryCopyStore(): CopyStore {
  const kept = new Map<Id, { copy: SafetyCopy; file: Blob }>();
  return {
    save: async (copy, file) => void kept.set(copy.id, { copy, file }),
    list: async () => [...kept.values()].map((k) => k.copy).sort(newestFirst),
    async open(id) {
      const found = kept.get(id);
      if (found === undefined) throw new DomainError('not_found', { entity: 'copy', id });
      return found.file;
    },
    remove: async (id) => void kept.delete(id),
  };
}
