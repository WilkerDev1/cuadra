// La categoría de un movimiento, de una fila de presupuesto o de un grupo del resumen, con su icono. Donde solo se sabe
// su id se busca aquí: así su clave de plantilla y su color cuentan igual en todas las pantallas.
import { useMemo, type ReactNode } from 'react';
import type { Field, FieldOption, FieldValues, Id } from '../../core';
import { CategoryMark, type CategoryMarkProps } from '../../ui';
import { useFields } from './hooks';

/** La opción de categoría que llevan estos valores, si alguna. */
export function categoryIn(values: FieldValues, fields: readonly Field[]): FieldOption | null {
  for (const f of fields) {
    if (f.role !== 'category') continue;
    const v = values[f.id];
    const option = v?.type === 'list' ? f.options.find((o) => o.id === v.optionId) : undefined;
    if (option !== undefined) return option;
  }
  return null;
}

/** Todas las categorías por su id, también las que ya no se usan. */
export function useCategories(): ReadonlyMap<Id, FieldOption> {
  const fields = useFields({ includeInactive: true }).data;
  return useMemo(() => new Map((fields ?? []).filter((f) => f.role === 'category').flatMap((f) => f.options.map((o) => [o.id, o] as const))), [fields]);
}

/** De los valores de un movimiento a su categoría. */
export function useCategoryIn(): (values: FieldValues) => FieldOption | null {
  const fields = useFields({ includeInactive: true }).data;
  return (values) => categoryIn(values, fields ?? []);
}

/** El distintivo de una opción de lista: siempre en las categorías; en las demás listas, solo si alguien le puso color. */
export function optionMark(field: Pick<Field, 'role'>, option: FieldOption, size?: CategoryMarkProps['size']): ReactNode {
  return field.role === 'category' || option.color !== null ? <CategoryMark category={option} {...(size === undefined ? {} : { size })} /> : undefined;
}

/** El icono de una categoría por su id. Lo que no es una categoría (una cuenta, «sin categoría») no lleva. */
export function CategoryIcon({ id, ...rest }: { id: Id | null } & Omit<CategoryMarkProps, 'category'>) {
  const category = useCategories().get(id ?? '');
  return category === undefined ? null : <CategoryMark category={category} {...rest} />;
}
