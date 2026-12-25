// De lo que dice el modelo a una cosa del libro: una referencia de antes o el nombre, sin fijarse en tildes ni mayúsculas.
// Si no está o hay dudas, el error trae los parecidos para que lo corrija en la siguiente llamada.
import { editDistance, normalizeSearch, searchTerms } from '../text';
import type { Field, FieldOption, Id } from '../types';
import { count, fixed, joined, own, phrase, quote, unquote, type Said } from './out';
import { REF_NAMES, RefBook, type Continuation, type Found, type RefKind } from './refs';
import { badInput, ToolFault, type Desk } from './tool';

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
  pregunta: ['No hay ninguna pregunta', 'Hay varias preguntas'],
  deuda: ['No hay ninguna deuda', 'Hay varias deudas'],
  cuenta_contable: ['No hay ninguna cuenta contable', 'Hay varias cuentas contables'],
  espacio: ['No hay ningún libro', 'Hay varios libros'],
};
const MAX_OPTIONS = 10;

/** «la ferretería» es «ferretería»: el artículo lo pone quien habla, no el nombre del libro. */
const SMALL = new Set(['a', 'al', 'de', 'del', 'el', 'en', 'la', 'las', 'lo', 'los', 'mi', 'mis', 'su', 'sus', 'un', 'una', 'y']);
const terms = (text: string): string[] => {
  const all = searchTerms(text);
  const meant = all.filter((w) => !SMALL.has(w));
  return meant.length === 0 ? all : meant;
};
/** Una palabra dentro de otra solo dice algo si tiene cuerpo: «la» está en medio de todo. */
const inside = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) >= 3 && (a.includes(b) || b.includes(a)));

const says = (desk: Pick<Desk, 'refs'> & { ws: Id }, kind: RefKind, n: Named): Said => phrase`${quote(n.name)} (${desk.refs.give(kind === 'espacio' ? n.id : desk.ws, kind, n.id)})`;

/** Los que más se parecen a lo escrito; si ninguno se parece, los primeros, y se dice que no se parecen. */
function near(items: readonly Named[], text: string): { list: Named[]; alike: boolean } {
  // Más de unas pocas palabras no es un nombre: comparar cada una con cada cosa solo cuesta.
  const words = terms(text).slice(0, 8);
  const score = (n: Named): number => {
    const own = terms(n.name);
    const best = words.map((w) => Math.min(...own.map((o) => (inside(o, w) ? 0 : editDistance(w, o) / Math.max(w.length, o.length))), 1));
    return best.length === 0 ? 1 : Math.min(...best);
  };
  const ranked = items.map((n) => ({ n, s: score(n) }));
  const close = ranked.filter((r) => r.s <= 0.4).sort((a, b) => a.s - b.s);
  return { list: (close.length > 0 ? close : ranked).slice(0, MAX_OPTIONS).map((r) => r.n), alike: close.length > 0 };
}

export function pick<T extends Named>(desk: Pick<Desk, 'refs'> & { ws: Id }, kind: RefKind, field: Said, items: readonly T[], said: string): T {
  const text = unquote(said);
  const [none, many] = (NOUNS[kind] ?? ['No hay nada', 'Hay varias cosas']).map(fixed) as [Said, Said];
  if (RefBook.looksLikeRef(text)) {
    const found = desk.refs.find(desk.ws, kind, text);
    if (!found.ok) throw refFault(field, text, found, kind);
    const item = items.find((i) => i.id === found.id);
    if (item === undefined) throw new ToolFault('no_existe', phrase`${quote(text)} ya no está en este libro.`, { field });
    return item;
  }
  const wanted = normalizeSearch(text);
  const exact = items.filter((i) => normalizeSearch(i.name) === wanted);
  if (exact.length === 1) return exact[0]!;
  const words = terms(text);
  const loose = exact.length > 1 ? exact : words.length === 0 ? [] : items.filter((i) => words.every((w) => normalizeSearch(i.name).includes(w)));
  if (loose.length === 1) return loose[0]!;
  const more = (left: number): Said => (left > 0 ? phrase` y ${count(left)} más` : own(''));
  if (loose.length > 1) {
    const options = loose.slice(0, MAX_OPTIONS).map((i) => says(desk, kind, i));
    const left = loose.length - options.length;
    throw new ToolFault(
      'ambiguo',
      phrase`${many} que se llaman parecido a ${quote(text)}. Pregunta a la persona cuál es o usa su referencia: ${joined(options)}${more(left)}${left > 0 ? own('; escribe el nombre más completo para verlas') : own('')}.`,
      { field, options },
    );
  }
  const found = near(items, text);
  const options = found.list.map((i) => says(desk, kind, i));
  const rest = items.length - options.length;
  // «Se parecen: X y 22 más» diría que hay 23 parecidos: de los demás solo se dice cuántos son en total.
  const offer = found.alike
    ? phrase`Se parecen: ${joined(options)}.${rest > 0 ? phrase` En total hay ${count(items.length)}.` : own('')}`
    : phrase`Ninguno se le parece. Hay: ${joined(options)}${more(rest)}.`;
  throw new ToolFault('no_existe', options.length === 0 ? phrase`${none} en este libro.` : phrase`${none} que se llame ${quote(text)}. ${offer}`, { field, options });
}

/** Con otra marca no se dice si existe, solo que se busque aquí. Con la de aquí, una de otro libro contesta igual que una inventada. */
export function refFault(field: Said, text: string, found: Extract<Found, { ok: false }>, wanted: RefKind): ToolFault {
  if (found.why === 'foreign') return badInput(field, phrase`${quote(text)} es de antes o de otra conversación y aquí no vale. Búscalo otra vez y usa la referencia que salga.`);
  return new ToolFault(
    'no_existe',
    found.why === 'kind'
      ? phrase`${quote(text)} es ${fixed(REF_NAMES[found.is])} y aquí va ${fixed(REF_NAMES[wanted])}.`
      : phrase`${quote(text)} no es una referencia de este libro. Las referencias salen de una respuesta anterior: búscalo otra vez.`,
    { field },
  );
}

/** De una referencia, y de nada más: un movimiento o una factura no se buscan por su nombre. */
export function fromRef(desk: Desk, kind: RefKind, field: Said, said: string): Id {
  const text = unquote(said);
  const found = desk.refs.find(desk.ws, kind, text);
  if (!found.ok) throw refFault(field, text, found, kind);
  return found.id;
}
/** Por dónde seguía una lista larga. `lost`: qué decir si esa página no es de la lista que se pide. */
export function pageOf(desk: Desk, tool: string, said: string, lost: Said): Continuation {
  const field = own('continuar');
  const found = desk.refs.resume(desk.ws, tool, said);
  if (found.ok) return found.page;
  throw found.why === 'foreign' ? refFault(field, said, found, 'movimiento') : new ToolFault('no_existe', lost, { field });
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
