// De lo que dice el modelo a una cosa del libro: una referencia de antes o el nombre, sin fijarse en tildes ni mayúsculas.
// Si no está o hay dudas, el error trae los parecidos para que lo corrija en la siguiente llamada.
import { editDistance, normalizeSearch, searchTerms } from '../text';
import type { Field, FieldOption, Id } from '../types';
import { count, fixed, joined, own, phrase, quote, unquote, type Said } from './out';
import { REF_NAMES, RefBook, type RefKind } from './refs';
import { ToolFault, type Desk } from './tool';

export interface Named {
  id: Id;
  name: string;
}
const NOUNS: Partial<Record<RefKind, readonly [none: string, many: string]>> = {
  cuenta: ['No hay ninguna cuenta', 'Hay varias cuentas'],
  categoria: ['No hay ninguna categoría', 'Hay varias categorías'],
  persona: ['No hay ninguna persona', 'Hay varias personas'],
  fijo: ['No hay ningún fijo', 'Hay varios fijos'],
  meta: ['No hay ninguna meta', 'Hay varias metas'],
  san: ['No hay ningún san', 'Hay varios sanes'],
  deuda: ['No hay ninguna deuda', 'Hay varias deudas'],
  cuenta_contable: ['No hay ninguna cuenta contable', 'Hay varias cuentas contables'],
  espacio: ['No hay ningún libro', 'Hay varios libros'],
};
const MAX_OPTIONS = 10;

const says = (desk: Pick<Desk, 'refs'> & { ws: Id }, kind: RefKind, n: Named): Said => phrase`${quote(n.name)} (${desk.refs.give(kind === 'espacio' ? n.id : desk.ws, kind, n.id)})`;

/** Los que más se parecen a lo escrito; si ninguno se parece, los primeros. */
function near(items: readonly Named[], text: string): Named[] {
  const words = searchTerms(text);
  const score = (n: Named): number => {
    const own = searchTerms(n.name);
    const best = words.map((w) => Math.min(...own.map((o) => (o.includes(w) || w.includes(o) ? 0 : editDistance(w, o) / Math.max(w.length, o.length))), 1));
    return best.length === 0 ? 1 : Math.min(...best);
  };
  const ranked = items.map((n) => ({ n, s: score(n) }));
  const close = ranked.filter((r) => r.s <= 0.4).sort((a, b) => a.s - b.s);
  return (close.length > 0 ? close : ranked).slice(0, MAX_OPTIONS).map((r) => r.n);
}

export function pick<T extends Named>(desk: Pick<Desk, 'refs'> & { ws: Id }, kind: RefKind, field: Said, items: readonly T[], said: string): T {
  const text = unquote(said);
  const [none, many] = (NOUNS[kind] ?? ['No hay nada', 'Hay varias cosas']).map(fixed) as [Said, Said];
  if (RefBook.looksLikeRef(text)) {
    const found = desk.refs.find(desk.ws, kind, text);
    if (!found.ok) throw refFault(field, text, found.why === 'kind' ? found.is : null, kind);
    const item = items.find((i) => i.id === found.id);
    if (item === undefined) throw new ToolFault('no_existe', phrase`${quote(text)} ya no está en este libro.`, { field });
    return item;
  }
  const wanted = normalizeSearch(text);
  const exact = items.filter((i) => normalizeSearch(i.name) === wanted);
  if (exact.length === 1) return exact[0]!;
  const words = searchTerms(text);
  const loose = exact.length > 1 ? exact : words.length === 0 ? [] : items.filter((i) => words.every((w) => normalizeSearch(i.name).includes(w)));
  if (loose.length === 1) return loose[0]!;
  if (loose.length > 1) {
    const options = loose.slice(0, MAX_OPTIONS).map((i) => says(desk, kind, i));
    throw new ToolFault('ambiguo', phrase`${many} que se llaman parecido a ${quote(text)}. Pregunta a la persona cuál es o usa su referencia: ${joined(options)}.`, { field, options });
  }
  const options = near(items, text).map((i) => says(desk, kind, i));
  const rest = items.length - options.length;
  throw new ToolFault(
    'no_existe',
    options.length === 0
      ? phrase`${none} en este libro.`
      : phrase`${none} que se llame ${quote(text)}. Hay: ${joined(options)}${rest > 0 ? phrase` y ${count(rest)} más` : own('')}.`,
    { field, options },
  );
}

export function refFault(field: Said, text: string, is: RefKind | null, wanted: RefKind): ToolFault {
  return is === null
    ? new ToolFault('no_existe', phrase`${quote(text)} no es una referencia de esta conversación. Las referencias salen de una respuesta anterior: búscalo otra vez.`, { field })
    : new ToolFault('no_existe', phrase`${quote(text)} es ${fixed(REF_NAMES[is])} y aquí va ${fixed(REF_NAMES[wanted])}.`, { field });
}

/** De una referencia, y de nada más: un movimiento o una factura no se buscan por su nombre. */
export function fromRef(desk: Desk, kind: RefKind, field: Said, said: string): Id {
  const text = unquote(said);
  const found = desk.refs.find(desk.ws, kind, text);
  if (!found.ok) throw refFault(field, text, found.why === 'kind' ? found.is : null, kind);
  return found.id;
}

// ── Los campos del libro ─────────────────────────────────────────────────────────────

/** El campo con ese papel. El que está en uso antes que uno desactivado. */
export const roleField = (fields: readonly Field[], role: 'category' | 'contact'): Field | undefined => {
  const own = fields.filter((f) => f.role === role);
  return own.find((f) => f.active) ?? own[0];
};
/** Una opción que se juntó con otra es la otra. */
export function optionsOf(field: Field | undefined): Named[] {
  return (field?.options ?? []).filter((o) => o.mergedIntoId === null).map((o) => ({ id: o.id, name: o.label }));
}
export const optionById = (fields: readonly Field[]): Map<Id, FieldOption> => new Map(fields.flatMap((f) => f.options.map((o) => [o.id, o])));
