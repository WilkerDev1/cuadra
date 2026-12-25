// Cómo está montado el libro: sus cuentas, las categorías y demás opciones, los campos propios y las vistas guardadas.
// Archivar, borrar, juntar dos categorías, el catálogo contable y lo fiscal no están aquí: son de la persona.
import type { SavedView } from '../../services/views';
import { normalizeSearch } from '../../text';
import type { AccountType, AppliesTo, Field, FieldType, ViewRecipe } from '../../types';
import { FILTER_PROPERTIES, movementFilter, noField, type PeriodName } from '../filter';
import { roleField, type Named } from '../names';
import { argument, day, joined, own, phrase, quote, unquote, wordOf, type Said } from '../out';
import type { Step } from '../plan';
import { flag, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, ToolFault, type Desk, type Planned } from '../tool';
import { atItem, clean, looksLike, pickAccount, pickFit, readAmount, readDate, REPEAT } from './writing';

const MAX_OPERATIONS = 50;

const WHAT = [
  'crear_cuenta',
  'cambiar_cuenta',
  'saldo_inicial',
  'recuperar_cuenta',
  'crear_opcion',
  'cambiar_opcion',
  'desactivar_opcion',
  'reactivar_opcion',
  'crear_campo',
  'cambiar_campo',
  'desactivar_campo',
  'reactivar_campo',
  'guardar_vista',
  'cambiar_vista',
  'quitar_vista',
] as const;

const ACCOUNT_TYPE = { efectivo: 'cash', banco: 'bank', tarjeta: 'card', ahorro: 'savings', billetera: 'wallet', otra: 'other' } as const satisfies Record<string, AccountType>;
const FIELD_TYPE = { texto: 'text', numero: 'number', fecha: 'date', lista: 'list', si_no: 'bool' } as const satisfies Record<string, FieldType>;
const SIDE = { gasto: 'out', ingreso: 'in', ambos: 'both' } as const satisfies Record<string, AppliesTo>;
const keys = <K extends string>(map: Record<K, unknown>) => Object.keys(map) as [K, ...K[]];

// Lo de buscar_movimientos que sirve para una vista, sin repetir lo que allí ya se explica.
const { periodo, desde, hasta, texto, cuentas, categorias, personas, tipos } = FILTER_PROPERTIES;
const AS_SEARCH = 'Como en buscar_movimientos.';
const FILTER = {
  periodo: { ...periodo, description: AS_SEARCH },
  desde: { ...desde, description: AS_SEARCH },
  hasta: { ...hasta, description: AS_SEARCH },
  texto: { ...texto, description: AS_SEARCH },
  cuentas: { ...cuentas, description: AS_SEARCH },
  categorias: { ...categorias, description: AS_SEARCH },
  personas: { ...personas, description: AS_SEARCH },
  tipos: { ...tipos, description: AS_SEARCH },
} as const;
const FILTER_KEYS = Object.keys(FILTER) as (keyof typeof FILTER)[];

const OPERATION = object(
  {
    que: oneOf(WHAT, 'Una opción es un valor de una lista, como una categoría. saldo_inicial: lo que ya había en una cuenta al empezar. guardar_vista: un filtro de movimientos con nombre.'),
    cuenta: text('Cuál cuenta: nombre o referencia (cta_…).'),
    opcion: text('Cuál opción o categoría ya puesta: nombre o referencia (cat_…).'),
    campo: text('Nombre del campo. En las operaciones de opciones, sin él son las categorías.'),
    vista: text('Nombre de una vista guardada.'),
    nombre: text('El nombre de lo nuevo, o el nombre nuevo de lo que se cambia.'),
    tipo_cuenta: oneOf(keys(ACCOUNT_TYPE), 'Qué clase de cuenta es.'),
    saldo: text('Lo que ya había al empezar, como texto: "1250.00".'),
    en_contra: flag('true si el saldo es deuda o está en rojo. En una tarjeta lo es si no dices otra cosa.'),
    fecha: text('AAAA-MM-DD del saldo inicial. Sin ella, hoy.'),
    lado: oneOf(keys(SIDE), 'Para qué sirve: lo que sale, lo que entra o los dos.'),
    tipo_campo: oneOf(keys(FIELD_TYPE), 'Qué se escribe en un campo nuevo.'),
    opciones: listOf(text('Una opción de la lista.'), 'Las opciones de un campo nuevo de tipo lista.'),
    en_lista: flag('true para que el campo se vea en la lista de movimientos.'),
    fijada: flag('true para dejar la vista a mano.'),
    ...FILTER,
  },
  ['que'],
);
const INPUT = object({ operaciones: listOf(OPERATION, `Hasta ${String(MAX_OPERATIONS)} de una vez.`), repetir: REPEAT }, ['operaciones']);
type Operation = InputOf<typeof OPERATION>;
type What = Operation['que'];
type Arg = Exclude<keyof Operation, 'que'>;
type At = (field: string) => Said;

/** Lo que cada operación usa. Un dato de más no se ignora en silencio: se dice. */
const TAKES: Record<What, readonly Arg[]> = {
  crear_cuenta: ['nombre', 'tipo_cuenta', 'saldo', 'en_contra', 'fecha'],
  cambiar_cuenta: ['cuenta', 'nombre', 'tipo_cuenta'],
  saldo_inicial: ['cuenta', 'saldo', 'en_contra', 'fecha'],
  recuperar_cuenta: ['cuenta'],
  crear_opcion: ['campo', 'nombre', 'lado'],
  cambiar_opcion: ['campo', 'opcion', 'nombre', 'lado'],
  desactivar_opcion: ['campo', 'opcion'],
  reactivar_opcion: ['campo', 'opcion'],
  crear_campo: ['nombre', 'tipo_campo', 'opciones', 'lado', 'en_lista'],
  cambiar_campo: ['campo', 'nombre', 'lado', 'en_lista'],
  desactivar_campo: ['campo'],
  reactivar_campo: ['campo'],
  guardar_vista: ['nombre', 'fijada', ...FILTER_KEYS],
  cambiar_vista: ['vista', 'nombre', 'fijada'],
  quitar_vista: ['vista'],
};

interface Book {
  plan: Step[];
  notes: Said[];
  unsure: Said[];
  views(): Promise<SavedView[]>;
}

const given = (at: At, field: string, said: string | undefined, question: Said): string => {
  const value = clean(said);
  if (value === '') throw badInput(at(field), question);
  return value;
};
const exists = (field: Said, what: Said): ToolFault => new ToolFault('no_se_puede', what, { field });
const alike = (book: Book, name: string, others: readonly Named[]): void => {
  const near = looksLike(name, others);
  if (near.length > 0) book.unsure.push(phrase`${quote(name)} se parece a ${joined(near.slice(0, 3).map((n) => quote(n.name)))}: mira que no sea lo mismo.`);
};

// ── Cuentas ──────────────────────────────────────────────────────────────────────────

/** Las de dinero de verdad: la que guarda un san no se toca. */
const allAccounts = async (desk: Desk) => (await desk.accounts()).filter((a) => a.heldFor === undefined);

async function freeName(desk: Desk, book: Book, at: At, name: string, except: string | null): Promise<void> {
  const others = (await allAccounts(desk)).filter((a) => a.id !== except);
  const same = others.find((a) => normalizeSearch(a.name) === normalizeSearch(name));
  if (same !== undefined) {
    throw exists(
      at('nombre'),
      same.archivedAt === null
        ? phrase`Ya hay una cuenta ${quote(same.name)} (${desk.ref('cuenta', same.id)}).`
        : phrase`Hay una cuenta archivada que se llama ${quote(same.name)} (${desk.ref('cuenta', same.id)}): se recupera con recuperar_cuenta.`,
    );
  }
  alike(book, name, others);
}

/** El saldo con el que empieza una cuenta. En una tarjeta, lo que se debe. */
function opening(desk: Desk, book: Book, o: Operation, at: At, type: AccountType, name: string) {
  const against = o.en_contra ?? type === 'card';
  const amountMinor = readAmount(desk, at('saldo'), o.saldo!);
  const date = readDate(desk, at('fecha'), o.fecha);
  if (type === 'card' && o.en_contra === undefined) book.notes.push(phrase`El saldo de ${quote(name)} se anota como lo que se debe en la tarjeta.`);
  if (o.fecha === undefined) book.notes.push(phrase`El saldo inicial de ${quote(name)} queda con fecha de hoy.`);
  return { amountMinor, direction: against ? ('out' as const) : ('in' as const), date };
}

async function newAccount(desk: Desk, book: Book, o: Operation, at: At): Promise<void> {
  const name = given(at, 'nombre', o.nombre, own('Falta el nombre de la cuenta.'));
  if (o.tipo_cuenta === undefined) throw badInput(at('tipo_cuenta'), phrase`¿Qué es ${quote(name)}: efectivo, banco, tarjeta, ahorro, billetera u otra?`);
  const type = ACCOUNT_TYPE[o.tipo_cuenta];
  await freeName(desk, book, at, name, null);
  const extra = o.saldo === undefined ? (['en_contra', 'fecha'] as const).find((k) => o[k] !== undefined) : undefined;
  if (extra !== undefined) throw badInput(at(extra), phrase`${argument(extra)} es del saldo: di también saldo.`);
  book.plan.push(['accounts.create', { workspaceId: desk.ws, name, type, ...(o.saldo === undefined ? {} : { opening: opening(desk, book, o, at, type, name) }) }]);
}

async function account(desk: Desk, book: Book, o: Operation, at: At): Promise<void> {
  if (o.que === 'crear_cuenta') return newAccount(desk, book, o, at);
  const said = given(at, 'cuenta', o.cuenta, own('Di cuál cuenta.'));
  if (o.que === 'recuperar_cuenta') {
    const found = pickFit(desk, 'cuenta', at('cuenta'), await allAccounts(desk), said, (a) => a.archivedAt !== null);
    book.plan.push(['accounts.unarchive', found.id]);
    return;
  }
  const found = await pickAccount(desk, at('cuenta'), said);
  if (o.que === 'saldo_inicial') {
    if (o.saldo === undefined) throw badInput(at('saldo'), phrase`¿Con cuánto empezó ${quote(found.name)}?`);
    book.plan.push(['transactions.setOpening', found.id, opening(desk, book, o, at, found.type, found.name)]);
    return;
  }
  const name = clean(o.nombre);
  if (name !== '' && name !== found.name) await freeName(desk, book, at, name, found.id);
  const patch = { ...(name === '' ? {} : { name }), ...(o.tipo_cuenta === undefined ? {} : { type: ACCOUNT_TYPE[o.tipo_cuenta] }) };
  if (Object.keys(patch).length === 0) throw badInput(at('nombre'), own('Di qué cambiar: el nombre o el tipo.'));
  book.plan.push(['accounts.update', found.id, patch]);
}

// ── Campos y opciones ────────────────────────────────────────────────────────────────

async function fieldNamed(desk: Desk, at: At, said: string): Promise<Field> {
  const fields = await desk.fields();
  const wanted = normalizeSearch(unquote(said));
  const exact = fields.filter((f) => normalizeSearch(f.label) === wanted);
  const found = exact.length > 0 ? exact : fields.filter((f) => normalizeSearch(f.label).includes(wanted));
  if (found.length === 1) return found[0]!;
  if (found.length === 0) throw noField(fields, at('campo'), said);
  const options = found.slice(0, 10).map((f) => quote(f.label));
  throw new ToolFault('ambiguo', phrase`Hay varios campos que se llaman parecido a ${quote(said)}: ${joined(options)}. Pregunta cuál es.`, { field: at('campo'), options });
}

const PEOPLE = 'Las personas se guardan y se cambian con guardar_persona.';

/** El campo cuyas opciones se tocan: sin `campo`, las categorías. */
async function listField(desk: Desk, o: Operation, at: At): Promise<Field> {
  const field = o.campo === undefined || clean(o.campo) === '' ? roleField(await desk.fields(), 'category') : await fieldNamed(desk, at, o.campo);
  if (field === undefined) throw new ToolFault('no_existe', own('Este libro no lleva categorías.'), { field: at('campo') });
  if (field.role === 'contact') throw new ToolFault('no_se_puede', own(PEOPLE), { field: at('campo') });
  if (field.type !== 'list') throw badInput(at('campo'), phrase`${quote(field.label)} no es una lista: no tiene opciones.`);
  if (!field.active) throw new ToolFault('no_se_puede', phrase`El campo ${quote(field.label)} está desactivado: se vuelve a poner con reactivar_campo.`, { field: at('campo') });
  return field;
}

const choices = (field: Field) => field.options.filter((o) => o.mergedIntoId === null).map((o) => ({ id: o.id, name: o.label, active: o.active }));

function freeLabel(desk: Desk, book: Book, at: At, field: Field, name: string, except: string | null): void {
  const others = choices(field).filter((c) => c.id !== except);
  const same = others.find((c) => normalizeSearch(c.name) === normalizeSearch(name));
  if (same !== undefined) {
    const ref = desk.ref('categoria', same.id);
    throw exists(at('nombre'), same.active ? phrase`Ya hay una opción ${quote(same.name)} (${ref}).` : phrase`${quote(same.name)} (${ref}) está desactivada: se vuelve a poner con reactivar_opcion.`);
  }
  alike(book, name, others.filter((c) => c.active));
}

async function option(desk: Desk, book: Book, o: Operation, at: At): Promise<void> {
  const field = await listField(desk, o, at);
  const category = field.role === 'category';
  if (o.que === 'crear_opcion') {
    const label = given(at, 'nombre', o.nombre, category ? own('Falta el nombre de la categoría.') : own('Falta el nombre de la opción.'));
    if (category && o.lado === undefined) throw badInput(at('lado'), phrase`¿${quote(label)} es de gasto, de ingreso o de los dos?`);
    freeLabel(desk, book, at, field, label, null);
    book.plan.push(['fields.addOption', field.id, { label, ...(o.lado === undefined ? {} : { appliesTo: SIDE[o.lado] }) }]);
    return;
  }
  const said = given(at, 'opcion', o.opcion, own('Di cuál es.'));
  const found = pickFit(desk, 'categoria', at('opcion'), choices(field), said, (c) => c.active !== (o.que === 'reactivar_opcion'));
  if (o.que === 'desactivar_opcion') {
    book.plan.push(['fields.deactivateOption', found.id]);
    return;
  }
  if (o.que === 'reactivar_opcion') {
    book.plan.push(['fields.reactivateOption', found.id]);
    return;
  }
  const label = clean(o.nombre);
  if (label !== '' && label !== found.name) freeLabel(desk, book, at, field, label, found.id);
  const patch = { ...(label === '' ? {} : { label }), ...(o.lado === undefined ? {} : { appliesTo: SIDE[o.lado] }) };
  if (Object.keys(patch).length === 0) throw badInput(at('nombre'), own('Di qué cambiar: el nombre o el lado.'));
  book.plan.push(['fields.updateOption', found.id, patch]);
}

async function freeField(desk: Desk, book: Book, at: At, name: string, except: string | null): Promise<void> {
  const others = (await desk.fields()).filter((f) => f.id !== except).map((f) => ({ id: f.id, name: f.label, active: f.active }));
  const same = others.find((f) => normalizeSearch(f.name) === normalizeSearch(name));
  if (same !== undefined) {
    throw exists(at('nombre'), same.active ? phrase`Ya hay un campo ${quote(same.name)}.` : phrase`${quote(same.name)} está desactivado: se vuelve a poner con reactivar_campo.`);
  }
  alike(book, name, others.filter((f) => f.active));
}

async function field(desk: Desk, book: Book, o: Operation, at: At): Promise<void> {
  if (o.que === 'crear_campo') {
    const label = given(at, 'nombre', o.nombre, own('Falta el nombre del campo.'));
    if (o.tipo_campo === undefined) throw badInput(at('tipo_campo'), phrase`¿Qué se escribe en ${quote(label)}: texto, número, fecha, una lista o sí/no?`);
    const type = FIELD_TYPE[o.tipo_campo];
    const options = (o.opciones ?? []).map(clean).filter((l) => l !== '');
    if (type !== 'list' && options.length > 0) throw badInput(at('opciones'), own('Las opciones son de un campo de tipo lista.'));
    if (type === 'list' && options.length === 0) throw badInput(at('opciones'), phrase`¿Qué opciones tiene la lista ${quote(label)}?`);
    await freeField(desk, book, at, label, null);
    book.plan.push([
      'fields.create',
      {
        workspaceId: desk.ws,
        label,
        type,
        ...(o.lado === undefined ? {} : { appliesTo: SIDE[o.lado] }),
        ...(o.en_lista === undefined ? {} : { showInList: o.en_lista }),
        ...(options.length === 0 ? {} : { options: options.map((l) => ({ label: l })) }),
      },
    ]);
    return;
  }
  const found = await fieldNamed(desk, at, given(at, 'campo', o.campo, own('Di cuál campo.')));
  const part = found.role === 'category' || found.role === 'contact';
  if (o.que === 'reactivar_campo') {
    book.plan.push(['fields.reactivate', found.id]);
    return;
  }
  if (o.que === 'desactivar_campo') {
    if (part) throw new ToolFault('no_se_puede', phrase`${quote(found.label)} es parte del libro: quitarlo lo hace la persona.`, { field: at('campo') });
    // Cuadra usa algunos por su papel: la forma de pago, el fondo, lo conciliado.
    if (found.role !== null) book.unsure.push(phrase`${quote(found.label)} lo usa Cuadra para algo más que anotar: mira que de verdad se quiera quitar.`);
    book.plan.push(['fields.deactivate', found.id]);
    return;
  }
  const label = clean(o.nombre);
  if (part && o.lado !== undefined) throw badInput(at('lado'), phrase`A ${quote(found.label)} solo se le cambia el nombre.`);
  if (label !== '' && label !== found.label) await freeField(desk, book, at, label, found.id);
  const patch = {
    ...(label === '' ? {} : { label }),
    ...(o.lado === undefined ? {} : { appliesTo: SIDE[o.lado] }),
    ...(o.en_lista === undefined ? {} : { showInList: o.en_lista }),
  };
  if (Object.keys(patch).length === 0) throw badInput(at('nombre'), own('Di qué cambiar.'));
  book.plan.push(['fields.update', found.id, patch]);
}

// ── Vistas ───────────────────────────────────────────────────────────────────────────

const PERIOD_WORDS: Record<PeriodName, string> = {
  hoy: 'hoy',
  ayer: 'ayer',
  esta_semana: 'esta semana',
  este_mes: 'este mes',
  mes_pasado: 'el mes pasado',
  este_trimestre: 'este trimestre',
  trimestre_pasado: 'el trimestre pasado',
  este_año: 'este año',
  año_pasado: 'el año pasado',
  ultimos_30_dias: 'los últimos 30 días',
  ultimos_12_meses: 'los últimos 12 meses',
  todo: 'todo',
};
const VIEW_KINDS: Record<ViewRecipe['kind'], string> = { filter: 'de movimientos', summary: 'de resumen', report: 'de informe' };

/** Por su nombre: no tienen referencia. */
async function viewNamed(book: Book, o: Operation, at: At): Promise<SavedView> {
  const said = clean(o.vista);
  if (said === '') throw badInput(at('vista'), own('Di cuál vista.'));
  const views = await book.views();
  const wanted = normalizeSearch(said);
  const exact = views.filter((v) => normalizeSearch(v.name) === wanted);
  const found = exact.length > 0 ? exact : views.filter((v) => normalizeSearch(v.name).includes(wanted));
  if (found.length === 1) return found[0]!;
  const list = (found.length > 0 ? found : views).slice(0, 10).map((v) => phrase`${quote(v.name)} (${wordOf(VIEW_KINDS, v.kind)})`);
  if (found.length > 1) throw new ToolFault('ambiguo', phrase`Hay varias vistas que se llaman parecido a ${quote(said)}: ${joined(list)}. Pregunta cuál es.`, { field: at('vista'), options: list });
  throw new ToolFault('no_existe', list.length === 0 ? own('Este libro no tiene vistas guardadas.') : phrase`No hay ninguna vista que se llame ${quote(said)}. Hay: ${joined(list)}.`, { field: at('vista'), options: list });
}

function freeViewName(views: readonly SavedView[], at: At, kind: ViewRecipe['kind'], name: string, except: string | null): void {
  const same = views.find((v) => v.id !== except && v.kind === kind && v.name.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'));
  if (same !== undefined) throw exists(at('nombre'), phrase`Ya hay una vista ${quote(same.name)}.`);
}

async function view(desk: Desk, book: Book, o: Operation, at: At): Promise<void> {
  if (o.que === 'guardar_vista') {
    const name = given(at, 'nombre', o.nombre, own('Falta el nombre de la vista.'));
    if (FILTER_KEYS.every((k) => o[k] === undefined)) throw badInput(at('periodo'), phrase`¿Qué debe enseñar ${quote(name)}? Di un periodo, una cuenta, una categoría, una persona, un tipo o un texto.`);
    freeViewName(await book.views(), at, 'filter', name, null);
    const { filter, said } = await movementFilter(desk, o, { preset: 'all' });
    book.plan.push(['views.save', { workspaceId: desk.ws, name, recipe: { v: 1, kind: 'filter', filter }, ...(o.fijada === undefined ? {} : { pinned: o.fijada }) }]);
    // El historial solo dice que se guardó: la tarjeta tiene que decir qué enseña.
    const shown = [
      ...(o.periodo === undefined ? [] : [wordOf(PERIOD_WORDS, o.periodo)]),
      ...(o.desde === undefined ? [] : [phrase`desde ${day(o.desde.trim())}`]),
      ...(o.hasta === undefined ? [] : [phrase`hasta ${day(o.hasta.trim())}`]),
      ...Object.entries(said).flatMap(([key, value]) => (typeof value === 'string' ? [phrase`${argument(key)}: ${value}`] : [])),
    ];
    book.notes.push(phrase`La vista ${quote(name)} enseña: ${joined(shown, '; ')}.`);
    return;
  }
  const found = await viewNamed(book, o, at);
  if (o.que === 'quitar_vista') {
    book.plan.push(['views.remove', found.id]);
    return;
  }
  const name = clean(o.nombre);
  if (name !== '') freeViewName(await book.views(), at, found.kind, name, found.id);
  const patch = { ...(name === '' ? {} : { name }), ...(o.fijada === undefined ? {} : { pinned: o.fijada }) };
  if (Object.keys(patch).length === 0) throw badInput(at('nombre'), own('Di qué cambiar: el nombre o si queda fijada.'));
  book.plan.push(['views.update', found.id, patch]);
}

// ── La herramienta ───────────────────────────────────────────────────────────────────

const AREAS: Record<What, (desk: Desk, book: Book, o: Operation, at: At) => Promise<void>> = {
  crear_cuenta: account,
  cambiar_cuenta: account,
  saldo_inicial: account,
  recuperar_cuenta: account,
  crear_opcion: option,
  cambiar_opcion: option,
  desactivar_opcion: option,
  reactivar_opcion: option,
  crear_campo: field,
  cambiar_campo: field,
  desactivar_campo: field,
  reactivar_campo: field,
  guardar_vista: view,
  cambiar_vista: view,
  quitar_vista: view,
};

export const organizar = defineWrite({
  name: 'organizar_libro',
  title: 'Organizar el libro',
  description:
    'Crear o cambiar cuentas de dinero y su saldo inicial, categorías y otras opciones de lista, campos propios y vistas guardadas; desactivar y volver a poner. Las personas van en guardar_persona y las metas en planificar. Archivar, borrar, juntar dos categorías y lo contable o fiscal lo hace la persona.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const items = input.operaciones;
    if (items.length === 0) throw badInput(own('operaciones'), own('Di al menos una.'));
    if (items.length > MAX_OPERATIONS) throw badInput(own('operaciones'), own('Demasiadas de una vez: repártelas en varias llamadas.'));
    const plan: Step[] = [];
    const notes: Said[] = [];
    const unsure: Said[] = [];
    let kept: Promise<SavedView[]> | undefined;
    const book: Book = {
      plan,
      notes,
      unsure,
      views: () => (kept ??= Promise.all((['filter', 'summary', 'report'] as const).map((k) => desk.cuadra.views.list(desk.ws, k))).then((all) => all.flat() as SavedView[])),
    };
    for (const [i, o] of items.entries()) {
      const at = atItem('operaciones', items.length > 1, i);
      const extra = (Object.keys(o) as (keyof Operation)[]).find((key) => key !== 'que' && o[key] !== undefined && !TAKES[o.que].includes(key));
      if (extra !== undefined) throw badInput(at(extra), phrase`En ${argument(o.que)} no va ${argument(extra)}.`);
      await AREAS[o.que](desk, book, o, at);
    }
    return { plan, notes, unsure };
  },
});
