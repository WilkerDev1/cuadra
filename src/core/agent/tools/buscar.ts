import { DomainError } from '../../errors';
import type { TxSort } from '../../types';
import type { LockedOp, RelationRole } from '../../services/relations';
import { clamp, FILTER_PROPERTIES, type FilterInput, movementFilter, NOT_FOUND, rangeOf, sayRange } from '../filter';
import { fromRef } from '../names';
import { count, dayOr, joined, moment, own, quote, quoteOr, rate, rows, wordOf, type OutObject } from '../out';
import { integer, object, oneOf, text } from '../schema';
import { badInput, defineTool, ToolFault, type Desk } from '../tool';
import { entityRef, movementRows } from './movements';
import { pageThatFits } from './page';

const ORDERS = {
  fecha_reciente: { by: 'date', dir: 'desc' },
  fecha_antigua: { by: 'date', dir: 'asc' },
  monto_mayor: { by: 'amount', dir: 'desc' },
  monto_menor: { by: 'amount', dir: 'asc' },
  ultimo_anotado: { by: 'recorded_at', dir: 'desc' },
} as const satisfies Record<string, TxSort>;
type OrderName = keyof typeof ORDERS;
const ORDER_NAMES = Object.keys(ORDERS) as unknown as readonly [OrderName, ...OrderName[]];

const ROLES: Record<RelationRole, string> = {
  pays: 'paga o cobra esta deuda',
  charges: 'es parte de esta deuda',
  posted_from: 'salió de este fijo',
  reconciled_in: 'está en esta conciliación',
  invoiced_in: 'es de esta factura',
  adjusts: 'ajusta este conteo de caja',
  split_with: 'es del mismo recibo',
  other_side: 'es la otra parte de la transferencia',
  in_batch: 'se anotó en este lote',
  converted_from: 'viene de esta cotización',
  reported_in: 'se informa a impuestos en este mes',
  belongs_to: 'es de',
};
const LOCKED: Record<LockedOp, string> = { amount: 'cambiar el monto', date: 'cambiar la fecha', kind: 'cambiar si entra o sale', void: 'anularlo', restore: 'recuperarlo' };

/** Todo lo de un movimiento. Se lee por la lista del libro: uno de otro espacio no aparece. */
async function detail(desk: Desk, ref: string): Promise<{ value: OutObject; id: string }> {
  const { cuadra, ws } = desk;
  const id = fromRef(desk, 'movimiento', own('movimiento'), ref);
  const { items } = await cuadra.queries.listTransactions(ws, { filter: { ids: [id], status: 'all' }, limit: 1 });
  const m = items[0];
  if (m === undefined) throw new DomainError('not_found', { id });
  const [[row], relations, files, vouchers, receipt, taxes] = await Promise.all([
    movementRows(desk, [m]),
    cuadra.relations.of({ type: 'movement', id }),
    cuadra.attachments.list(id),
    cuadra.vouchers.list(ws, { target: { transactionId: id } }),
    m.split === null ? null : cuadra.transactions.splitOf(id),
    m.taxes.length === 0 ? [] : cuadra.taxes.list(ws, { includeInactive: true }),
  ]);
  const taxOf = new Map(taxes.map((t) => [t.id, t]));
  const parts = receipt === null ? [] : await movementRows(desk, receipt.parts);
  return {
    id,
    value: {
      movimiento: {
        ...row!,
        anotado_el: moment(m.recordedAt),
        ...(m.status === 'voided' ? { por_que_se_anulo: quoteOr(m.voidReason) ?? own('no se dijo') } : {}),
        ...(m.taxes.length === 0 ? {} : {
          impuestos: m.taxes.map((t) => ({ impuesto: quote(taxOf.get(t.taxId)?.name ?? ''), tasa: rate(taxOf.get(t.taxId)?.rateBp ?? 0), sobre: desk.money(t.baseMinor), monto: desk.money(t.amountMinor) })),
        }),
        comprobantes: vouchers.map((v) => (v.number === null ? own('se dijo que no tiene') : quote(v.number))),
        archivos: files.slice(0, 20).map((f) => quote(f.name)),
        conciliado: m.statement?.done === true,
      },
      ...(parts.length === 0 ? {} : { partes_del_recibo: rows(parts) }),
      relacionado: rows(
        relations.related.map((r) => ({
          que: wordOf(ROLES, r.role),
          ref: entityRef(desk, r.ref),
          nombre: quoteOr(r.label),
          ...(r.number === null ? {} : { numero: count(r.number) }),
          monto: desk.moneyOr(r.amountMinor),
          fecha: dayOr(r.date),
          ...(r.voided ? { anulado_o_terminado: true } : {}),
        })),
      ),
      ...(relations.locks.length === 0 ? {} : {
        no_se_puede: joined([...new Set(relations.locks.map((l) => wordOf(LOCKED, l.op)))]),
        porque: joined([...new Set(relations.locks.map((l) => quote(desk.phrases.error(new DomainError(l.code)))))], ' '),
      }),
    },
  };
}

const TOOL = 'buscar_movimientos';
export const buscar = defineTool({
  name: TOOL,
  title: 'Buscar movimientos',
  description:
    'La lista de movimientos (cada entrada, salida o transferencia anotada, una por fila) que cumplen lo que pidas, con el total de todos aunque no quepan. Úsala para encontrar un pago o cobro concreto o ver qué hay detrás de una cifra. Sin periodo busca en todo el libro. Con movimiento, da el detalle de uno: partes, impuestos, comprobante, a qué deuda o factura va y qué impide cambiarlo. Para sumas por categoría, persona o mes usa resumir_dinero.',
  input: object({
    ...FILTER_PROPERTIES,
    movimiento: text('Referencia de un solo movimiento (mov_1) para ver su detalle. Va sin nada más.'),
    orden: oneOf(ORDER_NAMES, 'Por defecto, fecha_reciente.'),
    limite: integer('Cuántas filas, de 1 a 50. Por defecto, 20.'),
    continuar: text('La referencia de siguiente_pagina (mas_1) de la respuesta anterior, para ver las filas que siguen. Va sin nada más, salvo limite.'),
  }),
  risk: 'read',
  async run(desk, input) {
    const { cuadra, ws } = desk;
    const { movimiento, continuar, limite, ...asked } = input;
    if (movimiento !== undefined) {
      if (Object.keys(asked).length > 0 || continuar !== undefined) throw badInput(own('movimiento'), own('Para ver el detalle de un movimiento, manda solo movimiento.'));
      const { value, id } = await detail(desk, movimiento);
      return { value, show: [{ kind: 'entity', ref: { type: 'movement', id } }] };
    }
    let cursor: string | undefined;
    let wanted: FilterInput & { orden?: OrderName | undefined } = asked;
    if (continuar !== undefined) {
      if (Object.keys(asked).length > 0) throw badInput(own('continuar'), own('Para seguir una lista, manda solo continuar: ya recuerda lo que se buscaba.'));
      const page = desk.refs.resume(ws, TOOL, continuar);
      if (page === null) throw new ToolFault('no_existe', own('Esa página no es de esta búsqueda. Haz la búsqueda otra vez.'), { field: own('continuar') });
      cursor = page.cursor;
      wanted = page.input as typeof wanted;
    }
    const { filter, said } = await movementFilter(desk, wanted, { preset: 'all' });
    const { page, rows: items } = await pageThatFits(clamp(limite, 20, 1, 50), async (limit) => {
      const found = await cuadra.queries.listTransactions(ws, { filter, sort: ORDERS[wanted.orden ?? 'fecha_reciente'], limit, ...(cursor === undefined ? {} : { cursor }) });
      return { page: found, rows: await movementRows(desk, found.items) };
    });
    const { totals, cash } = page;
    // Con status 'all', count ya lleva los anulados dentro.
    const total = filter.status === 'voided' ? totals.voidedCount : totals.count;
    return {
      value: {
        periodo: sayRange(await rangeOf(desk, filter.period!)),
        buscado: said,
        movimientos: rows(items, total),
        ...(total === 0 && filter.text !== undefined ? { si_no_aparece: own(NOT_FOUND) } : {}),
        ...(page.nextCursor === null ? {} : { siguiente_pagina: desk.refs.page(ws, { tool: TOOL, input: wanted, cursor: page.nextCursor }) }),
        // Lo mismo que dice arriba la lista de Movimientos: hasta hoy, y aparte lo que ya tiene fecha futura.
        de_todos_ellos: {
          entro: desk.money(cash.inMinor),
          salio: desk.money(cash.outMinor),
          diferencia: desk.money(cash.netMinor),
          ...(cash.scheduled === null ? {} : { con_fecha_futura_y_sin_contar: { entrara: desk.money(cash.scheduled.inMinor), saldra: desk.money(cash.scheduled.outMinor) } }),
          ...(totals.transfersInMinor === 0 && totals.transfersOutMinor === 0 ? {} : { transferencias_que_no_cuentan: { llegaron: desk.money(totals.transfersInMinor), salieron: desk.money(totals.transfersOutMinor) } }),
        },
      },
      show: [{ kind: 'movements', filter, label: own('Ver en Movimientos') }],
    };
  },
});
