// Lo que se anota con su papel entra de una vez: el movimiento (o el lote), sus fotos o PDF y el comprobante que diga su
// factura, en un solo `compose`. Es una acción en el Historial, un solo «Deshacer» quita las tres cosas y, si una falla,
// no queda nada a medias. Lo usan Nuevo, «Anotar varios» y el QR que se deja leer después de guardar.
import type { ComposedCuadra, Cuadra, Id, Mutation, NewAttachment } from '../../core';
import { prepareAttachment } from '../data/photo';

/** Un archivo que no sirve: cuál, para decirlo. */
export class BadPaper extends Error {
  constructor(
    readonly file: string,
    override readonly cause: unknown,
  ) {
    super(file);
  }
}

const prepared = new WeakMap<File, Promise<NewAttachment>>();
/** De uno en uno: cada foto abierta ocupa decenas de megas. */
let turn: Promise<unknown> = Promise.resolve();

/** Se pide al poner el papel, para que guardar no espere a encoger la foto. Lo que falló se vuelve a intentar. */
export function readyPaper(file: File, prepare: typeof prepareAttachment = prepareAttachment): Promise<NewAttachment> {
  const known = prepared.get(file);
  if (known !== undefined) return known;
  const made = turn.then(() =>
    prepare(file).catch((error: unknown) => {
      prepared.delete(file);
      throw new BadPaper(file.name, error);
    }),
  );
  turn = made.catch(() => undefined);
  prepared.set(file, made);
  return made;
}

export const readyPapers = (files: readonly File[]): Promise<NewAttachment[]> => Promise.all(files.map((file) => readyPaper(file)));

/**
 * `fn` con los servicios de dentro: o entra todo o nada. Sale como cualquier guardado, con el grupo que lo deshace.
 * `join`: el grupo al que se suma lo que llega tarde.
 */
export async function atOnce<T>(cuadra: Pick<Cuadra, 'compose'>, workspaceId: Id, fn: (c: ComposedCuadra) => Promise<T>, join?: Id): Promise<Mutation<{ result: T; group: Id }>> {
  const run = await cuadra.compose(null, fn, { workspaceId, mode: 'commit', expect: null, ...(join === undefined ? {} : { join }) });
  if (run.status !== 'committed') throw new Error(run.status);
  return { value: { result: run.value, group: run.group }, warnings: run.warnings, auditActionId: null };
}
