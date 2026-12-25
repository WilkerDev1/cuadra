// Qué impuestos se proponen: una sola regla para el formulario, los fijos, importar y la factura. Pura; el contexto lo
// lee `loadTaxDefaults` (services/taxes.ts).
import { electronicExempts } from './fiscal/do/withholding';
import { taxInForce, type TaxRules } from './tax-math';
import type { Direction, Id, IsoDate } from './types';

export interface TaxHint {
  direction: Direction;
  /** null: aún sin fecha; vale la tasa que sigue vigente. */
  date: IsoDate | null;
  categoryOptionId?: Id | null;
  contactId?: Id | null;
  /** El comprobante escrito: a quien factura con e-CF no se le propone la retención del 30 % (Norma 02-26). */
  voucher?: string | null;
}

export interface TaxDefaults {
  rules: TaxRules;
  /** Los puestos a mano en cada categoría. */
  own: ReadonlyMap<string, readonly Id[]>;
  /** Los que llevó el último movimiento de cada categoría, de cada contacto y de los dos juntos. */
  last: ReadonlyMap<string, readonly Id[]>;
}

export const NO_TAX_DEFAULTS: TaxDefaults = { rules: new Map(), own: new Map(), last: new Map() };

const ANY = '*';
const keyOf = (direction: Direction, category: Id | null, contact: Id | null): string => `${direction}|${category ?? ''}|${contact ?? ''}`;

/** `last`: del más reciente al más viejo. */
export function taxDefaultsOf(
  rules: TaxRules,
  own: ReadonlyArray<{ optionId: Id; direction: Direction; taxIds: readonly Id[] }>,
  last: ReadonlyArray<{ direction: Direction; category: Id | null; contact: Id | null; taxIds: readonly Id[] }>,
): TaxDefaults {
  const seen = new Map<string, readonly Id[]>();
  for (const { direction, category, contact, taxIds } of last) {
    for (const key of [keyOf(direction, category, contact), keyOf(direction, category, ANY), keyOf(direction, ANY, contact)]) if (!seen.has(key)) seen.set(key, taxIds);
  }
  return { rules, own: new Map(own.map((o) => [keyOf(o.direction, o.optionId, null), o.taxIds])), last: seen };
}

/**
 * Por orden:
 *   1. los del último movimiento con esa categoría y ese contacto, si llevaba alguno (a esta persona se le retiene);
 *   2. los que la categoría tiene puestos para ese sentido;
 *   3. la costumbre: los del último movimiento con esa categoría o, sin categoría, con ese contacto.
 * Cada uno con la tasa que vale en su fecha.
 */
export function usualTaxes(d: TaxDefaults, { direction, date, categoryOptionId, contactId, voucher }: TaxHint): Id[] {
  const category = categoryOptionId ?? null;
  const contact = contactId ?? null;
  if (d.rules.size === 0 || (category === null && contact === null)) return [];
  const own = category === null ? [] : (d.own.get(keyOf(direction, category, null)) ?? []);
  const together = contact === null ? undefined : d.last.get(keyOf(direction, category ?? ANY, contact));
  const personal = together !== undefined && together.length > 0;
  const ids = own.length > 0 && !personal ? own : (together ?? (category === null ? undefined : d.last.get(keyOf(direction, category, ANY))) ?? []);
  const exempt = date !== null && electronicExempts((voucher ?? '').trim().toUpperCase(), date);
  return [...new Set(ids.flatMap((id) => taxInForce(d.rules, id, date ?? '9999-12-31') ?? []))].filter((id) => !exempt || d.rules.get(id)?.key !== 'ret_itbis_30');
}
