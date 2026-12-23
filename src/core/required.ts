import type { Field, Id } from './types';

/** Los campos que no pueden faltar al anotar (`capture.required`), en el orden del formulario. Un sí/no siempre está contestado. */
export const requiredFields = <F extends Pick<Field, 'id' | 'active' | 'type'>>(fields: readonly F[], required: readonly Id[]): F[] =>
  fields.filter((f) => f.active && f.type !== 'bool' && required.includes(f.id));
