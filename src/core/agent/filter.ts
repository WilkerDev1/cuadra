// De lo que pide el modelo al filtro de movimientos de siempre. Es el único sitio donde se traduce, y lo usan buscar y
// resumir. Si el buscador de todo el libro (`services/search.ts`, en otra rama) pasa a entender el texto (montos, fechas,
// personas), se cambia aquí y en ningún otro lado: hoy `texto` busca como el campo de Movimientos.
import { addDays, isIsoDate } from '../dates';
import { currencyMarks, Money } from '../money';
import { resolvePeriod } from '../recipes';
import { normalizeSearch } from '../text';
import type { DateRange, Field, FieldCondition, IsoDate, Minor, PeriodPreset, TxFilter, TxKind } from '../types';
import { optionsOf, pick, refFault, roleField } from './names';
import { count, dayOr, joined, own, phrase, quote, unquote, wordOf, type OutObject, type Said } from './out';
import { flag, listOf, object, oneOf, text, type InputOf } from './schema';
import { badInput, ToolFault, type Desk } from './tool';

// ── Fechas ───────────────────────────────────────────────────────────────────────────

const PRESETS = {
  hoy: 'today',
  ayer: 'yesterday',
  esta_semana: 'this_week',
  este_mes: 'this_month',
  mes_pasado: 'last_month',
  este_trimestre: 'this_quarter',
  trimestre_pasado: 'last_quarter',
  este_año: 'this_year',
  año_pasado: 'last_year',
  ultimos_30_dias: 'last_30_days',
  ultimos_12_meses: 'last_12_months',
  todo: 'all',
} as const satisfies Record<string, PeriodPreset | 'yesterday'>;
export type PeriodName = keyof typeof PRESETS;
export const PERIODS = Object.keys(PRESETS) as unknown as readonly [PeriodName, ...PeriodName[]];

export const PERIOD_PROPERTIES = {
  periodo: oneOf(PERIODS, 'Un periodo con nombre. No lo combines con desde ni hasta.'),
  desde: text('Primer día, AAAA-MM-DD, incluido.'),
  hasta: text('Último día, AAAA-MM-DD, incluido.'),
} as const;
export interface PeriodInput {
  readonly periodo?: PeriodName | undefined;
  readonly desde?: string | undefined;
  readonly hasta?: string | undefined;
}

/** Fuera de aquí no hay nada anotado, y sumar días o meses se sale de los años de cuatro cifras. */
const FIRST_DAY = '1900-01-01';
const LAST_DAY = '2999-12-31';
const inRange = (field: Said, said: string, day: IsoDate): void => {
  if (day < FIRST_DAY || day > LAST_DAY) throw badInput(field, phrase`${quote(said, 40)} está muy lejos: entre 1900 y 2999.`);
};

export function readDay(field: Said, said: string): IsoDate {
  const value = said.trim();
  if (!isIsoDate(value)) throw badInput(field, phrase`${quote(value, 40)} no es una fecha. Escríbela como AAAA-MM-DD, por ejemplo 2026-03-05.`);
  inRange(field, value, value);
  return value;
}
export function readMonth(field: Said, said: string): string {
  const value = said.trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw badInput(field, phrase`${quote(value, 40)} no es un mes. Escríbelo como AAAA-MM, por ejemplo 2026-03.`);
  inRange(field, value, `${value}-01`);
  return value;
}

/** Lo que se pidió, o `otherwise`. `null`: no se dijo ningún periodo. */
export function readPeriod(desk: Desk, input: PeriodInput): DateRange | null {
  const { periodo, desde, hasta } = input;
  if (periodo !== undefined && (desde !== undefined || hasta !== undefined)) throw badInput(own('periodo'), own('Usa periodo, o desde y hasta, pero no las dos cosas.'));
  if (periodo !== undefined) {
    const preset = PRESETS[periodo];
    if (preset !== 'yesterday') return { preset };
    const day = addDays(desk.today, -1);
    return { from: day, to: day };
  }
  if (desde === undefined && hasta === undefined) return null;
  // «Desde 0001» o «hasta 9999» quiere decir sin principio o sin fin.
  const open = (said: string | undefined, beyond: (day: string) => boolean): boolean => said === undefined || (isIsoDate(said.trim()) && beyond(said.trim()));
  const from = open(desde, (d) => d < FIRST_DAY) ? undefined : readDay(own('desde'), desde!);
  const to = open(hasta, (d) => d > LAST_DAY) ? undefined : readDay(own('hasta'), hasta!);
  if (from !== undefined && to !== undefined && from > to) throw badInput(own('hasta'), own('La fecha de hasta es anterior a la de desde.'));
  return { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
}
export async function rangeOf(desk: Desk, period: DateRange): Promise<{ from: IsoDate | null; to: IsoDate | null }> {
  const { from, to } = resolvePeriod(period, await desk.clock());
  return { from, to };
}
const MAX_FIELDS_SAID = 20;
export function noField(fields: readonly Field[], at: Said, asked: string): ToolFault {
  const names = fields.filter((f) => f.active).map((f) => quote(f.label));
  const left = names.length - MAX_FIELDS_SAID;
  return new ToolFault('no_existe', phrase`No hay ningún campo ${quote(asked)}. Hay: ${joined(names.slice(0, MAX_FIELDS_SAID))}${left > 0 ? phrase` y ${count(left)} más` : own('')}.`, { field: at, options: names });
}

/** Cuando un texto no aparece, lo anotado puede estar bajo otro nombre. */
export const NOT_FOUND = 'El texto solo se busca en el concepto y la nota de cada movimiento, y ahí no está. Puede estar anotado como categoría, persona u otro campo, o con otra palabra: mira los nombres en contexto_del_libro y filtra con categorias, personas o campos.';
/** El primer o el último día con un movimiento de los que cumplen; null si no hay ninguno. */
export async function edgeDay(desk: Desk, filter: TxFilter, dir: 'asc' | 'desc'): Promise<IsoDate | null> {
  const found = await desk.cuadra.queries.listTransactions(desk.ws, { filter: { ...filter, kinds: filter.kinds ?? ['income', 'expense'] }, sort: { by: 'date', dir }, limit: 1 });
  return found.items[0]?.date ?? null;
}
/** Desde qué día hay entradas o salidas anotadas en el libro. */
export const firstDay = (desk: Desk): Promise<IsoDate | null> => edgeDay(desk, { period: { preset: 'all' } }, 'asc');

export const sayRange = ({ from, to }: { from: IsoDate | null; to: IsoDate | null }): OutObject => ({
  desde: dayOr(from) ?? own('el principio del libro'),
  hasta: dayOr(to) ?? own('sin fin'),
});

// ── Dinero ───────────────────────────────────────────────────────────────────────────

/** «1250.00», «1,250» o «1250.00 DOP», como lo dice cualquiera de estas respuestas. */
export function readMoney(desk: Desk, field: Said, said: string, opts: { negative?: boolean } = {}): Minor {
  const { code } = desk.currency;
  // La moneda del libro puede venir escrita; otra no, y el lector de montos de las pantallas se la tragaría: cien euros
  // acabarían siendo cien pesos.
  let plain = said.trim().toLowerCase();
  for (const mark of currencyMarks('es-DO', desk.currency)) plain = plain.replace(mark.toLowerCase(), ' ');
  plain = plain.trim();
  if (/[\p{L}\p{Sc}]/u.test(plain)) {
    throw badInput(field, phrase`${quote(said, 40)} no es un monto en ${quote(code, 10)}, la moneda de este libro. Escríbelo solo con cifras y punto para los decimales: "1250.00". Cuadra no convierte monedas.`);
  }
  // El lector de las pantallas quita los ceros de sobra, y «1.000» (mil, donde los miles van con punto) entraría como uno.
  if (new RegExp(`\\.\\d{${desk.currency.minorDigits + 1},}`).test(plain)) {
    throw badInput(field, phrase`${quote(said, 40)} tiene más decimales que ${quote(code, 10)}. Los miles van sin punto y el punto es para los decimales: "1000.00".`);
  }
  const read = Money.parse(plain, { locale: 'es-DO', currency: desk.currency, allowNegative: opts.negative === true });
  if (!read.ok) throw badInput(field, phrase`${quote(said, 40)} no es un monto. Escríbelo como texto, con punto para los decimales: "1250.00".`);
  return read.value;
}

// ── El filtro ────────────────────────────────────────────────────────────────────────

export const KINDS = { entrada: 'income', salida: 'expense', transferencia: 'transfer', saldo_inicial: 'opening' } as const satisfies Record<string, TxKind>;
export type KindName = keyof typeof KINDS;
const KIND_NAMES = Object.keys(KINDS) as unknown as readonly [KindName, ...KindName[]];

export const FILTER_PROPERTIES = {
  ...PERIOD_PROPERTIES,
  texto: text('Palabras que deben estar en el concepto o la nota, sin importar tildes ni mayúsculas. Para una persona, una cuenta o una categoría usa su campo.'),
  cuentas: listOf(text('Nombre o referencia (cta_…).'), 'Solo estas cuentas de dinero: una caja, un banco, una tarjeta.'),
  categorias: listOf(text('Nombre o referencia (cat_…).'), 'Solo estas categorías.'),
  personas: listOf(text('Nombre o referencia (per_…).'), 'Solo estas personas o empresas.'),
  tipos: listOf(oneOf(KIND_NAMES, 'entrada: dinero que entró. salida: dinero que salió. transferencia: entre cuentas propias. saldo_inicial: lo que ya había al abrir la cuenta.'), 'Solo estos tipos de movimiento.'),
  monto_min: text('Monto mínimo, como texto: "1000.00".'),
  monto_max: text('Monto máximo, como texto: "5000.00". Para un monto exacto, pon el mismo en los dos.'),
  campos: listOf(
    object({ campo: text('Nombre del campo, tal como sale en contexto_del_libro.'), valor: text('El valor: una opción de su lista, un texto que contenga, un número, una fecha, "sí" o "no".') }, ['campo', 'valor']),
    'Otros campos propios de este libro, como Fondo o Proyecto.',
  ),
  falta: oneOf(['categoria', 'comprobante'], 'Solo lo que está sin categoría, o los gastos que deben llevar comprobante y no lo tienen.'),
  de: text('Referencia de una deuda (deu_…), una factura (fac_…) o un fijo (fij_…): solo los movimientos que la pagaron, la cobraron o salieron de él.'),
  estado: oneOf(['vigentes', 'anulados', 'todos'], 'Por defecto, vigentes. Un movimiento anulado no cuenta en ninguna suma.'),
  conciliado: flag('true: solo lo ya comprobado con el estado de cuenta del banco. false: solo lo que no.'),
} as const;
const FILTER = object(FILTER_PROPERTIES);
export type FilterInput = InputOf<typeof FILTER>;

const YES = ['si', 'true', 'verdadero', '1'];
const NO = ['no', 'false', 'falso', '0'];

function condition(desk: Desk, field: Field, at: Said, said: string): FieldCondition {
  const value = unquote(said);
  switch (field.type) {
    case 'list': {
      // La referencia de una persona o una categoría también vale aquí.
      const kind = field.role === 'contact' ? 'persona' : 'categoria';
      return { fieldId: field.id, op: 'any_of', optionIds: [pick(desk, kind, at, optionsOf(field), value).id] };
    }
    case 'bool': {
      const word = normalizeSearch(value);
      if (!YES.includes(word) && !NO.includes(word)) throw badInput(at, own('Este campo es de sí o no: escribe "sí" o "no".'));
      return { fieldId: field.id, op: 'is', value: YES.includes(word) };
    }
    case 'number': {
      const n = Number(value.replace(/,/g, ''));
      if (value === '' || !Number.isFinite(n)) throw badInput(at, own('Este campo es un número.'));
      return { fieldId: field.id, op: 'between', min: n, max: n };
    }
    case 'date': {
      const day = readDay(at, value);
      return { fieldId: field.id, op: 'date_between', from: day, to: day };
    }
    case 'text':
      return { fieldId: field.id, op: 'contains', value };
  }
}

export interface ReadFilter {
  filter: TxFilter;
  /** Lo que se entendió, con los nombres del libro: así el modelo ve si «Popular» era la cuenta que pensaba. */
  said: OutObject;
}

export async function movementFilter(desk: Desk, input: FilterInput, otherwise: DateRange): Promise<ReadFilter> {
  const filter: TxFilter = { period: readPeriod(desk, input) ?? otherwise };
  const said: Record<string, Said | OutObject | boolean> = {};
  const conditions: FieldCondition[] = [];

  if (input.texto !== undefined && unquote(input.texto) !== '') {
    filter.text = unquote(input.texto);
    said['texto'] = quote(filter.text);
  }
  if ((input.cuentas?.length ?? 0) > 0) {
    const accounts = await desk.accounts();
    const picked = input.cuentas!.map((c) => pick(desk, 'cuenta', own('cuentas'), accounts, c));
    filter.accountIds = picked.map((a) => a.id);
    said['cuentas'] = joined(picked.map((a) => quote(a.name)));
  }
  for (const [key, role, kind] of [['categorias', 'category', 'categoria'], ['personas', 'contact', 'persona']] as const) {
    const asked = input[key] ?? [];
    if (asked.length === 0) continue;
    const field = roleField(await desk.fields(), role);
    if (field === undefined) throw new ToolFault('no_existe', role === 'category' ? own('Este libro no lleva categorías.') : own('Este libro no lleva personas.'), { field: own(key) });
    const picked = asked.map((c) => pick(desk, kind, own(key), optionsOf(field), c));
    conditions.push({ fieldId: field.id, op: 'any_of', optionIds: picked.map((o) => o.id) });
    said[key] = joined(picked.map((o) => quote(o.name)));
  }
  const byField: Said[] = [];
  for (const { campo, valor } of input.campos ?? []) {
    const fields = await desk.fields();
    const wanted = normalizeSearch(unquote(campo));
    const field = fields.find((f) => normalizeSearch(f.label) === wanted);
    if (field === undefined) throw noField(fields, own('campos'), campo);
    conditions.push(condition(desk, field, own('campos'), valor));
    byField.push(phrase`${quote(field.label)}: ${quote(valor)}`);
  }
  if (byField.length > 0) said['campos'] = joined(byField);
  if (conditions.length > 0) filter.fields = conditions;
  if ((input.tipos?.length ?? 0) > 0) {
    filter.kinds = input.tipos!.map((k) => KINDS[k]);
    said['tipos'] = joined(input.tipos!.map((k) => wordOf(KIND_LABELS, k)));
  }
  const min = input.monto_min === undefined ? undefined : readMoney(desk, own('monto_min'), input.monto_min);
  const max = input.monto_max === undefined ? undefined : readMoney(desk, own('monto_max'), input.monto_max);
  if (min !== undefined || max !== undefined) {
    if (min !== undefined && max !== undefined && min > max) throw badInput(own('monto_max'), own('El monto máximo es menor que el mínimo.'));
    filter.amount = { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
    if (min !== undefined) said['monto_min'] = desk.money(min);
    if (max !== undefined) said['monto_max'] = desk.money(max);
  }
  if (input.falta !== undefined) {
    if (input.falta === 'categoria') filter.incomplete = true;
    else filter.receiptMissing = true;
    said['falta'] = input.falta === 'categoria' ? own('sin categoría') : own('sin comprobante');
  }
  if (input.de !== undefined) {
    Object.assign(filter, linkFilter(desk, input.de));
    said['de'] = quote(input.de);
  }
  if (input.estado !== undefined && input.estado !== 'vigentes') {
    filter.status = input.estado === 'todos' ? 'all' : 'voided';
    said['estado'] = input.estado === 'todos' ? own('vigentes y anulados') : own('anulados');
  }
  if (input.conciliado !== undefined) {
    filter.reconciled = input.conciliado;
    said['conciliado'] = input.conciliado;
  }
  return { filter, said };
}

function linkFilter(desk: Desk, said: string): Pick<TxFilter, 'debtId' | 'invoiceId' | 'scheduleId'> {
  const text = unquote(said);
  const found = desk.refs.find(desk.ws, null, text);
  if (!found.ok) throw refFault(own('de'), text, found, 'deuda');
  if (found.kind === 'deuda') return { debtId: found.id };
  if (found.kind === 'factura') return { invoiceId: found.id };
  if (found.kind === 'fijo') return { scheduleId: found.id };
  throw badInput(own('de'), own('Aquí va la referencia de una deuda (deu_), una factura (fac_) o un fijo (fij_).'));
}

export const KIND_LABELS: Record<KindName, string> = { entrada: 'entradas', salida: 'salidas', transferencia: 'transferencias', saldo_inicial: 'saldos iniciales' };

/** Un entero dentro de lo que se admite; fuera, el tope. */
export const clamp = (n: number | undefined, otherwise: number, min: number, max: number): number => Math.min(max, Math.max(min, n ?? otherwise));
