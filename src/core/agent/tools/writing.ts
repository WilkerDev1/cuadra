// Lo que comparten las herramientas de escribir: de lo que dice el modelo a las cosas del libro. Un nombre se busca; si
// hay dos, se devuelven los dos y no se elige; si no hay ninguno, se dice. Nada se inventa.
import { DomainError } from '../../errors';
import type { AccountWithBalance, Field, FieldValue, FieldValues, Id, Minor, TransactionRow } from '../../types';
import { editDistance, normalizeSearch } from '../../text';
import { readDay, readMoney } from '../filter';
import { fromRef, optionsOf, pick, roleField, type Named } from '../names';
import { argument, count, joined, own, phrase, quote, unquote, type Said } from '../out';
import { CONTACT_FIELD, fromStep, type Step } from '../plan';
import { RefBook, type RefKind } from '../refs';
import { flag, listOf, object, text } from '../schema';
import { badInput, ToolFault, type Desk } from '../tool';

export const REPEAT = flag('true solo si la persona pide anotar otra vez algo idéntico a lo de hace un momento (dos cafés iguales). Sin esto, la misma llamada no se anota dos veces.');
export const CUSTOM_FIELDS = listOf(
  object({ campo: text('Nombre del campo, tal como sale en contexto_del_libro.'), valor: text('Una opción de su lista, un texto, un número, una fecha o "sí"/"no".') }, ['campo', 'valor']),
  'Otros campos propios de este libro, como Fondo, Proyecto o Forma de pago.',
);

/** «movimientos[2].monto» cuando hay varios; «monto» cuando hay uno. */
export const atItem = (list: string, many: boolean, index: number) => (field: string): Said => (many ? phrase`${argument(list)}[${count(index)}].${argument(field)}` : argument(field));

export function readAmount(desk: Desk, field: Said, said: string): Minor {
  const minor = readMoney(desk, field, said);
  if (minor <= 0) throw badInput(field, own('El monto va en positivo y mayor que cero.'));
  return minor;
}
export const readDate = (desk: Desk, field: Said, said: string | undefined): string => (said === undefined || said.trim() === '' ? desk.today : readDay(field, said));
export const clean = (said: string | undefined): string => (said === undefined ? '' : unquote(said).trim());

/** Las cuentas en las que se puede anotar. */
export async function openAccounts(desk: Desk): Promise<AccountWithBalance[]> {
  return (await desk.accounts()).filter((a) => a.archivedAt === null && a.heldFor === undefined);
}
export const pickAccount = async (desk: Desk, field: Said, said: string): Promise<AccountWithBalance> => pick(desk, 'cuenta', field, await openAccounts(desk), said);
/** No se sabe de qué cuenta: se pregunta, con las que hay. */
export async function askAccount(desk: Desk, field: Said, question: Said): Promise<never> {
  const names = (await openAccounts(desk)).slice(0, 10).map((a) => phrase`${quote(a.name)} (${desk.ref('cuenta', a.id)})`);
  throw new ToolFault('datos_invalidos', phrase`${question} Pregúntaselo a la persona: ${joined(names)}.`, { field, options: names });
}

/** El movimiento, leído por la lista del libro: uno de otro libro no aparece. */
export async function movement(desk: Desk, at: Said, ref: string): Promise<TransactionRow> {
  const id = fromRef(desk, 'movimiento', at, ref);
  const { items } = await desk.cuadra.queries.listTransactions(desk.ws, { filter: { ids: [id], status: 'all' }, limit: 1 });
  if (items[0] === undefined) throw new DomainError('not_found', { id });
  return items[0];
}

/** Las categorías que valen para lo que entra o para lo que sale. */
export function categoriesFor(field: Field | undefined, direction: 'in' | 'out' | null): Named[] {
  return (field?.options ?? [])
    .filter((o) => o.active && o.mergedIntoId === null && (direction === null || o.appliesTo === direction || o.appliesTo === 'both'))
    .map((o) => ({ id: o.id, name: o.label }));
}

/** Los otros campos del libro, de su nombre y su valor en texto. */
export function customValues(desk: Desk, fields: readonly Field[], at: Said, list: ReadonlyArray<{ campo: string; valor: string }>): FieldValues {
  const out: FieldValues = {};
  for (const { campo, valor } of list) {
    const usable = fields.filter((f) => f.active && f.role !== 'category' && f.role !== 'contact').map((f) => ({ id: f.id, name: f.label }));
    const found = usable.find((f) => normalizeSearch(f.name) === normalizeSearch(unquote(campo)));
    if (found === undefined) {
      throw new ToolFault('no_existe', phrase`No hay ningún campo ${quote(campo)}. Hay: ${joined(usable.slice(0, 20).map((f) => quote(f.name)))}.`, { field: at });
    }
    out[found.id] = fieldValue(desk, fields.find((f) => f.id === found.id)!, at, unquote(valor));
  }
  return out;
}

function fieldValue(desk: Desk, field: Field, at: Said, value: string): FieldValue {
  switch (field.type) {
    case 'list':
      return { type: 'list', optionId: pick(desk, 'categoria', at, field.options.filter((o) => o.active && o.mergedIntoId === null).map((o) => ({ id: o.id, name: o.label })), value).id };
    case 'bool': {
      const word = normalizeSearch(value);
      if (!['si', 'no'].includes(word)) throw badInput(at, own('Este campo es de sí o no: escribe "sí" o "no".'));
      return { type: 'bool', value: word === 'si' };
    }
    case 'number': {
      // Las comas solo separan miles: «1,5» no es quince.
      const n = /^-?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(value) ? Number(value.replace(/,/g, '')) : NaN;
      if (!Number.isFinite(n)) throw badInput(at, own('Este campo es un número, con punto para los decimales: "1.5".'));
      return { type: 'number', value: n };
    }
    case 'date':
      return { type: 'date', value: readDay(at, value) };
    case 'text':
      return { type: 'text', value };
  }
}

/**
 * El nombre tal cual manda; entre dos iguales, el que puede hacer eso (`fits`): «registra el alquiler» no es el que se
 * terminó. Lo que solo se parece se busca primero entre los que pueden. Una referencia es la que es.
 */
export function pickFit<T extends Named>(desk: Desk, kind: RefKind, field: Said, all: readonly T[], said: string, fits: (item: T) => boolean): T {
  const wanted = normalizeSearch(unquote(said));
  const same = all.filter((i) => normalizeSearch(i.name) === wanted);
  const among = same.length > 0 ? same : all;
  const usable = among.filter(fits);
  if (!RefBook.looksLikeRef(unquote(said)) && usable.length > 0) {
    try {
      return pick(desk, kind, field, usable, said);
    } catch (error) {
      if (!(error instanceof ToolFault) || error.code !== 'no_existe') throw error;
    }
  }
  return pick(desk, kind, field, among, said);
}

/** Parecido sin ser el mismo: una o dos letras, o todas las palabras de uno dentro del otro. */
export function looksLike(name: string, others: readonly Named[]): Named[] {
  const a = normalizeSearch(name);
  const words = (s: string) => s.split(/\s+/).filter((w) => w.length > 2);
  return others.filter((o) => {
    const b = normalizeSearch(o.name);
    if (a === b) return true;
    if (Math.min(a.length, b.length) >= 5 && editDistance(a, b) <= 2) return true;
    const [x, y] = [words(a), words(b)];
    const [short, long] = x.length <= y.length ? [x, y] : [y, x];
    return short.length > 0 && short.every((w) => long.includes(w));
  });
}

/** Quién es: una persona del libro, o una nueva que se crea en la misma llamada. */
export interface PersonPick {
  /** El valor para el campo de las personas, o para `contactId`. */
  id: Id | { $step: number };
  /** La clave de `values`. */
  field: Id;
  name: string;
  /** Para buscar su costumbre: null si es nueva. */
  known: Id | null;
}
export class People {
  private readonly made = new Map<string, { step: number; name: string }>();
  constructor(
    private readonly desk: Desk,
    private readonly fields: readonly Field[],
    private readonly plan: Step[],
    private readonly notes: Said[],
    private readonly unsure: Said[],
  ) {}

  find(at: Said, said: string, create: boolean | undefined): PersonPick {
    const name = clean(said);
    const field = roleField(this.fields, 'contact');
    const options = optionsOf(field);
    const made = this.made.get(normalizeSearch(name));
    if (made !== undefined) return { id: fromStep(made.step), field: field?.id ?? CONTACT_FIELD, name, known: null };
    try {
      const found = pick(this.desk, 'persona', at, options, said);
      return { id: found.id, field: field!.id, name: found.name, known: found.id };
    } catch (error) {
      if (!(error instanceof ToolFault) || error.code !== 'no_existe' || create !== true || name === '' || /^[a-z]{3}_/.test(name)) {
        if (error instanceof ToolFault && error.code === 'no_existe' && create !== true) {
          throw new ToolFault('no_existe', phrase`${error.said} Si es alguien nuevo, repite la llamada con crear_persona: true.`, error.extra);
        }
        throw error;
      }
    }
    // Con las que ya se crean en esta llamada: dos casi iguales también son una duda.
    const near = looksLike(name, [...options, ...[...this.made.values()].map((m) => ({ id: `nueva_${m.step}`, name: m.name }))]);
    if (near.length > 0) this.unsure.push(phrase`${quote(name)} es nueva y se parece a ${joined(near.slice(0, 3).map((n) => quote(n.name)))}: mira que no sea la misma.`);
    const step = this.plan.push(['contacts.create', { workspaceId: this.desk.ws, name }]) - 1;
    this.made.set(normalizeSearch(name), { step, name });
    this.notes.push(phrase`Se crea la persona ${quote(name)}.`);
    return { id: fromStep(step), field: field?.id ?? CONTACT_FIELD, name, known: null };
  }
}
