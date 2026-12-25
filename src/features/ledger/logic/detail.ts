// Lo que la ficha de un movimiento enseña y deja hacer, sin React. Lo que no se puede sale de `locks`: aquí no se
// decide ninguna regla del libro, solo cómo se dice.
import type { EntityRef, Field, FieldValue, Id, IsoDate, Lock, Related, Transaction, TxFilter } from '../../../core';
import { barriersOf } from '../../../app/record/relations';

export { canSplit, verbsOf, type DetailVerb, type Verbs } from '../../../app/record/verbs';

export interface Notice {
  code: string;
  ref: EntityRef | null;
  paperMonth?: string;
  /** Se puede corregir algo (categoría, notas), aunque no el dinero ni la fecha. */
  partly: boolean;
}

/** Por qué no se puede, dicho antes de intentarlo. Lo que solo atañe a «Tipo» o a «Dividir» se dice al llegar allí. */
export function noticesOf(locks: readonly Lock[]): Notice[] {
  return barriersOf(locks)
    .filter((b) => b.code !== 'split_mismatch' && (b.ops.includes('amount') || b.ops.includes('void') || b.ops.includes('restore')))
    .map((b) => ({ code: b.code, ref: b.ref, ...(b.paperMonth === undefined ? {} : { paperMonth: b.paperMonth }), partly: b.code !== 'period_closed' && !b.ops.includes('restore') }));
}

/** Anularlo cambia algo que ya se dio por contado o por cobrado: se pregunta antes. Lo demás se deshace con un toque. */
export function voidConsequence(related: readonly Related[]): { key: 'count' | 'invoice'; related: Related } | null {
  const count = related.find((r) => r.role === 'adjusts' && r.ref.type === 'count');
  if (count !== undefined) return { key: 'count', related: count };
  const invoice = related.find((r) => r.ref.type === 'invoice' && !r.voided);
  return invoice === undefined ? null : { key: 'invoice', related: invoice };
}

/** Los campos que nadie llenó y vale la pena ofrecer: la persona y las listas. Una fecha o un número sin poner no falta. */
export function emptyFields(tx: Pick<Transaction, 'kind' | 'direction' | 'values'>, fields: readonly Field[]): Field[] {
  if (tx.kind !== 'income' && tx.kind !== 'expense') return [];
  return fields
    .filter((f) => f.active && f.role !== 'category' && f.type === 'list' && tx.values[f.id] === undefined && (f.appliesTo === 'both' || f.appliesTo === tx.direction))
    .sort((a, b) => Number(b.role === 'contact') - Number(a.role === 'contact'));
}

/** Los doce meses que terminan en el de `today`, enteros. */
export function yearTo(today: IsoDate): { from: IsoDate; to: IsoDate } {
  const [y = 0, m = 1] = today.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 12, 1)).toISOString().slice(0, 10);
  return { from, to: monthOf(today).to };
}

/** El mes de un día, entero: a donde lleva tocar una categoría de ese día. */
export function monthOf(date: IsoDate): { from: IsoDate; to: IsoDate } {
  const [y = 0, m = 1] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${date.slice(0, 7)}-01`, to: `${date.slice(0, 7)}-${String(last).padStart(2, '0')}` };
}

/** A qué movimientos lleva el valor de un campo: los del mes con la misma categoría; los de una persona, todos. */
export function sameValueFilter(field: Pick<Field, 'id' | 'role'>, value: FieldValue, date: IsoDate): TxFilter | null {
  if (value.type !== 'list') return null;
  return { period: field.role === 'contact' ? { preset: 'all' } : monthOf(date), fields: [{ fieldId: field.id, op: 'any_of', optionIds: [value.optionId] }] };
}

/** ¿Le falta la categoría? La misma regla que el filtro «Por completar» del núcleo. */
export function lacksCategory(tx: Pick<Transaction, 'kind' | 'direction' | 'status' | 'values'>, fields: readonly Field[], related: readonly Related[]): Id | null {
  if (tx.status === 'voided' || (tx.kind !== 'income' && tx.kind !== 'expense')) return null;
  const categories = fields.filter((f) => f.role === 'category');
  if (categories.some((f) => tx.values[f.id] !== undefined)) return null;
  if (related.some((r) => r.ref.type === 'debt' || r.role === 'adjusts')) return null;
  return categories.find((f) => f.active && (f.appliesTo === 'both' || f.appliesTo === tx.direction))?.id ?? null;
}
