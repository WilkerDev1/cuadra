import { addDays, diffDays } from '../../dates';
import { rateOn, transferTax } from '../../fiscal/do/rates';
import { Money } from '../../money';
import { shareOut } from '../../split';
import { computeTaxes, type TaxRules } from '../../tax-math';
import type { Minor } from '../../types';
import { readDay, readMoney } from '../filter';
import { count, day, own, phrase, quote, rate, rows, type OutObject, type Said } from '../out';
import { integer, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineTool, ToolFault, type Desk } from '../tool';

const OPERATIONS = ['sumar', 'restar', 'multiplicar', 'dividir', 'porcentaje', 'que_porcentaje_es', 'repartir', 'añadir_itbis', 'sacar_itbis', 'impuesto_transferencia', 'dias_entre', 'mover_fecha'] as const;
const INPUT = object(
  {
    operacion: oneOf(
      OPERATIONS,
      'sumar, restar (el primero menos los demás). multiplicar y dividir (un monto por numero). porcentaje (numero por ciento del monto). que_porcentaje_es (el primer monto respecto al segundo). repartir (un monto en partes, sin perder centavos). añadir_itbis (el monto no lo lleva) y sacar_itbis (el monto ya lo lleva). impuesto_transferencia (lo que cobra el banco en República Dominicana por enviar dinero a otra persona). dias_entre (desde y hasta). mover_fecha (desde, más numero de días).',
    ),
    montos: listOf(text('Un monto: "1250.00".'), 'Los montos de la cuenta, como texto. Uno solo en casi todas las operaciones; varios al sumar o restar.'),
    numero: text('Un número, como texto: por cuánto se multiplica o se divide, el porcentaje ("18") o los días.'),
    partes: integer('Al repartir a partes iguales, entre cuántas.'),
    pesos: listOf(integer('Lo que pesa esta parte.'), 'Al repartir en partes desiguales: un entero por parte. [2,1] da el doble a la primera.'),
    desde: text('Fecha AAAA-MM-DD. En impuesto_transferencia, el día de la transferencia.'),
    hasta: text('Fecha AAAA-MM-DD.'),
  },
  ['operacion'],
);
type Input = InputOf<typeof INPUT>;

const MAX_PARTS = 50;
/** «12.5» como fracción exacta. Hasta seis decimales: con un flotante se perdería un centavo. */
function readRatio(said: string | undefined): { num: number; den: number; said: Said } {
  if (said === undefined) throw badInput(own('numero'), own('Falta numero.'));
  // Solo el % del final: «1 5» no es quince.
  const m = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(said.trim().replace(/\s*%$/, ''));
  if (m === null) throw badInput(own('numero'), phrase`${quote(said, 40)} no sirve aquí. Escribe un número positivo, por ejemplo "18" o "2.5".`);
  const den = 10 ** (m[2] ?? '').length;
  return { num: Number(m[1]) * den + Number(m[2] ?? 0), den, said: quote(said, 40) };
}
const WHOLE_DAYS = /^-?\d{1,5}$/;

function amounts(desk: Desk, input: Input, atLeast: number, atMost = Infinity): Minor[] {
  const list = input.montos ?? [];
  if (list.length < atLeast || list.length > atMost) {
    throw badInput(own('montos'), atMost === atLeast ? phrase`Esta operación necesita ${count(atLeast)} en montos y llegaron ${count(list.length)}.` : phrase`Hacen falta al menos ${count(atLeast)} en montos.`);
  }
  return list.map((m, i) => readMoney(desk, phrase`montos[${count(i)}]`, m, { negative: true }));
}
const positive = (minor: Minor): Minor => {
  if (minor < 0) throw badInput(own('montos'), own('Aquí el monto va en positivo.'));
  return minor;
};

/** El ITBIS del libro; si no lleva impuestos, el general de la ley. Lo calcula la misma cuenta que el formulario. */
async function vat(desk: Desk, input: Input, anchor: 'base' | 'gross'): Promise<OutObject> {
  const minor = positive(amounts(desk, input, 1, 1)[0]!);
  const list = (await desk.cuadra.taxes.list(desk.ws)).filter((t) => t.kind === 'vat');
  const ofBook = list[0];
  const asked = input.numero === undefined ? null : readRatio(input.numero);
  const rateBp = asked === null ? (ofBook?.rateBp ?? rateOn('itbis_general', desk.today)?.value ?? 0) : Math.round((asked.num * 100) / asked.den);
  if (rateBp > 10_000) throw badInput(own('numero'), own('La tasa no puede pasar de 100.'));
  const rules: TaxRules = new Map([['vat', { id: 'vat', key: null, kind: 'vat', rateBp, appliesTo: 'both', sortOrder: 0, active: true, from: null, to: null }]]);
  const r = computeTaxes(anchor, minor, [{ taxId: 'vat' }], rules);
  return { sin_itbis: desk.money(r.baseMinor), itbis: desk.money(r.vatMinor), con_itbis: desk.money(r.grossMinor), tasa: rate(rateBp) };
}

async function run(desk: Desk, input: Input): Promise<OutObject> {
  switch (input.operacion) {
    case 'sumar':
      return { resultado: desk.money(Money.sum(amounts(desk, input, 1))) };
    case 'restar': {
      const [first, ...rest] = amounts(desk, input, 2);
      return { resultado: desk.money(Money.sub(first!, Money.sum(rest))) };
    }
    case 'multiplicar': {
      const { num, den } = readRatio(input.numero);
      return { resultado: desk.money(Money.mulDiv(amounts(desk, input, 1, 1)[0]!, num, den)) };
    }
    case 'dividir': {
      const { num, den } = readRatio(input.numero);
      if (num === 0) throw badInput(own('numero'), own('No se puede dividir entre cero.'));
      return { resultado: desk.money(Money.mulDiv(amounts(desk, input, 1, 1)[0]!, den, num)) };
    }
    case 'porcentaje': {
      const { num, den, said } = readRatio(input.numero);
      const minor = amounts(desk, input, 1, 1)[0]!;
      const part = Money.mulDiv(minor, num, den * 100);
      return { porcentaje: said, resultado: desk.money(part), monto_menos_eso: desk.money(Money.sub(minor, part)), monto_mas_eso: desk.money(Money.add(minor, part)) };
    }
    case 'que_porcentaje_es': {
      const [part, whole] = amounts(desk, input, 2, 2).map(positive);
      if (whole === 0) throw badInput(own('montos'), own('El segundo monto no puede ser cero.'));
      return { resultado: rate(Money.mulDiv(part!, 10_000, whole!)) };
    }
    case 'repartir': {
      const minor = positive(amounts(desk, input, 1, 1)[0]!);
      const { partes, pesos } = input;
      if ((partes === undefined) === (pesos === undefined)) throw badInput(own('partes'), own('Di partes, para repartir igual, o pesos, para repartir desigual. Una de las dos.'));
      const size = partes ?? pesos!.length;
      if (size < 1 || size > MAX_PARTS) throw badInput(pesos === undefined ? own('partes') : own('pesos'), phrase`Entre 1 y ${count(MAX_PARTS)} partes.`);
      if (pesos !== undefined && (pesos.some((p) => p < 0) || pesos.every((p) => p === 0))) throw badInput(own('pesos'), own('Los pesos van en positivo y alguno tiene que ser mayor que cero.'));
      const shares = shareOut(minor, pesos ?? Array.from({ length: size }, () => 1));
      return { total: desk.money(minor), partes: rows(shares.map((s) => desk.money(s))), nota: own('Suman exactamente el total: los centavos que sobran van a las primeras.') };
    }
    case 'añadir_itbis':
      return vat(desk, input, 'base');
    case 'sacar_itbis':
      return vat(desk, input, 'gross');
    case 'impuesto_transferencia': {
      const minor = positive(amounts(desk, input, 1, 1)[0]!);
      const date = input.desde === undefined ? desk.today : readDay(own('desde'), input.desde);
      const t = transferTax({ kind: 'third_party', amountMinor: minor, date });
      return { impuesto: desk.money(t.amountMinor), total_que_sale_de_la_cuenta: desk.money(Money.add(minor, t.amountMinor)), tasa: rate(t.rateBp), nota: own('Entre cuentas de la misma persona no se cobra.') };
    }
    case 'dias_entre': {
      const from = input.desde === undefined ? desk.today : readDay(own('desde'), input.desde);
      const to = input.hasta === undefined ? desk.today : readDay(own('hasta'), input.hasta);
      return { desde: day(from), hasta: day(to), dias: count(diffDays(from, to)) };
    }
    case 'mover_fecha': {
      const from = input.desde === undefined ? desk.today : readDay(own('desde'), input.desde);
      const said = (input.numero ?? '').trim();
      if (!WHOLE_DAYS.test(said)) throw badInput(own('numero'), own('Escribe cuántos días, en entero. Con un menos delante, hacia atrás: "-15".'));
      return { desde: day(from), resultado: day(addDays(from, Number(said))) };
    }
  }
}

export const calcular = defineTool({
  name: 'calcular',
  title: 'Calcular',
  description:
    'Hace cuentas exactas con dinero y fechas: sumar, restar, porcentajes, repartir sin perder centavos, poner o quitar el ITBIS, el impuesto por transferir y días entre fechas. Úsala siempre que haya que hacer una cuenta con montos: no la hagas de cabeza. No lee movimientos; lo que ya está sumado en el libro pídelo a resumir_dinero.',
  input: INPUT,
  risk: 'read',
  async run(desk, input) {
    try {
      return { value: await run(desk, input) };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      throw new ToolFault('no_se_puede', own('Ese número es demasiado grande para hacer la cuenta.'));
    }
  },
});
