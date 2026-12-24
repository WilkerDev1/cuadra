import { cashEnd, resolvePeriod } from '../../recipes';
import { sameDaysBefore } from '../../dates';
import { normalizeSearch } from '../../text';
import type { GroupBy, SummaryGroup, TxFilter } from '../../types';
import { FILTER_PROPERTIES, movementFilter, rangeOf, sayRange, type FilterInput } from '../filter';
import { roleField } from '../names';
import { count, joined, own, period, phrase, quote, rows, wordOf, type OutObject } from '../out';
import { flag, object, oneOf, text } from '../schema';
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
    if (field === undefined) {
      const names = fields.filter((f) => f.active).map((f) => quote(f.label));
      throw new ToolFault('no_existe', phrase`No hay ningún campo ${quote(campo)}. Hay: ${joined(names.slice(0, 20))}.`, { field: own('campo'), options: names });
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

export const resumir = defineTool({
  name: 'resumir_dinero',
  title: 'Resumir dinero',
  description:
    'Cuánto entró, cuánto salió y la diferencia en un periodo que ya pasó o va corriendo, con los filtros que quieras y repartido por categoría, persona, cuenta, mes u otro campo. Úsala para «en qué se me fue el dinero», «cuánto vendí en mayo», «cuánto le he pagado a alguien». Puede comparar con el periodo anterior. Sin periodo, este mes. Lo que tiene fecha futura va aparte y las transferencias entre cuentas propias no cuentan. No trae los movimientos uno a uno (buscar_movimientos), ni lo que está por venir, el presupuesto o las metas (mirar_adelante), ni lo que se debe (consultar_personas).',
  input: object({
    agrupar_por: oneOf(GROUPS, 'Cómo repartirlo. Por defecto, nada. gastos_pequeños junta café, colmado y otros gastos menudos que se repiten.'),
    campo: text('Con agrupar_por "campo": el nombre del campo propio del libro, por ejemplo Fondo.'),
    comparar: flag('true: añade las mismas cifras del periodo anterior. Si el periodo va a medias, compara los mismos días.'),
    ...FILTER_PROPERTIES,
  }),
  risk: 'read',
  async run(desk, input) {
    const { cuadra, ws } = desk;
    const { agrupar_por: name = 'nada', campo, comparar, ...asked } = input;
    if (name === 'gastos_pequeños') return smallSpend(desk, asked);
    if (asked.estado === 'anulados') throw badInput(own('estado'), own('Lo anulado no suma. Para verlo, usa buscar_movimientos.'));
    const by = await groupBy(desk, name, campo);
    const { filter, said } = await movementFilter(desk, asked, { preset: 'this_month' });
    const clock = await desk.clock();
    const range = resolvePeriod(filter.period, clock);
    const counted = cashEnd(range, desk.today);
    let before: TxFilter | null = null;
    if (comparar === true) {
      if (range.from === null || range.to === null) throw badInput(own('comparar'), own('Para comparar hace falta un periodo con principio y fin.'));
      before = { ...filter, period: sameDaysBefore({ from: range.from, to: range.to }, counted!, clock.rules) };
    }
    const [now, prev] = await Promise.all([cuadra.queries.summarize(ws, { filter, groupBy: by }), before === null ? null : cuadra.queries.summarize(ws, { filter: before, groupBy: by })]);

    const old = new Map(prev?.groups.map((g) => [g.key, g]) ?? []);
    // Una categoría en la que antes se gastaba y ahora no también es una diferencia.
    const gone = by.by === 'period' ? [] : (prev?.groups ?? []).filter((g) => !now.groups.some((n) => n.key === g.key)).map((g) => ({ ...g, inMinor: 0, outMinor: 0, netMinor: 0, count: 0 }));
    const all = [...now.groups, ...gone].filter((g) => by.by === 'period' || g.count > 0 || old.has(g.key));
    const groups = by.by === 'period' ? all : all.toSorted((a, b) => weight(b) - weight(a));
    const totalOf = (r: typeof now): OutObject => figures(desk, { ...r.totals });
    return {
      value: {
        periodo: sayRange(range),
        ...(counted !== range.to && counted !== null ? { contado_hasta: period(counted) } : {}),
        filtros: said,
        ...totalOf(now),
        ...(now.scheduled === null ? {} : { con_fecha_futura_y_sin_contar: { entrara: desk.money(now.scheduled.inMinor), saldra: desk.money(now.scheduled.outMinor) } }),
        ...(prev === null ? {} : { periodo_anterior: { ...sayRange(resolvePeriod(before!.period, clock)), ...totalOf(prev) } }),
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
          ),
          orden: by.by === 'period' ? own('por fecha') : own('primero lo que más dinero movió'),
        }),
      },
      show: [{ kind: 'movements', filter, label: own('Ver en Movimientos') }],
    };
  },
});
