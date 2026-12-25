// El arqueo de una caja: lo contado frente a lo que dice el libro. Un conteo no se retira, y por eso `decide` lo deja
// siempre en tarjeta. Qué hacer con una diferencia lo dice la persona: si no se dijo, se pregunta.
import { piecesTotal } from '../../denominations';
import type { CashComparison, CashCountInput, CashExplanation } from '../../services/cash';
import type { AccountWithBalance, FieldValues, Minor } from '../../types';
import { readMoney } from '../filter';
import { pick, roleField } from '../names';
import { argument, count, day, joined, own, phrase, quote, type Said } from '../out';
import { integer, listOf, object, oneOf, text, type InputOf } from '../schema';
import { badInput, defineWrite, ToolFault, type Desk, type Planned } from '../tool';
import { categoriesFor, clean, openAccounts, pickAccount, readAmount, REPEAT } from './writing';

const INPUT = object({
  cuenta: text('La caja: nombre o referencia. Sin ella, la única de efectivo.'),
  contado: text('Cuánto hay, como texto: "4500.00".'),
  piezas: listOf(
    object({ valor: text('Valor del billete o la moneda: "500".'), cantidad: integer('Cuántos hay de ese valor.') }, ['valor', 'cantidad']),
    'Billetes y monedas, si se contaron así: la app suma.',
  ),
  si_no_cuadra: oneOf(['dejar', 'ajustar', 'venta'], 'Lo decide la persona. dejar: queda dicho y no se toca el libro. ajustar: se anota lo que falta o sobra. venta: lo que sobra es lo vendido hoy.'),
  categoria: text('Con ajustar: la categoría del ajuste.'),
  descripcion: text('Con ajustar: la descripción del ajuste.'),
  otras_ventas: {
    ...object({ cuenta: text('Donde entró: nombre o referencia.'), monto: text('Como texto: "1200.00".') }, ['cuenta', 'monto']),
    description: 'Con venta: lo vendido hoy que no pasó por la caja.',
  },
  nota: text('Nota del conteo.'),
  repetir: REPEAT,
});
type Input = InputOf<typeof INPUT>;

async function boxOf(desk: Desk, said: string | undefined): Promise<AccountWithBalance> {
  const field = argument('cuenta');
  if (said !== undefined && clean(said) !== '') {
    const account = await pickAccount(desk, field, said);
    if (account.type !== 'cash') {
      throw new ToolFault('no_se_puede', phrase`${quote(account.name)} no es de efectivo: un arqueo es contar billetes y monedas. Las cuentas de banco se concilian en Cuadra.`, { field });
    }
    return account;
  }
  const boxes = (await openAccounts(desk)).filter((a) => a.type === 'cash');
  if (boxes.length === 1) return boxes[0]!;
  if (boxes.length === 0) throw new ToolFault('no_se_puede', own('Este libro no tiene ninguna cuenta de efectivo que contar.'));
  const names = boxes.slice(0, 10).map((a) => phrase`${quote(a.name)} (${desk.ref('cuenta', a.id)})`);
  throw new ToolFault('datos_invalidos', phrase`¿Cuál caja se contó? Pregúntaselo a la persona: ${joined(names)}.`, { field, options: names });
}

/** El total y, si se contó por billetes y monedas, las piezas. */
function counted(desk: Desk, input: Input): { countedMinor: Minor; breakdown?: NonNullable<CashCountInput['breakdown']> } {
  const said = input.contado === undefined ? null : readMoney(desk, argument('contado'), input.contado);
  const pieces = input.piezas ?? [];
  if (pieces.length === 0) {
    if (said === null) throw badInput(argument('contado'), own('¿Cuánto hay en la caja? Di contado o piezas.'));
    return { countedMinor: said };
  }
  const breakdown = pieces.map((p, i) => {
    if (p.cantidad < 0 || p.cantidad > 1_000_000) throw badInput(phrase`piezas[${count(i)}].cantidad`, own('Di cuántos hay: un número entero, de cero en adelante.'));
    return { valueMinor: readAmount(desk, phrase`piezas[${count(i)}].valor`, p.valor), quantity: p.cantidad };
  });
  const total = piecesTotal(breakdown);
  if (said !== null && said !== total) {
    throw badInput(argument('contado'), phrase`Las piezas suman ${desk.money(total)} y contado dice ${desk.money(said)}. Pregunta cuál está bien.`);
  }
  return { countedMinor: total, breakdown };
}

const CLUES: Record<CashExplanation['clues'][number]['why'], Said> = {
  repeated: own('Puede estar anotado dos veces'),
  opposite: own('Puede estar anotado al revés'),
  same: own('Vale justo la diferencia'),
};
const short = (desk: Desk, difference: Minor): Said => (difference < 0 ? phrase`Faltan ${desk.money(-difference)}` : phrase`Sobran ${desk.money(difference)}`);

/** No cuadra y no se dijo qué hacer: se pregunta, con lo que podría explicarlo. */
async function ask(desk: Desk, box: AccountWithBalance, seen: CashComparison): Promise<never> {
  const { differenceMinor, expectedMinor, countedMinor } = seen;
  const why = await desk.cuadra.cash.explain(box.id, differenceMinor);
  const clues = why.clues.slice(0, 3).map((c) => phrase` ${CLUES[c.why]}: ${quote(c.movement.description)} del ${day(c.movement.date)} (${desk.ref('movimiento', c.movement.id)}).`);
  const carried = why.carriedMinor === null ? own('') : phrase` En el conteo anterior ya quedó dicho: ${short(desk, why.carriedMinor)}.`;
  const choices = [own('"dejar" (queda dicho)'), own('"ajustar" (se anota la diferencia)'), ...(seen.day === null ? [] : [own('"venta" (es lo vendido hoy)')])];
  throw new ToolFault(
    'datos_invalidos',
    phrase`${short(desk, differenceMinor)}: el libro dice ${desk.money(expectedMinor)} y se contó ${desk.money(countedMinor)}.${joined(clues, '')}${carried} Pregunta a la persona qué hacer y repite con si_no_cuadra: ${joined(choices)}.`,
    { field: argument('si_no_cuadra') },
  );
}

async function categoryOf(desk: Desk, said: string | undefined, difference: Minor): Promise<FieldValues | undefined> {
  if (said === undefined || clean(said) === '') return undefined;
  const field = roleField(await desk.fields(), 'category');
  const found = pick(desk, 'categoria', argument('categoria'), categoriesFor(field, difference > 0 ? 'in' : 'out'), said);
  return { [field!.id]: { type: 'list', optionId: found.id } };
}

export const contar_caja = defineWrite({
  name: 'contar_caja',
  title: 'Contar la caja',
  description:
    'Arqueo: compara el efectivo contado de una caja con lo que dice el libro y deja el conteo de hoy. Si no cuadra, la persona elige: dejarlo dicho, ajustar o, si sobra, anotarlo como la venta del día. Siempre queda en propuesta, porque un conteo no se retira. Las cuentas de banco no se cuentan.',
  input: INPUT,
  risk: 'write',
  async plan(desk, input): Promise<Planned> {
    const what = input.si_no_cuadra;
    for (const [name, value, needs] of [
      ['categoria', input.categoria, 'ajustar'],
      ['descripcion', input.descripcion, 'ajustar'],
      ['otras_ventas', input.otras_ventas, 'venta'],
    ] as const) {
      if (value !== undefined && what !== needs) throw badInput(argument(name), phrase`${argument(name)} solo va con si_no_cuadra: "${argument(needs)}".`);
    }
    const box = await boxOf(desk, input.cuenta);
    const money = counted(desk, input);
    const seen = await desk.cuadra.cash.compare(box.id, money.countedMinor);
    const difference = seen.differenceMinor;
    if (difference !== 0 && what === undefined) return ask(desk, box, seen);

    const notes: Said[] = [own('Ojo: un conteo no se retira. Deshacer anula lo que anotó, y el conteo queda en el historial.')];
    const step: CashCountInput = { accountId: box.id, ...money, ...(clean(input.nota) === '' ? {} : { note: clean(input.nota) }) };
    if ((await desk.cuadra.cash.list(desk.ws, { accountId: box.id, limit: 1 }))[0]?.date === desk.today) {
      notes.push(phrase`${quote(box.name)} ya se contó hoy: quedarán dos conteos.`);
    }
    if (difference === 0) notes.push(phrase`${quote(box.name)} cuadra con el libro: ${desk.money(seen.expectedMinor)}.`);

    if (what === 'venta') {
      const other = input.otras_ventas;
      if (difference < 0 && other === undefined) throw badInput(argument('si_no_cuadra'), phrase`${short(desk, difference)}: no hay venta que anotar. Pregunta si se deja dicho ("dejar") o se ajusta ("ajustar").`);
      if (difference > 0 && seen.day === null) throw new ToolFault('no_se_puede', own('Este libro no tiene una categoría de ventas. Deja la diferencia dicha o ajústala.'), { field: argument('si_no_cuadra') });
      step.mode = 'day_sales';
      if (difference > 0) notes.push(phrase`Lo que sobra, ${desk.money(difference)}, se anota como venta de hoy.`);
      if (other !== undefined) {
        const account = await pickAccount(desk, own('otras_ventas.cuenta'), other.cuenta);
        if (account.id === box.id) throw badInput(own('otras_ventas.cuenta'), own('Es la misma caja: lo que entró en ella ya está en lo contado.'));
        const amountMinor = readAmount(desk, own('otras_ventas.monto'), other.monto);
        step.otherSales = { accountId: account.id, amountMinor };
        notes.push(phrase`Además, ${desk.money(amountMinor)} de venta de hoy en ${quote(account.name)}.`);
      }
    } else if (what === 'ajustar' && difference !== 0) {
      const values = await categoryOf(desk, input.categoria, difference);
      const description = clean(input.descripcion);
      step.adjustment = { ...(description === '' ? {} : { description }), ...(values === undefined ? {} : { values }) };
      notes.push(phrase`${short(desk, difference)}: se anota hoy ${difference < 0 ? own('una salida') : own('una entrada')} para que el libro diga lo mismo que la caja.`);
    } else if (difference !== 0) {
      notes.push(phrase`${short(desk, difference)}: queda dicho en el conteo y el libro no se toca.`);
    }
    return { plan: [['cash.count', step]], notes };
  },
});
