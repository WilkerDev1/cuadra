// Claves del plan de ejemplo → ids del espacio recién creado. Lo comparten los dos sembradores (demo.ts y
// demo-extras.ts).
import type { DemoTax, DemoValue, DemoValues } from '../demo/plan';
import { DomainError } from '../errors';
import type { TemplateKeyMap } from '../recipes';
import type { FieldType, FieldValue, FieldValues, Id, IsoDate, Tax } from '../types';

/** Con la forma de las plantillas (opciones como 'campo.opción'). */
export interface Keys extends TemplateKeyMap {
  types: Record<string, FieldType>;
}

export function lookup(map: Record<string, Id>, key: string, entity: string): Id {
  const id = Object.hasOwn(map, key) ? map[key] : undefined;
  if (id === undefined) throw new DomainError('not_found', { entity, key });
  return id;
}

export function fieldValue(keys: Keys, fieldKey: string, v: DemoValue): { fieldId: Id; value: FieldValue } {
  const fieldId = lookup(keys.fields, fieldKey, 'field');
  switch (keys.types[fieldKey]) {
    case 'list':
      return { fieldId, value: { type: 'list', optionId: lookup(keys.options, `${fieldKey}.${String(v)}`, 'option') } };
    case 'number':
      if (typeof v !== 'number') throw new DomainError('field_value_type_mismatch', { field: fieldKey });
      return { fieldId, value: { type: 'number', value: v } };
    case 'date':
      return { fieldId, value: { type: 'date', value: String(v) } };
    case 'bool':
      return { fieldId, value: { type: 'bool', value: v === true } };
    default:
      return { fieldId, value: { type: 'text', value: String(v) } };
  }
}

export function toValues(keys: Keys, vs: DemoValues | undefined): FieldValues {
  const out: FieldValues = {};
  for (const [k, v] of Object.entries(vs ?? {})) {
    const { fieldId, value } = fieldValue(keys, k, v);
    out[fieldId] = value;
  }
  return out;
}

const STARTS: Record<DemoTax, string> = { itbis: 'itbis_18', itbis_reducido: 'itbis_16', exento: 'itbis_exento', ret_itbis_30: 'ret_itbis_30', ret_itbis_100: 'ret_itbis_100', ret_isr: 'ret_isr_' };

/** La tasa del juego de impuestos que valía ese día. */
export function taxOn(taxes: readonly Tax[], code: DemoTax, date: IsoDate): Id {
  const found = taxes.find(
    (t) => (code === 'ret_isr' ? t.key?.startsWith(STARTS[code]) === true && t.rateBp >= 1000 : t.key === STARTS[code]) && (t.from === null || t.from <= date) && (t.to === null || t.to >= date),
  );
  if (found === undefined) throw new DomainError('not_found', { entity: 'tax', code, date });
  return found.id;
}
