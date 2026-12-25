import type { AuditAction, AuditEntry, EntityRef } from '../../types';
import { seenByConnection, type AuditFilter } from '../../services/audit';
import { clamp, PERIOD_PROPERTIES, rangeOf, readPeriod, sayRange, type PeriodInput } from '../filter';
import { pageOf, refFault, roleField } from '../names';
import { count, day, moment, own, phrase, quote, rows, unquote, wordOf, type OutObject, type Said } from '../out';
import { flag, integer, listOf, object, oneOf, text } from '../schema';
import { REF_NAMES, type RefKind } from '../refs';
import { badInput, defineTool, type Desk } from '../tool';
import { entityRef, kindWord } from './movements';
import { pageThatFits } from './page';

const ACTIONS = {
  anotado: ['create', 'batch_create', 'import', 'post'],
  cambiado: ['edit', 'config', 'merge', 'budget', 'reserve', 'attach', 'detach', 'skip', 'pause', 'resume'],
  anulado: ['void', 'batch_void', 'discard'],
  recuperado: ['restore', 'batch_restore', 'unarchive'],
  terminado: ['archive', 'end', 'settle', 'close', 'reopen', 'count', 'reconcile', 'issue', 'file', 'review', 'journal'],
} as const satisfies Record<string, readonly AuditAction[]>;
type ActionName = keyof typeof ACTIONS;
const ACTION_NAMES = Object.keys(ACTIONS) as unknown as readonly [ActionName, ...ActionName[]];

/** Cómo llama el historial a cada cosa que tiene referencia. */
const ENTITY: Partial<Record<RefKind, string>> = {
  movimiento: 'transaction',
  cuenta: 'account',
  categoria: 'option',
  persona: 'option',
  deuda: 'debt',
  factura: 'invoice',
  fijo: 'schedule',
  meta: 'goal',
  san: 'san',
  conciliacion: 'statement',
  pregunta: 'question',
};
const LINKS: Record<string, EntityRef['type']> = { transaction: 'movement', account: 'account', debt: 'debt', invoice: 'invoice', schedule: 'schedule', goal: 'goal', statement: 'statement' };
const VIA: Record<NonNullable<AuditEntry['author']>['via'], string> = {
  assistant: 'el asistente de Cuadra',
  mcp: 'un programa conectado',
  cli: 'la terminal',
  android: 'el teléfono',
};
/** Las cifras que el historial guarda y la frase no dice: cuánto fue la cuota, lo apartado o lo contado. */
const FIGURES = { amountMinor: 'monto', totalMinor: 'total', quotaMinor: 'cuota', expectedMinor: 'segun_el_libro', countedMinor: 'contado', differenceMinor: 'diferencia' } as const;
const figures = (desk: Desk, params: AuditEntry['params']): OutObject =>
  Object.fromEntries(Object.entries(FIGURES).flatMap(([key, name]) => (typeof params?.[key] === 'number' ? [[name, desk.money(params[key])]] : [])));
const MAX_LINES = 12;
const MAX_BATCHES = 5;
const BATCH_LINES = 5;

/** Qué llevaba un lote: el historial solo dice cuántos fueron. */
async function batchContents(desk: Desk, batchId: string): Promise<OutObject> {
  const found = await desk.cuadra.queries.listTransactions(desk.ws, { filter: { period: { preset: 'all' }, batchId, status: 'all' }, sort: { by: 'date', dir: 'asc' }, limit: BATCH_LINES });
  const rest = found.totals.count - found.items.length;
  return {
    movimientos: found.items.map((m) => ({ ref: desk.ref('movimiento', m.id), fecha: day(m.date), tipo: kindWord(m), monto: desk.money(m.amountMinor), concepto: quote(m.description), ...(m.status === 'voided' ? { anulado: true } : {}) })),
    ...(rest > 0 ? { mas_movimientos: count(rest) } : {}),
  };
}

async function entryRows(desk: Desk, entries: readonly AuditEntry[]): Promise<OutObject[]> {
  const [fields, accounts] = await Promise.all([desk.fields(), desk.accounts()]);
  const value = (v: string | null): Said => (v === null ? own('nada') : quote(v));
  const people = new Set(roleField(fields, 'contact')?.options.map((o) => o.id));
  const categories = new Set(roleField(fields, 'category')?.options.map((o) => o.id));
  const refOf = ({ entityId: id, entityType }: AuditEntry): Said | undefined => {
    if (id === null) return undefined;
    if (entityType === 'san') return desk.ref('san', id);
    if (entityType === 'question') return desk.ref('pregunta', id);
    if (entityType === 'option' || entityType === 'field_option') return people.has(id) ? desk.ref('persona', id) : categories.has(id) ? desk.ref('categoria', id) : undefined;
    const type = LINKS[entityType];
    return type === undefined ? undefined : entityRef(desk, { type, id } as EntityRef);
  };
  const batches = entries.filter((e) => e.entityType === 'batch' && e.entityId !== null).slice(0, MAX_BATCHES);
  const contents = new Map(await Promise.all(batches.map(async (e) => [e.id, await batchContents(desk, e.entityId!)] as const)));
  return entries.map((e) => {
    const { did, lines } = desk.phrases.change(e, { currency: desk.currency, fields, accounts });
    return {
      ...contents.get(e.id),
      cuando: moment(e.at),
      que: quote(did, 300),
      // Con líneas de antes y ahora, las cifras ya van en ellas.
      ...(lines.length === 0 ? figures(desk, e.params) : { cambios: lines.slice(0, MAX_LINES).map((l) => ({ dato: quote(l.label), antes: value(l.old), ahora: value(l.new) })) }),
      ...(lines.length > MAX_LINES ? { mas_cambios: count(lines.length - MAX_LINES) } : {}),
      // Cómo se presenta un programa lo dice él: también va marcado.
      quien: e.author === undefined ? own('la persona') : e.author.client === '' ? wordOf(VIA, e.author.via) : phrase`${quote(e.author.client, 60)} (${wordOf(VIA, e.author.via)})`,
      ...(e.reverted === undefined ? {} : { ya_se_deshizo: e.reverted === 'all' ? own('entero') : own('en parte') }),
      ref: refOf(e),
    };
  });
}

/** Lo que le pasó a una sola cosa, de lo último a lo primero. */
async function ofOne(desk: Desk, said: string): Promise<OutObject> {
  const text = unquote(said);
  const found = desk.refs.find(desk.ws, null, text);
  if (!found.ok) throw refFault(own('de'), text, found, 'movimiento');
  const entity = ENTITY[found.kind];
  if (entity === undefined) throw badInput(own('de'), phrase`De ${wordOf(REF_NAMES, found.kind)} no hay historial aparte.`);
  const { cuadra } = desk;
  const all = entity === 'transaction' ? await cuadra.transactions.history(found.id) : await cuadra.audit.forEntity(entity, found.id);
  const mine = desk.extra.connection;
  const entries = mine === undefined ? all : all.filter((e) => seenByConnection(e, mine));
  return { de: quote(text), cambios: rows(await entryRows(desk, entries.slice(0, 50)), entries.length) };
}

const TOOL = 'ver_historial';
interface Asked extends PeriodInput {
  readonly que_se_hizo?: readonly ActionName[] | undefined;
  readonly solo_ia?: boolean | undefined;
}
export const historial = defineTool({
  name: TOOL,
  title: 'Historial de cambios',
  description:
    'Qué cambió en el libro y quién lo hizo: lo anotado, corregido y anulado, con el valor de antes y el de ahora, de lo último a lo primero. Úsala para «qué cambió ayer», «quién cambió este monto», «qué ha hecho la IA». Con de, la historia de una sola cosa. Sin periodo, los últimos 30 días. El periodo aquí es cuándo se hizo el cambio, no la fecha del movimiento. No deshace nada: eso lo hace la persona en Historial.',
  input: object({
    ...PERIOD_PROPERTIES,
    de: text('Referencia de una sola cosa (mov_…, fac_…, deu_…, per_…) para ver todo lo que le pasó. Va sin nada más.'),
    que_se_hizo: listOf(oneOf(ACTION_NAMES, 'Una clase de cambio.'), 'Solo estas clases de cambio. terminado: cerrar, saldar, contar la caja, conciliar, emitir.'),
    solo_ia: flag('true: solo lo que no hizo la persona dentro de la app: lo de un asistente, un programa conectado, la terminal o el teléfono.'),
    limite: integer('Cuántos cambios, de 1 a 50. Por defecto, 20.'),
    continuar: text('La referencia de siguiente_pagina (mas_…) para ver los que siguen. Va sin nada más, salvo limite.'),
  }),
  risk: 'read',
  async run(desk, input) {
    const { cuadra, ws } = desk;
    const { de, continuar, limite, ...rest } = input;
    if (de !== undefined) {
      if (Object.keys(rest).length > 0 || continuar !== undefined) throw badInput(own('de'), own('Para la historia de una sola cosa, manda solo de.'));
      return { value: await ofOne(desk, de) };
    }
    let asked: Asked = rest;
    let cursor: string | undefined;
    if (continuar !== undefined) {
      if (Object.keys(rest).length > 0) throw badInput(own('continuar'), own('Para seguir una lista, manda solo continuar: ya recuerda lo que se pidió.'));
      const page = pageOf(desk, TOOL, continuar, own('Esa página no es de este historial. Pídelo otra vez.'));
      asked = page.input;
      cursor = page.cursor;
    }
    const range = await rangeOf(desk, readPeriod(desk, asked) ?? { preset: 'last_30_days' });
    const filter: AuditFilter = {
      ...(range.from === null ? {} : { from: range.from }),
      ...(range.to === null ? {} : { to: range.to }),
      ...(asked.que_se_hizo === undefined || asked.que_se_hizo.length === 0 ? {} : { actions: asked.que_se_hizo.flatMap((a) => [...ACTIONS[a]]) }),
      ...(asked.solo_ia === true ? { assisted: true } : {}),
      ...(desk.extra.connection === undefined ? {} : { seenBy: desk.extra.connection }),
    };
    const [total, { page, rows: items }] = await Promise.all([
      cuadra.audit.count(ws, filter),
      pageThatFits(clamp(limite, 20, 1, 50), async (limit) => {
        const found = await cuadra.audit.list(ws, { ...filter, limit, ...(cursor === undefined ? {} : { cursor }) });
        return { page: found, rows: await entryRows(desk, found.items) };
      }),
    ]);
    return {
      value: {
        periodo: sayRange(range),
        cambios: rows(items, total),
        ...(page.nextCursor === null ? {} : { siguiente_pagina: desk.refs.page(ws, { tool: TOOL, input: { ...asked }, cursor: page.nextCursor }) }),
      },
    };
  },
});
