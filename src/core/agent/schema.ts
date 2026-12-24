// El trozo de JSON Schema que entienden igual todos los proveedores de modelos y MCP: objetos cerrados, listas, texto,
// sí o no, enteros y listas de valores. Sin `number` (el dinero entra escrito), `oneOf`, `nullable` ni `format`.
import { normalizeSearch } from '../text';
import { count, fixed, joined, own, phrase, quote, type Said } from './out';

interface Described {
  readonly description: string;
}
export type Leaf =
  | (Described & { readonly type: 'string'; readonly enum?: readonly string[] })
  | (Described & { readonly type: 'integer' })
  | (Described & { readonly type: 'boolean' });
export type Property = Leaf | (Described & { readonly type: 'array'; readonly items: Leaf | ObjectSchema }) | (Described & ObjectSchema);
export interface ObjectSchema {
  readonly type: 'object';
  readonly description?: string;
  readonly properties: Readonly<Record<string, Property>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

export const text = (description: string) => ({ type: 'string', description }) as const;
/** Lo que en la app cabe más largo que un nombre (una pregunta, su respuesta). Va aparte: lo que se publica no cambia. */
const LONGER = new WeakMap<object, number>();
export const longText = (description: string, max: number) => {
  const property = text(description);
  LONGER.set(property, max);
  return property;
};
export const oneOf = <const V extends readonly string[]>(values: V, description: string) => ({ type: 'string', enum: values, description }) as const;
export const integer = (description: string) => ({ type: 'integer', description }) as const;
export const flag = (description: string) => ({ type: 'boolean', description }) as const;
export const listOf = <const I extends Leaf | ObjectSchema>(items: I, description: string) => ({ type: 'array', items, description }) as const;
export const object = <const P extends Readonly<Record<string, Property>>, const R extends readonly (keyof P & string)[] = readonly []>(properties: P, required?: R) =>
  ({ type: 'object', properties, required: (required ?? []) as R, additionalProperties: false }) as const;

// ── El tipo de lo que entra, sacado del esquema ─────────────────────────────────────

type LeafOf<S> = S extends { enum: readonly (infer V)[] } ? V : S extends { type: 'string' } ? string : S extends { type: 'integer' } ? number : S extends { type: 'boolean' } ? boolean : never;
type ValueOf<S> = S extends { type: 'array'; items: infer I } ? ReadonlyArray<ValueOf<I>> : S extends { type: 'object' } ? InputOf<S> : LeafOf<S>;
type Flat<T> = { [K in keyof T]: T[K] } & NonNullable<unknown>;
/** Lo que falta no viene: `exactOptionalPropertyTypes` no molesta porque el validador quita los `null`. */
export type InputOf<S> = S extends { properties: infer P; required: readonly (infer R)[] }
  ? Flat<{ readonly [K in keyof P as K extends R ? K : never]: ValueOf<P[K]> } & { readonly [K in keyof P as K extends R ? never : K]?: ValueOf<P[K]> | undefined }>
  : never;

// ── Validar ──────────────────────────────────────────────────────────────────────────

/** Ningún nombre, referencia ni búsqueda es más largo, ni ninguna lista más larga: más solo cuesta, o no cabe en la consulta. */
export const MAX_STRING = 200;
export const MAX_ITEMS = 200;
const MAX_PROBLEMS = 10;

/** Qué dato está mal y qué se esperaba, para que el modelo lo corrija solo. */
export interface Problem {
  /** `campos[0].valor`. Vacío: la entrada entera. */
  field: Said;
  message: Said;
}

const kindOf = (v: unknown): Said =>
  v === null ? own('null')
  : Array.isArray(v) ? own('una lista')
  : typeof v === 'object' ? own('un objeto')
  : typeof v === 'string' ? own('un texto')
  : typeof v === 'number' ? own('un número')
  : typeof v === 'boolean' ? own('true o false')
  : own('otra cosa');
const KINDS = { string: 'un texto', integer: 'un número entero', boolean: 'true o false', array: 'una lista', object: 'un objeto' } as const;
/** Lo que mandó el modelo, para repetírselo. */
const echo = (v: unknown): Said => quote(typeof v === 'string' ? v : (JSON.stringify(v) ?? ''), 60);
const listed = (names: readonly string[]): Said => (names.length === 0 ? own('ninguno') : joined(names.map(fixed)));

/** «este_ano» o «Este año» es «este_año». */
const fold = (v: string): string => normalizeSearch(v).replace(/[\s-]+/g, '_');

function check(schema: Property | ObjectSchema, value: unknown, field: Said, problems: Problem[]): unknown {
  const say = (message: Said): undefined => {
    problems.push({ field, message });
    return undefined;
  };
  const wrong = (hint: Said = own('')): undefined => say(phrase`se esperaba ${own(KINDS[schema.type])} y llegó ${kindOf(value)}${hint}`);
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return wrong(typeof value === 'number' ? own('. Escríbelo entre comillas') : own(''));
      if (value.length > (LONGER.get(schema) ?? MAX_STRING)) return say(phrase`es demasiado largo: caben ${count(LONGER.get(schema) ?? MAX_STRING)} letras`);
      if (schema.enum === undefined || schema.enum.includes(value)) return value;
      return schema.enum.find((v) => fold(v) === fold(value)) ?? say(phrase`no vale ${echo(value)}. Valores posibles: ${listed(schema.enum)}`);
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value) ? value : wrong();
    case 'boolean':
      return typeof value === 'boolean' ? value : wrong();
    case 'array':
      if (!Array.isArray(value)) return wrong(typeof value === 'object' ? own('') : own('. Ponlo entre corchetes'));
      if (value.length > MAX_ITEMS) return say(phrase`son demasiados: caben ${count(MAX_ITEMS)}`);
      return value.map((v, i) => check(schema.items, v, phrase`${field}[${count(i)}]`, problems));
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return wrong();
      const out: Record<string, unknown> = {};
      const at = (key: Said): Said => (field === '' ? key : phrase`${field}.${key}`);
      for (const [key, v] of Object.entries(value)) {
        if (problems.length >= MAX_PROBLEMS) break;
        const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
        if (property === undefined) problems.push({ field: at(quote(key, 60)), message: phrase`no existe. Campos posibles: ${listed(Object.keys(schema.properties))}` });
        // Algunos modelos mandan `null` por «no lo pongo».
        else if (v !== null) out[key] = check(property, v, at(fixed(key)), problems);
      }
      for (const key of schema.required) if (!Object.hasOwn(out, key)) problems.push({ field: at(fixed(key)), message: own('falta y es obligatorio') });
      return out;
    }
  }
}

export function validate(schema: ObjectSchema, input: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; problems: Problem[] } {
  const problems: Problem[] = [];
  const value = check(schema, input ?? {}, own(''), problems);
  return problems.length === 0 ? { ok: true, value: value as Record<string, unknown> } : { ok: false, problems };
}
