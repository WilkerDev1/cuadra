import { cardCycle, dueOf, type CardTerms } from '../../card-cycle';
import { firstDay, readDay } from '../filter';
import type { Workspace, AccountType, FieldType, AppliesTo, Id, IsoDate } from '../../types';
import { roleField } from '../names';
import { count, day, dayOr, joined, own, phrase, quote, quoteOr, rows, wordOf, type Out, type OutObject, type Said } from '../out';
import type { RefBook } from '../refs';
import { object, text } from '../schema';
import { defineTool, moduleName } from '../tool';

const ACCOUNT_TYPES: Record<AccountType, string> = { cash: 'efectivo', bank: 'banco', card: 'tarjeta de crédito', savings: 'ahorro', wallet: 'billetera digital', other: 'otra' };
const FIELD_TYPES: Record<FieldType, string> = { text: 'texto', number: 'número', date: 'fecha', list: 'lista', bool: 'sí o no' };
const APPLIES: Record<AppliesTo, string> = { in: 'entradas', out: 'salidas', both: 'las dos cosas' };
const BILL: Record<'none' | 'paid' | 'late' | 'soon' | 'open', string> = { none: 'sin nada que pagar', paid: 'pagado', late: 'vencido', soon: 'vence pronto', open: 'por pagar' };
/** Los nombres de una lista larga van más cortos: aquí hay cientos. */
const SHORT = 60;
const MAX_NAMES = 50;

const names = (items: readonly Said[], total = items.length): OutObject => ({ nombres: joined(items.slice(0, MAX_NAMES)), total: count(total) });

const nextCut = (terms: CardTerms, today: IsoDate): OutObject => {
  const { nextClosing } = cardCycle(terms, today);
  return { fecha: day(nextClosing), se_paga_antes_de: day(dueOf(terms, nextClosing)) };
};

/** Cuáles hay. Con uno solo no hay que decir de cuál se habla. */
export const spaceList = (spaces: readonly Workspace[], refs: RefBook): OutObject => ({
  libros: rows(spaces.map((s) => ({ ref: refs.give(s.id, 'espacio', s.id), nombre: quote(s.name), moneda: quote(s.currency.code, 10), archivado: s.archivedAt !== null }))),
  ...(spaces.length > 1 ? { siguiente_paso: own('Di en espacio de qué libro hablas, con su nombre o su referencia, en todas las llamadas.') } : {}),
});

export const contexto = defineTool({
  name: 'contexto_del_libro',
  title: 'Cuentas, saldos y categorías',
  description:
    'Qué hay en este libro de cuentas: de quién es, su moneda, la fecha de hoy, cada cuenta de dinero (caja, banco, tarjeta) con su saldo (de una tarjeta, además, cuánto se debe, cuándo corta y hasta cuándo se paga), las categorías, los campos propios, qué módulos usa y hasta qué día está cerrado. Llámala primero, una vez por conversación: las demás piden nombres que salen de aquí. Con fecha, da los saldos que había al terminar ese día. No trae movimientos ni lo que deben personas o empresas.',
  input: object({ fecha: text('Saldos al terminar este día, AAAA-MM-DD. Sin fecha, los de hoy.') }),
  risk: 'read',
  anySpace: true,
  async run(desk, input) {
    const { cuadra, ws, space } = desk;
    const asOf = input.fecha === undefined ? null : readDay(own('fecha'), input.fecha);
    const [accounts, fields, rules, closed, first] = await Promise.all([
      asOf === null ? desk.accounts() : cuadra.accounts.list(ws, { includeArchived: true, asOf }),
      desk.fields(),
      desk.rules(),
      cuadra.closings.current(ws),
      firstDay(desk),
    ]);
    const now = asOf === null ? await cuadra.accounts.overview(ws) : null;
    // A una fecha, el total y lo que había en cuentas archivadas son los de la app, no una suma hecha aquí.
    const then = asOf === null ? null : await cuadra.queries.balances(ws, { asOf });
    const cards = asOf === null && accounts.some((a) => a.type === 'card') ? await cuadra.cards.list(ws) : [];
    const standing = new Map(now?.accounts.map((a) => [a.accountId, a]) ?? []);
    const cardOf = new Map(cards.map((c) => [c.accountId, c]));
    const own_ = accounts.filter((a) => a.heldFor === undefined);
    const active = own_.filter((a) => a.archivedAt === null);
    const archived = own_.filter((a) => a.archivedAt !== null);

    const accountRow = (a: (typeof active)[number]): OutObject => {
      const s = standing.get(a.id);
      const card = cardOf.get(a.id);
      return {
        ref: desk.ref('cuenta', a.id),
        nombre: quote(a.name),
        tipo: wordOf(ACCOUNT_TYPES, a.type),
        saldo: desk.money(a.balanceMinor),
        ...(asOf !== null ? {} : {
          ...(a.reservedMinor === 0 ? {} : { apartado_en_metas: desk.money(a.reservedMinor), disponible: desk.moneyOr(a.availableMinor) }),
          ...(a.scheduledMinor === 0 ? {} : { ya_anotado_con_fecha_futura: desk.money(a.scheduledMinor) }),
          ...(s === undefined || s.committedMinor === 0 ? {} : { por_salir_este_mes: desk.money(s.committedMinor) }),
          ...(s === undefined || s.shortMinor === 0 ? {} : { le_falta_para_cubrirlo: desk.money(s.shortMinor) }),
          conciliada_con_el_banco_hasta: dayOr(s?.reconciled?.throughDate),
          ...(s?.lastCount == null ? {} : { ultimo_conteo: phrase`${day(s.lastCount.date)}, diferencia ${desk.money(s.lastCount.differenceMinor)}` }),
          ...(card === undefined ? {} : { debe: desk.money(card.owedMinor) }),
          // Lo gastado después del último corte no se paga todavía: sin el corte que viene parece que no hay nada pendiente.
          ...(card === undefined ? {} : card.terms === null
            ? { sin_dias_de_corte: own('No tiene puestos el día de corte ni el límite de pago: no se sabe cuándo hay que pagarla. Se ponen en la cuenta.') }
            : { proximo_corte: nextCut(card.terms, desk.today) }),
          ...(card?.bill == null ? {} : {
            ultimo_corte: {
              fecha: day(card.bill.closedOn),
              monto: desk.money(card.bill.billMinor),
              falta_por_pagar: desk.money(card.bill.leftMinor),
              pagar_antes_de: day(card.bill.dueOn),
              estado: wordOf(BILL, card.bill.state),
            },
          }),
        }),
      };
    };
    const category = roleField(fields, 'category');
    const contact = roleField(fields, 'contact');
    const live = (f: typeof category) => (f?.options ?? []).filter((o) => o.active && o.mergedIntoId === null);
    const others = fields.filter((f) => f.active && f !== category && f !== contact);
    return {
      value: {
        libro: {
          nombre: quote(space.name),
          titular: quoteOr(space.ownerName),
          moneda: quote(space.currency.code, 10),
          ...(space.isDemo ? { es_de_ejemplo: own('Los datos son inventados, para probar la app.') } : {}),
        },
        hoy: day(desk.today),
        // Antes de ese día no es que no hubiera nada: es que no se anotaba.
        ...(first === null ? {} : { anotado_desde: day(first) }),
        ...(rules.monthStart === 1 ? {} : { su_mes_empieza_el_dia: count(rules.monthStart) }),
        cerrado_hasta: dayOr(closed?.throughDate) ?? own('nada cerrado'),
        ...(asOf === null ? {} : { saldos_al: day(asOf) }),
        cuentas: rows(active.map(accountRow)),
        total: desk.money((now ?? then!).totalMinor),
        ...(now === null ? {} : { disponible_sin_tarjetas_ni_metas: desk.money(now.availableMinor) }),
        ...((now ?? then!).archivedMinor === 0 ? {} : { ademas_en_cuentas_archivadas: desk.money((now ?? then!).archivedMinor) }),
        ...(archived.length === 0 ? {} : { cuentas_archivadas: names(archived.map((a) => phrase`${quote(a.name, SHORT)} (${desk.ref('cuenta', a.id)})`)) }),
        categorias: names(live(category).map((o) => phrase`${quote(o.label, SHORT)} (${desk.ref('categoria', o.id)}, ${wordOf(APPLIES, o.appliesTo)})`)),
        personas: { cuantas: count(live(contact).length), para_verlas: own('consultar_personas') },
        ...(others.length <= 10 ? {} : { cuantos_otros_campos: count(others.length) }),
        ...(others.length === 0 ? {} : {
          otros_campos: others.slice(0, 10).map((f): Out => ({
            campo: quote(f.label, SHORT),
            tipo: wordOf(FIELD_TYPES, f.type),
            ...(f.type === 'list' ? { opciones: joined(live(f).slice(0, 10).map((o) => quote(o.label, SHORT))), cuantas_opciones: count(live(f).length) } : {}),
          })),
        }),
        modulos_encendidos: desk.modules.size === 0 ? own('ninguno') : joined([...desk.modules].map(moduleName)),
      },
      show: active.length === 1 ? [{ kind: 'entity', ref: { type: 'account', id: active[0]!.id as Id } }] : [],
    };
  },
});
