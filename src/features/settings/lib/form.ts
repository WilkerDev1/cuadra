// El formulario de Nuevo tal como lo trajo la plantilla: para saber si algo cambió y para volver a él.
import type { Field, Id } from '../../../core';

export interface FormShape {
  /** Los campos que salen, en su orden. */
  shown: Id[];
  hidden: Id[];
}

type Known = Pick<Field, 'id' | 'key' | 'active'>;

export const shapeOf = (fields: readonly Known[]): FormShape => ({
  shown: fields.filter((f) => f.active).map((f) => f.id),
  hidden: fields.filter((f) => !f.active).map((f) => f.id),
});

/**
 * Cómo venía: los de la plantilla, todos y en su orden; detrás, los que el espacio creó y tenga puestos. Sin plantilla
 * (o de una que ya no está) no hay a qué volver: queda como está.
 */
export function bornShape(fields: readonly Known[], templateKeys: readonly string[]): FormShape {
  const own = templateKeys.flatMap((key) => fields.find((f) => f.key === key) ?? []);
  if (own.length === 0) return shapeOf(fields);
  const rest = fields.filter((f) => !own.includes(f));
  return { shown: [...own, ...rest.filter((f) => f.active)].map((f) => f.id), hidden: rest.filter((f) => !f.active).map((f) => f.id) };
}

export const sameShape = (a: FormShape, b: FormShape): boolean => a.shown.join() === b.shown.join();
