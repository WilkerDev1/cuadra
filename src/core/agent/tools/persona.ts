// Crear una persona (cliente, suplidor) o cambiar su ficha. Con una que se parece a otra que ya está, se pregunta antes de
// crear: dos fichas de la misma persona parten sus cuentas.
import type { ContactPatch } from '../../services/contacts';
import { optionsOf, pick, roleField } from '../names';
import { joined, own, phrase, quote, type Said } from '../out';
import type { Step } from '../plan';
import { flag, integer, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, ToolFault, type Desk, type Planned } from '../tool';
import { atItem, clean, looksLike, readAmount, REPEAT } from './writing';

const MAX_ITEMS = 50;
const KINDS = { cliente: 'customer', suplidor: 'supplier', ambos: 'both', otro: 'other' } as const;

const PERSON = object({
  persona: text('Para cambiar a alguien que ya está: su nombre o su referencia (per_…). Para crear, no la pongas.'),
  nombre: text('El nombre de la persona nueva, o el nombre nuevo de la que ya está.'),
  tipo: oneOf(['cliente', 'suplidor', 'ambos', 'otro'], 'Qué es para este libro.'),
  razon_social: text('Si es distinta de como la llaman.'),
  rnc_o_cedula: text('RNC (9 dígitos) o cédula (11). "" para quitarlo.'),
  telefono: text('Su teléfono.'),
  correo: text('Su correo electrónico.'),
  direccion: text('Su dirección.'),
  nota: text('Una nota sobre ella.'),
  dias_de_credito: integer('Días que tiene para pagar.'),
  limite_de_credito: text('Hasta cuánto se le deja deber, como texto: "5000.00".'),
  es_otra: flag('true solo si la persona confirmó que es alguien distinto de uno que se parece.'),
});
const INPUT = object({ personas: listOf(PERSON, `Hasta ${String(MAX_ITEMS)} de una vez.`), repetir: REPEAT }, ['personas']);
type Person = InputOf<typeof PERSON>;

function sheet(desk: Desk, p: Person, at: (field: string) => Said): ContactPatch {
  const out: ContactPatch = {};
  if (p.tipo !== undefined) out.kind = KINDS[p.tipo];
  if (p.razon_social !== undefined) out.legalName = clean(p.razon_social);
  if (p.rnc_o_cedula !== undefined) out.taxId = clean(p.rnc_o_cedula) === '' ? null : clean(p.rnc_o_cedula);
  if (p.telefono !== undefined) out.phone = clean(p.telefono);
  if (p.correo !== undefined) out.email = clean(p.correo);
  if (p.direccion !== undefined) out.address = clean(p.direccion);
  if (p.nota !== undefined) out.notes = clean(p.nota);
  if (p.dias_de_credito !== undefined) out.creditDays = p.dias_de_credito;
  if (p.limite_de_credito !== undefined) out.creditLimitMinor = clean(p.limite_de_credito) === '' ? null : readAmount(desk, at('limite_de_credito'), p.limite_de_credito);
  return out;
}

export const persona = defineWrite({
  name: 'guardar_persona',
  title: 'Personas',
  description:
    'Crea un cliente, un suplidor o cualquier persona con la que se hacen cuentas, o cambia su ficha: nombre, RNC o cédula, teléfono, correo, dirección, nota, plazo y límite de crédito. Antes de crear, mira si ya está (consultar_personas). Cambiar el RNC, el teléfono, el correo o el límite de alguien que ya existía siempre queda en propuesta.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const items = input.personas;
    if (items.length === 0) throw badInput(own('personas'), own('Di al menos una.'));
    if (items.length > MAX_ITEMS) throw badInput(own('personas'), own('Demasiadas de una vez: repártelas en varias llamadas.'));
    const options = optionsOf(roleField(await desk.fields(), 'contact'));
    const plan: Step[] = [];
    const unsure: Said[] = [];
    /** Las que se crean en esta llamada: entre ellas también pueden ser la misma. */
    const added: Array<{ id: string; name: string }> = [];
    for (const [i, p] of items.entries()) {
      const at = atItem('personas', items.length > 1, i);
      const name = clean(p.nombre);
      const patch = sheet(desk, p, at);
      if (p.persona !== undefined) {
        const found = pick(desk, 'persona', at('persona'), options, p.persona);
        if (name !== '' && name !== found.name) {
          patch.name = name;
          const other = looksLike(name, options.filter((o) => o.id !== found.id));
          if (other.length > 0) unsure.push(phrase`${quote(name)} se parece a ${joined(other.slice(0, 3).map((n) => quote(n.name)))}: mira que no sea la misma.`);
        }
        if (Object.keys(patch).length === 0) throw badInput(at('persona'), own('Di qué cambiar de su ficha.'));
        plan.push(['contacts.update', found.id, patch]);
        continue;
      }
      if (name === '') throw badInput(at('nombre'), own('Falta el nombre.'));
      const near = looksLike(name, options);
      if (near.length > 0 && p.es_otra !== true) {
        const offered = near.slice(0, 5).map((n) => phrase`${quote(n.name)} (${desk.ref('persona', n.id)})`);
        throw new ToolFault('ambiguo', phrase`Ya hay alguien que se parece a ${quote(name)}: ${joined(offered)}. Pregunta a la persona si es esa. Si es, úsala o cámbiala con persona; si es otra, repite con es_otra: true.`, { field: at('nombre'), options: offered });
      }
      const alike = [...near, ...looksLike(name, added)];
      if (alike.length > 0) unsure.push(phrase`${quote(name)} se parece a ${joined(alike.slice(0, 3).map((n) => quote(n.name)))}: mira que no sea la misma.`);
      added.push({ id: `nueva_${i}`, name });
      plan.push(['contacts.create', { workspaceId: desk.ws, name, ...patch }]);
    }
    return { plan, unsure };
  },
});
