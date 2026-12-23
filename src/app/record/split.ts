// Repartir un movimiento entre varias categorías. La primera línea se queda con lo que falta y baja sola, así que mientras
// las demás quepan el reparto siempre cuadra. Enteros en unidad menor.
import type { Field, FieldValue, Id, Minor, SplitPartInput, Transaction } from '../../core';

export interface PartLine {
  /** Solo para la pantalla. */
  key: string;
  /** El movimiento que ya era esta parte. */
  id?: Id;
  optionId: Id | null;
  /** Lo que se le puso; `null` sin escribir o mal escrito. En la primera no se mira. */
  minor: Minor | null;
}

/** `over`: las demás suman más que el total. `few`: hace falta otra parte. `empty`: una parte sin monto. */
export type SplitProblem = 'over' | 'few' | 'empty';

/** Lo que le queda a la primera. Negativo: el reparto se pasa. */
export function restOf(totalMinor: Minor, lines: readonly PartLine[]): Minor {
  return lines.slice(1).reduce((left, l) => left - (l.minor ?? 0), totalMinor);
}

export function problemOf(totalMinor: Minor, lines: readonly PartLine[]): SplitProblem | null {
  if (lines.length < 2) return 'few';
  const rest = restOf(totalMinor, lines);
  if (rest < 0) return 'over';
  return rest === 0 || lines.slice(1).some((l) => l.minor === null || l.minor <= 0) ? 'empty' : null;
}

const optionOf = (values: Readonly<Record<Id, FieldValue | null>>, fieldId: Id | undefined): Id | null => {
  const v = fieldId === undefined ? undefined : values[fieldId];
  return v?.type === 'list' ? v.optionId : null;
};

/** Las líneas de lo que ya hay: las partes de una compra dividida, o el movimiento entero y otra por llenar. */
export function linesOf(parts: readonly Pick<Transaction, 'id' | 'values' | 'amountMinor'>[], category: Pick<Field, 'id'> | undefined): PartLine[] {
  const lines = parts.map((p): PartLine => ({ key: p.id, id: p.id, optionId: optionOf(p.values, category?.id), minor: p.amountMinor }));
  return lines.length > 1 ? lines : [...lines, { key: 'new-1', optionId: null, minor: null }];
}

/** Las líneas de un reparto que se vuelve a anotar: las mismas partes, sin ser las de nadie todavía. */
export function linesOfDraft(parts: readonly SplitPartInput[], category: Pick<Field, 'id'> | undefined): PartLine[] {
  return parts.map((p, i) => ({ key: `part-${i}`, optionId: optionOf(p.values ?? {}, category?.id), minor: p.amountMinor }));
}

/** Lo que recibe el núcleo. Con un problema sin resolver no se llama. */
export function toParts(totalMinor: Minor, lines: readonly PartLine[], category: Pick<Field, 'id'> | undefined): SplitPartInput[] {
  return lines.map((l, i) => ({
    ...(l.id === undefined ? {} : { id: l.id }),
    amountMinor: i === 0 ? restOf(totalMinor, lines) : (l.minor ?? 0),
    ...(category === undefined ? {} : { values: { [category.id]: l.optionId === null ? null : { type: 'list' as const, optionId: l.optionId } } }),
  }));
}
