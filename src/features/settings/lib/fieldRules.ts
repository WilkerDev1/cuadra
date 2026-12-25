// Reglas puras de la pantalla de campos: qué se ofrece y cuándo, sin tocar datos.
import { normalizeSearch } from '../../../core';
import type { AppliesTo, Field, FieldOption, FieldRole, FieldType, OptionUse } from '../../../core';

export const FIELD_TYPES: readonly FieldType[] = ['text', 'number', 'date', 'list', 'bool'];
export const APPLIES_OPTIONS: readonly AppliesTo[] = ['both', 'in', 'out'];
/** De qué puede hacer cada tipo. `reconciled` queda fuera: lo maneja la conciliación, no el usuario. */
const ROLES: Partial<Record<FieldType, readonly FieldRole[]>> = {
  list: ['category', 'contact', 'fund', 'cost_center', 'payment_method'],
  text: ['reference'],
  number: ['reference'],
};

/** De qué puede hacer este campo: lo que va con su tipo y no hace ya otro campo activo. Vacío si no hay nada que elegir. */
export function rolesFor(field: Pick<Field, 'id' | 'type' | 'role'>, fields: readonly Pick<Field, 'id' | 'role' | 'active'>[]): FieldRole[] {
  if (field.role === 'reconciled') return [];
  const taken = new Set(fields.filter((f) => f.active && f.id !== field.id).map((f) => f.role));
  const free = (ROLES[field.type] ?? []).filter((r) => r === field.role || !taken.has(r));
  return field.role === null || free.includes(field.role) ? free : [field.role, ...free];
}

export interface Split<T> {
  active: T[];
  inactive: T[];
}

/** Activos primero (en su orden) y los inactivos aparte, también en su orden. */
export function splitActive<T extends { active: boolean }>(items: readonly T[]): Split<T> {
  return { active: items.filter((i) => i.active), inactive: items.filter((i) => !i.active) };
}

export interface FieldUsage {
  total: number;
  active: number;
  voided: number;
  elsewhere?: boolean;
}

/** Solo se borra lo que nunca se usó: ni en un anulado, ni en un fijo, ni en una deuda. */
export function canDeleteField(usage: FieldUsage | undefined): boolean {
  return usage !== undefined && usage.total === 0 && usage.elsewhere !== true;
}

/** Lo que había en lo que cambia un parche, y nada más: deshacerlo no puede llevarse lo que se cambió después. */
export const valuesBefore = <T extends object>(current: T, patch: Partial<T>): Partial<T> =>
  Object.fromEntries((Object.keys(patch) as Array<keyof T>).map((k) => [k, current[k]])) as Partial<T>;

/** Lo que no sale en la cuenta no lo usa nadie. */
export const NO_USE: OptionUse = { movements: 0, elsewhere: false };

/** Una opción se borra solo si nadie la usa y no es resto de una fusión. */
export function canDeleteOption(option: Pick<FieldOption, 'mergedIntoId'>, use: OptionUse | undefined): boolean {
  return use !== undefined && use.movements === 0 && !use.elsewhere && option.mergedIntoId === null;
}

/** Lo fusionado no vuelve: sus movimientos ya son de la otra opción. */
export function canReactivateOption(option: Pick<FieldOption, 'active' | 'mergedIntoId'>): boolean {
  return !option.active && option.mergedIntoId === null;
}

/** Etiqueta comparable: sin tildes ni mayúsculas, igual que el núcleo. */
export const labelKey = (label: string): string => normalizeSearch(label);

/** ¿Hay otro campo activo (distinto de `exceptId`) con el mismo nombre? El núcleo lo rechaza igual; esto avisa antes. */
export function findDuplicateLabel(label: string, others: readonly Pick<Field, 'id' | 'label' | 'active'>[], exceptId?: string): boolean {
  const wanted = labelKey(label);
  if (wanted === '') return false;
  return others.some((o) => o.active && o.id !== exceptId && labelKey(o.label) === wanted);
}

/** Las opciones que se ven con lo escrito, si ya hay una que se llama así, y si están todas a la vista. */
export function findOptions(options: readonly FieldOption[], text: string): { options: FieldOption[]; exact: boolean; all: boolean } {
  const wanted = labelKey(text);
  if (wanted === '') return { options: [...options], exact: false, all: true };
  return { options: options.filter((o) => labelKey(o.label).includes(wanted)), exact: options.some((o) => labelKey(o.label) === wanted), all: false };
}
