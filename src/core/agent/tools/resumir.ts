import { lastYearRange } from '../../books/fiscal';
import { cashEnd, resolvePeriod } from '../../recipes';
import { addMonths, diffDays, sameDaysBefore } from '../../dates';
import { normalizeSearch } from '../../text';
import type { GroupBy, IsoDate, SummaryGroup, TxFilter } from '../../types';
import { edgeDay, FILTER_PROPERTIES, firstDay, movementFilter, noField, NOT_FOUND, rangeOf, sayRange, type FilterInput } from '../filter';
import { roleField } from '../names';
import { count, MAX_ROWS, own, period, phrase, quote, rows, wordOf, type OutObject } from '../out';
import { object, oneOf, text } from '../schema';
import { badInput, defineTool, ToolFault, type Desk } from '../tool';

const UNITS = { dia: 'day', semana: 'week', mes: 'month', trimestre: 'quarter', año: 'year' } as const;
const GROUPS = ['nada', 'categoria', 'persona', 'cuenta', 'tipo', 'dia', 'semana', 'mes', 'trimestre', 'año', 'campo', 'gastos_pequeños'] as const;
type GroupName = (typeof GROUPS)[number];
const isUnit = (g: GroupName): g is keyof typeof UNITS => Object.hasOwn(UNITS, g);

async function groupBy(desk: Desk, by: Exclude<GroupName, 'gastos_pequeños'>, campo: string | undefined): Promise<GroupBy> {
  if (by !== 'campo' && campo !== undefined) throw badInput(own('campo'), own('campo solo va con agrupar_por "campo".'));
  if (by === 'nada' || by === 'tipo') return { by: 'kind' };
  if (by === 'cuenta') return { by: 'account' };
  if (isUnit(by)) return { by: 'period', unit: UNITS[by] };
  const fields = await desk.fields();
  if (by === 'campo') {
    if (campo === undefined) throw badInput(own('campo'), own('Di también campo: el nombre del campo por el que agrupar.'));
    const field = fields.find((f) => normalizeSearch(f.label) === normalizeSearch(campo));
    if (field === undefined) throw noField(fields, own('campo'), campo);
    if (field.type === 'number') {
      throw badInput(own('campo'), phrase`${quote(field.label)} es un campo de número y Resumen no agrupa por él: juntaría los que tienen el mismo número, sin sumarlos. Su valor sale en cada movimiento de buscar_movimientos, en campos.`);
    }
    return { by: 'field', fieldId: field.id };
  }
  const field = roleField(fields, by === 'categoria' ? 'category' : 'contact');
  if (field === undefined) throw new ToolFault('no_existe', by === 'categoria' ? own('Este libro no lleva categorías.') : own('Este libro no lleva personas.'), { field: own('agrupar_por') });
  return { by: 'field', fieldId: field.id };
}

const figures = (desk: Desk, g: Pick<SummaryGroup, 'inMinor' | 'outMinor' | 'netMinor' | 'count'>): OutObject => ({
  entro: desk.money(g.inMinor),
  salio: desk.money(g.outMinor),
  diferencia: desk.money(g.netMinor),
  movimientos: count(g.count),
});

/** Lo que más dinero movió va primero, que es lo que se pregunta; el tiempo, en su orden. */
const weight = (g: SummaryGroup): number => Math.max(g.inMinor, g.outMinor);

function groupName(desk: Desk, by: GroupBy, name: GroupName, g: SummaryGroup): OutObject {
  if (g.key === null) return { nombre: name === 'categoria' ? own('sin categoría') : name === 'persona' ? own('sin persona') : own('sin valor') };
  if (by.by === 'period') return { [name === 'semana' ? 'semana_del' : name]: period(g.key) };
  if (by.by === 'account') return { ref: desk.ref('cuenta', g.key), nombre: quote(g.label) };
  if (name === 'categoria' || name === 'persona') return { ref: desk.ref(name, g.key), nombre: quote(g.label) };
  if (name === 'tipo') return { nombre: wordOf({ income: 'entradas', expense: 'salidas' }, g.key as 'income' | 'expense') };
  return { nombre: quote(g.label) };
}

async function smallSpend(desk: Desk, asked: FilterInput): Promise<{ value: OutObject }> {
  desk.needs('small_spend');
  const { periodo, desde, hasta, ...others } = asked;
  if (Object.values(others).some((v) => v !== undefined)) throw badInput(own('agrupar_por'), own('Con gastos_pequeños solo valen periodo, o desde y hasta.'));
  const { filter } = await movementFilter(desk, { periodo, desde, hasta }, { preset: 'this_month' });
  const { from, to } = await rangeOf(desk, filter.period!);
  if (from === null || to === null) throw badInput(own('periodo'), own('Para los gastos pequeños hace falta un periodo con principio y fin, por ejemplo este_mes.'));
  const s = await desk.cuadra.smallSpend.get(desk.ws, { from, to }, { limit: 50 });
  return {
    value: {
      periodo: sayRange({ from, to }),
      que_es: own('Gastos pequeños que se repiten: café, colmado, pasajes. Uno solo no se nota; juntos, sí.'),
      ...(s.capMinor === null ? { no_se_sabe_todavia: own('Hay muy poco anotado para saber qué gasto es pequeño en este libro. No des estas cifras.') } : { se_cuenta_como_pequeño_hasta: desk.money(s.capMinor) }),
      total: desk.money(s.totalMinor),
      movimientos: count(s.count),
      al_año_a_este_ritmo_aproximado: desk.moneyOr(s.yearlyMinor),
      grupos: rows(
        s.groups.map((g) => ({
          nombre: g.label === null ? quote(desk.phrases.smallGroup(g.key)) : quote(g.label),
          total: desk.money(g.totalMinor),
          veces: count(g.count),
          promedio: desk.money(g.averageMinor),
          al_año_aproximado: desk.moneyOr(g.yearlyMinor),
          antes: desk.moneyOr(g.trend?.previousMinor),
        })),
        s.groups.length + s.moreGroups,
      ),
    },
  };
}

type DateRangeRead = { from: IsoDate | null; to: IsoDate | null };
const UNIT_DAYS: Record<(typeof UNITS)[keyof typeof UNITS], number> = { day: 1, week: 7, month: 30.4, quarter: 91.3, year: 365.25 };
/** Hasta aquí las cajas son las de Resumen, vacías incluidas: un año día por día cabe. */
const WIDE = 400;
/** Diez años día por día. Más no lo lee nadie y cuesta segundos. */
const MOST = 3700;

/**
 * Las cajas de tiempo de un periodo muy ancho van del primer movimiento al último: las de antes y las de después solo
 * cuestan. `null`: no hay ninguno, y no hay nada que repartir.
 */
async function buckets(desk: Desk, filter: TxFilter, unit: keyof typeof UNIT_DAYS, range: DateRangeRead): Promise<TxFilter | null> {
  // Sin principio las cajas ya empiezan en el primer movimiento: ahí solo las dispara un fin que esté muy lejos.
  if (diffDays(range.from ?? desk.today, range.to ?? desk.today) / UNIT_DAYS[unit] <= WIDE) return filter;
  const [first, last] = await Promise.all([edgeDay(desk, filter, 'asc'), edgeDay(desk, filter, 'desc')]);
  if (first === null || last === null) return null;
  if (diffDays(first, last) / UNIT_DAYS[unit] > MOST) throw badInput(own('agrupar_por'), own('Son demasiados tramos: agrupa por mes o por año, o acorta el periodo.'));
  return { ...filter, period: { from: first, to: last } };
}

/** De una serie de tiempo que no cabe se enseña el final, que es lo que se suele preguntar: hasta lo último que tiene algo. */
function latest(groups: readonly SummaryGroup[]): readonly SummaryGroup[] {
  if (groups.length <= MAX_ROWS) return groups;
  let end = groups.length;
  while (end > 0 && groups[end - 1]!.count === 0) end -= 1;
  return end === 0 ? groups.slice(-MAX_ROWS) : groups.slice(Math.max(0, end - MAX_ROWS), end);
}

const COMPARE = ['periodo_anterior', 'año_pasado'] as const;

/**
 * Las mismas fechas un año antes, como las compara contabilidad: un febrero entero se lleva su 29. Solo cuando el tramo
 * empieza el día 1; suelto, el 28 de febrero va contra el 28 y no contra dos días.
 */
const yearBefore = (from: IsoDate, end: IsoDate, to: IsoDate): { from: IsoDate; to: IsoDate } =>
  from.endsWith('-01') ? lastYearRange(from, end, end < to) : { from: addMonths(from, -12), to: addMonths(end, -12) };

export const resumir = defineTool({
  name: 'resumir_dinero',
  title: 'Cuánto entró y salió',
  description:
    'Cuánto entró, salió y la diferencia en un periodo que ya pasó o va corriendo, con filtros y repartido por categoría, persona, cuenta, mes u otro campo. Úsala para «en qué se me fue el dinero», «cuánto vendí en mayo», «cuánto le he pagado a alguien». Entrada no es venta: incluye cobros de fiado, aportes y préstamos, y lo fiado entra al cobrarse; para ventas filtra por sus categorías. Puede comparar con el periodo anterior o con el año pasado. Sin periodo, este mes. Las transferencias entre cuentas propias no cuentan. No trae los movimientos uno a uno (buscar_movimientos), lo que está por venir, el presupuesto o las metas (mirar_adelante), ni lo que se debe (consultar_personas).',
  input: object({
    agrupar_por: oneOf(GROUPS, 'Cómo repartirlo. Por defecto, nada. gastos_pequeños junta café, colmado y otros gastos menudos que se repiten.'),
    campo: text('Con agrupar_por "campo": el nombre del campo propio del libro, por ejemplo Fondo o Método de pago. Los de número no agrupan.'),
    comparar: oneOf(COMPARE, 'Añade las mismas cifras de otro periodo: el anterior (mayo contra abril) o las mismas fechas del año pasado. Si el periodo va a medias, compara los mismos días.'),
    ...FILTER_PROPERTIES,
  }),
  risk: 'read',
  // Antes comparar era sí o no.
  adapt: ({ comparar, ...rest }) => (comparar === undefined || comparar === false ? rest : { ...rest, comparar: comparar === true ? 'periodo_anterior' : comparar }),
  async run(desk, input) {
    const { cuadra, ws } = desk;
    const { agrupar_por: name = 'nada', campo, comparar, ...asked } = input;
    if (name === 'gastos_pequeños') return smallSpend(desk, asked);
    if (asked.estado === 'anulados') throw badInput(own('estado'), own('Lo anulado no suma. Para verlo, usa buscar_movimientos.'));
    // Con «todos» las sumas son las mismas: se quita, para no decir que se contó algo anulado.
    if (asked.estado === 'todos') delete asked.estado;
    // Pedir solo lo que nunca suma daría 0.00 con movimientos, que se lee como que no hubo nada.
    if (asked.tipos?.some((t) => t === 'transferencia' || t === 'saldo_inicial') === true) {
      throw badInput(own('tipos'), own('Las transferencias entre cuentas propias y los saldos iniciales no son dinero que entre ni salga: no se suman. Para verlos usa buscar_movimientos.'));
    }
    const by = await groupBy(desk, name, campo);
    const { filter, said } = await movementFilter(desk, asked, { preset: 'this_month' });
    const clock = await desk.clock();
    const range = resolvePeriod(filter.period, clock);
    const counted = cashEnd(range, desk.today);
    let before: TxFilter | null = null;
    if (comparar !== undefined) {
      if (range.from === null || range.to === null) throw badInput(own('comparar'), own('Para comparar hace falta un periodo con principio y fin.'));
      const period = comparar === 'año_pasado' ? yearBefore(range.from, counted!, range.to) : sameDaysBefore({ from: range.from, to: range.to }, counted!, clock.rules);
      before = { ...filter, period };
    }
    const spread = by.by === 'period' ? await buckets(desk, filter, by.unit, range) : filter;
    const [now, prev, first] = await Promise.all([
      cuadra.queries.summarize(ws, spread === null ? { filter, groupBy: { by: 'kind' } } : { filter: spread, groupBy: by }),
      // De lo anterior solo salen los totales cuando el reparto es por tiempo.
      before === null ? null : cuadra.queries.summarize(ws, { filter: before, groupBy: by.by === 'period' ? { by: 'kind' } : by }),
      before === null ? null : firstDay(desk),
    ]);

    const old = new Map(prev?.groups.map((g) => [g.key, g]) ?? []);
    // Una categoría en la que antes se gastaba y ahora no también es una diferencia.
    const gone = by.by === 'period' ? [] : (prev?.groups ?? []).filter((g) => !now.groups.some((n) => n.key === g.key)).map((g) => ({ ...g, inMinor: 0, outMinor: 0, netMinor: 0, count: 0 }));
    const all = spread === null ? [] : [...now.groups, ...gone].filter((g) => by.by === 'period' || g.count > 0 || old.has(g.key));
    const groups = by.by === 'period' ? latest(all) : all.toSorted((a, b) => weight(b) - weight(a));
    // «movimientos» son los que suman, como en Resumen: la cuenta de los totales lleva además transferencias y saldos iniciales.
    const totalOf = (r: typeof now): OutObject => figures(desk, { ...r.totals, count: r.groups.reduce((n, g) => n + g.count, 0) });
    const partial = before !== null && first !== null && resolvePeriod(before.period, clock).from! < first;
    return {
      value: {
        periodo: sayRange(range),
        ...(counted !== range.to && counted !== null ? { contado_hasta: period(counted) } : {}),
        filtros: said,
        ...totalOf(now),
        ...(now.scheduled === null ? {} : { con_fecha_futura_y_sin_contar: { entrara: desk.money(now.scheduled.inMinor), saldra: desk.money(now.scheduled.outMinor) } }),
        ...(prev === null ? {} : { periodo_anterior: { ...sayRange(resolvePeriod(before!.period, clock)), ...totalOf(prev) } }),
        ...(partial ? { ojo_al_comparar: phrase`El libro tiene anotado desde el ${period(first!)}: el periodo con el que se compara no está completo. No saques conclusiones de la diferencia.` } : {}),
        ...(filter.text !== undefined && now.groups.every((g) => g.count === 0) ? { si_no_aparece: own(NOT_FOUND) } : {}),
        ...(name === 'nada' ? {} : {
          reparto: rows(
            groups.map((g) => {
              const was = old.get(g.key);
              return {
                ...groupName(desk, by, name, g),
                ...figures(desk, g),
                ...(prev === null || by.by === 'period' ? {} : { antes: { entro: desk.money(was?.inMinor ?? 0), salio: desk.money(was?.outMinor ?? 0) } }),
              };
            }),
            all.length,
          ),
          orden: by.by !== 'period' ? own('primero lo que más dinero movió') : groups.length < all.length ? own('por fecha; no caben todos y van los últimos que tienen algo') : own('por fecha'),
          ...(name === 'campo' || name === 'categoria' || name === 'persona' ? { que_es_diferencia: own('Lo que entró menos lo que salió en este periodo. No es un saldo ni lo que queda: no cuenta saldos iniciales ni traspasos, y lo que hay está en las cuentas (contexto_del_libro).') } : {}),
        }),
      },
      show: [{ kind: 'movements', filter, label: own('Ver en Movimientos') }],
    };
  },
});
