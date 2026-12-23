// «Por venir» en los datos de ejemplo: los fijos y las deudas de cada perfil. Sale del plan ya hecho y del día
// ancla, sin azar y sin movimientos nuevos: los totales del libro no cambian. Personas y comercios ficticios.
//
// Los fijos empiezan DESPUÉS del ancla, porque lo anterior ya está anotado. La excepción es uno por perfil,
// estimado y con dos días de atraso, que enseña cómo se confirma. A propósito queda algún gasto repetido sin
// su fijo, para que haya algo que sugerir.
import { addDays } from '../dates';
import { nextOccurrence } from '../schedule-rule';
import type { IsoDate, Minor } from '../types';
import { rd } from './builder';
import type { DemoDebt, DemoPlan, DemoProfileId, DemoSchedule, DemoValues } from './plan';

type Upcoming = Pick<DemoPlan, 'debts' | 'schedules'> & Partial<Pick<DemoPlan, 'sans' | 'cards'>>;
type Rule = DemoSchedule['rule'];

/** Últimos pagos que se enlazan a un préstamo: los de antes ya venían restados del saldo. */
const LINKED_PAYMENTS = 6;

/** Cada mes esos días, desde la primera fecha después del ancla. */
function monthly(anchor: IsoDate, days: number[], weekend: Rule['weekend'] = 'keep'): Rule {
  const from = addDays(anchor, 1);
  const first = nextOccurrence({ freq: 'month', every: 1, days, weekend: 'keep', startDate: from, endDate: null, maxTimes: null }, from);
  return { freq: 'month', days, weekend, startDate: first?.dueDate ?? from };
}

/** El que quedó sin confirmar: tocaba hace dos días. */
const late = (anchor: IsoDate): Rule => ({ freq: 'month', startDate: addDays(anchor, -2) });

/** Un préstamo que se viene pagando: `leftMinor` es lo que falta hoy. */
function loan(p: DemoPlan, d: { key: string; name: string; notes: string; payment: string; category: string; principalMinor: Minor; leftMinor: Minor }): DemoDebt {
  const touched = new Set(p.steps.flatMap((s) => (s.t === 'void' || s.t === 'edit' ? [s.ref] : [])));
  const paid = p.items
    .flatMap((it) => (it.t === 'tx' && it.ref !== undefined && it.description === d.payment && !touched.has(it.ref) ? [{ ref: it.ref, date: it.date }] : []))
    .slice(-LINKED_PAYMENTS);
  return {
    key: d.key,
    side: 'owe',
    name: d.name,
    notes: d.notes,
    charges: [{ amountMinor: d.leftMinor + d.principalMinor * paid.length, date: paid[0]?.date ?? p.start, note: 'Saldo que quedaba', category: d.category }],
    payments: paid.map(({ ref }) => ({ ref, principalMinor: d.principalMinor })),
  };
}

const fijo = (kind: DemoSchedule['kind'], account: string, amountMinor: Minor, description: string, rule: Rule, values: DemoValues, more: Partial<DemoSchedule> = {}): DemoSchedule => ({
  kind,
  account,
  amountMinor,
  description,
  rule,
  values,
  mode: more.estimate === true ? 'confirm' : 'auto',
  ...more,
});

const UPCOMING: Record<DemoProfileId, (p: DemoPlan) => Upcoming> = {
  colmado: (p) => {
    const a = p.anchor;
    const banco = { metodo_pago: 'transferencia' };
    return {
      debts: [
        loan(p, { key: 'nevera', name: 'Cooperativa del barrio (nevera industrial)', notes: 'Cuota de RD$ 45,000: parte es capital y parte es interés.', payment: 'Cuota del préstamo de la nevera industrial', category: 'equipos', principalMinor: rd(36_500), leftMinor: rd(292_000) }),
        { key: 'distribuidora', side: 'owe', name: 'Distribuidora Sol Naciente', person: 'Distribuidora Sol Naciente', notes: 'Mercancía a crédito.', dueDate: addDays(a, 9), charges: [{ amountMinor: rd(38_500), date: addDays(a, -6), note: 'Compra a crédito', category: 'mercancia' }], payments: [] },
        {
          key: 'fiado_carmen',
          side: 'owed',
          name: 'Doña Carmen (fiado)',
          person: 'Doña Carmen',
          notes: 'Paga cuando cobra la pensión.',
          dueDate: addDays(a, 6),
          charges: [
            { amountMinor: rd(1_250), date: addDays(a, -19), note: 'Arroz, aceite y leche', category: 'ventas' },
            { amountMinor: rd(680), date: addDays(a, -11), note: 'Pan y huevos', category: 'ventas' },
            { amountMinor: rd(940), date: addDays(a, -4), note: 'Compra de la semana', category: 'ventas' },
          ],
          payments: [],
        },
        { key: 'fiado_taller', side: 'owed', name: 'Julio, el del taller (fiado)', person: 'Julio, el del taller', dueDate: addDays(a, -3), charges: [{ amountMinor: rd(3_400), date: addDays(a, -26), note: 'Refrescos y almuerzos del mes', category: 'ventas' }], payments: [] },
        {
          key: 'fiado_yuleisy',
          side: 'owed',
          name: 'Yuleisy, la del salón (fiado)',
          person: 'Yuleisy, la del salón',
          notes: 'Abona los sábados.',
          dueDate: addDays(a, 10),
          charges: [
            { amountMinor: rd(1_820), date: addDays(a, -16), note: 'Refrescos y picadera para el salón', category: 'ventas' },
            { amountMinor: rd(760), date: addDays(a, -5), note: 'Café, azúcar y vasos', category: 'ventas' },
          ],
          payments: [{ account: 'caja', amountMinor: rd(1_000), date: addDays(a, -1), values: { categoria: 'cobros_credito', metodo_pago: 'efectivo' } }],
        },
        {
          key: 'fiado_rafelito',
          side: 'owed',
          name: 'Don Rafelito (fiado)',
          person: 'Don Rafelito',
          dueDate: addDays(a, 2),
          charges: [{ amountMinor: rd(2_150), date: addDays(a, -12), note: 'Compra del mes', category: 'ventas' }],
          payments: [{ account: 'caja', amountMinor: rd(650), date: addDays(a, -2), values: { categoria: 'cobros_credito', metodo_pago: 'efectivo' } }],
        },
      ],
      schedules: [
        fijo('expense', 'banco', rd(35_000), 'Alquiler del local', monthly(a, [1]), { ...banco, categoria: 'alquiler', contacto: 'inmobiliaria' }),
        fijo('expense', 'banco', rd(9_800), 'Factura de electricidad', monthly(a, [6]), { ...banco, categoria: 'electricidad' }, { estimate: true }),
        fijo('expense', 'tarjeta', rd(2_300), 'Internet y teléfono del local', monthly(a, [12]), { categoria: 'internet', metodo_pago: 'tarjeta_credito' }),
        fijo('expense', 'banco', rd(24_500), 'Nómina de la quincena (los tres empleados)', monthly(a, [15, 30], 'before'), { ...banco, categoria: 'nomina' }, { mode: 'confirm' }),
        fijo('expense', 'banco', rd(45_000), 'Cuota del préstamo de la nevera industrial', monthly(a, [15]), { ...banco, categoria: 'pago_prestamo' }, { debt: 'nevera' }),
        fijo('expense', 'caja', rd(850), 'Recogida de basura del local', late(a), { categoria: 'otros_gastos', metodo_pago: 'efectivo' }, { estimate: true }),
      ],
    };
  },

  despacho: (p) => {
    const a = p.anchor;
    const admin = { centro_costo: 'administracion', metodo_pago: 'transferencia' };
    return {
      debts: [
        { key: 'camara', side: 'owe', name: 'Cámara de video a plazos', notes: 'Ocho cuotas sin intereses.', charges: [{ amountMinor: rd(96_000), date: addDays(a, -12), note: 'Cámara, lentes y trípode', category: 'equipos' }], payments: [] },
      ],
      schedules: [
        fijo('expense', 'banco_operativo', rd(45_000), 'Alquiler de la oficina', monthly(a, [1]), { ...admin, categoria: 'alquiler', contacto: 'arrendador', itbis: 'gravado_18' }),
        fijo('expense', 'banco_operativo', rd(5_500), 'Electricidad, agua e internet', monthly(a, [12]), { ...admin, categoria: 'servicios_basicos', metodo_pago: 'debito_automatico', itbis: 'gravado_18' }, { estimate: true }),
        fijo('expense', 'banco_operativo', rd(127_500), 'Nómina de la quincena (equipo completo)', monthly(a, [15, 30], 'before'), { ...admin, categoria: 'nomina', itbis: 'exento' }, { mode: 'confirm' }),
        fijo('expense', 'banco_operativo', rd(12_000), 'Honorarios del contador', monthly(a, [25]), { ...admin, categoria: 'honorarios', contacto: 'contador', itbis: 'gravado_18' }),
        fijo('expense', 'banco_operativo', rd(12_000), 'Cuota de la cámara de video', { ...monthly(a, [10]), maxTimes: 8 }, { ...admin, categoria: 'equipos', itbis: 'gravado_18' }, { debt: 'camara' }),
        fijo('expense', 'banco_operativo', rd(4_200), 'Limpieza de la oficina (según las horas)', late(a), { ...admin, categoria: 'otros_gastos', itbis: 'exento' }, { estimate: true }),
      ],
    };
  },

  personal: (p) => {
    const a = p.anchor;
    const banco = { metodo_pago: 'transferencia' };
    return {
      debts: [
        loan(p, { key: 'carro', name: 'Préstamo del carro (cooperativa)', notes: 'De cada cuota de RD$ 9,200, unos RD$ 7,000 bajan la deuda.', payment: 'Cuota del préstamo del carro', category: 'compra_vehiculo', principalMinor: rd(7_000), leftMinor: rd(154_000) }),
        { key: 'primo', side: 'owed', name: 'Mi primo Luis', person: 'Mi primo Luis', notes: 'Quedó en devolverlo cuando cobre.', dueDate: addDays(a, 12), charges: [{ amountMinor: rd(8_000), date: addDays(a, -48), note: 'Para la goma del motor', account: 'ahorros' }], payments: [] },
        { key: 'dentista', side: 'owe', name: 'Dentista', person: 'Dentista', dueDate: addDays(a, 24), charges: [{ amountMinor: rd(6_500), date: addDays(a, -10), note: 'Mitad del tratamiento', category: 'salud' }], payments: [] },
      ],
      schedules: [
        fijo('income', 'cuenta', rd(47_500), 'Salario quincenal', monthly(a, [15, 30]), { ...banco, categoria: 'salario' }),
        fijo('expense', 'cuenta', rd(18_000), 'Alquiler del apartamento', monthly(a, [1]), { ...banco, categoria: 'vivienda' }),
        fijo('expense', 'cuenta', rd(3_200), 'Luz, agua e internet', monthly(a, [8]), { ...banco, categoria: 'servicios' }, { estimate: true }),
        fijo('expense', 'cuenta', rd(6_500), 'Mensualidad del colegio', monthly(a, [3]), { ...banco, categoria: 'educacion', comercio: 'colegio' }, { mode: 'confirm' }),
        fijo('expense', 'cuenta', rd(9_200), 'Cuota del préstamo del carro', monthly(a, [5]), { ...banco, categoria: 'deudas' }, { debt: 'carro' }),
        fijo('transfer', 'cuenta', rd(3_000), 'Ahorro de la quincena', monthly(a, [16, 30]), {}, { toAccount: 'ahorros' }),
        fijo('expense', 'cuenta', rd(1_800), 'Mantenimiento del edificio', late(a), { ...banco, categoria: 'vivienda' }, { estimate: true }),
        fijo('expense', 'tarjeta', rd(650), 'Plataforma de series', monthly(a, [11]), { categoria: 'suscripciones', metodo_pago: 'tarjeta_credito' }, { subscription: {} }),
        fijo('expense', 'tarjeta', rd(285), 'Música sin anuncios', { freq: 'month', startDate: addDays(a, 9) }, { categoria: 'suscripciones', metodo_pago: 'tarjeta_credito' }, { subscription: { trialEndsOn: addDays(a, 9) } }),
      ],
      sans: [
        {
          account: 'cuenta',
          name: 'San de la oficina',
          organizer: true,
          quotaMinor: rd(1_000),
          numbers: 10,
          mine: [7],
          freq: 'week',
          startDate: addDays(a, -25),
          priorRounds: 4,
          members: ['Yohanna', 'Wilfredo', 'Doña Mercedes', 'Rafelina', 'Junior', 'Carolina', '', 'Freddy', 'Altagracia', 'El de contabilidad'],
        },
      ],
      cards: [{ account: 'tarjeta', closingDay: 31, dueDay: 20 }],
    };
  },

  iglesia: (p) => {
    const a = p.anchor;
    const general = { fondo: 'general', ministerio: 'general' };
    return {
      debts: [
        { key: 'materiales', side: 'owe', name: 'Ferretería y Materiales El Progreso', person: 'Ferretería y Materiales El Progreso', notes: 'Materiales de la obra a crédito.', dueDate: addDays(a, 18), charges: [{ amountMinor: rd(46_000), date: addDays(a, -21), note: 'Cemento y varillas', category: 'construccion' }, { amountMinor: rd(18_500), date: addDays(a, -8), note: 'Bloques y arena', category: 'construccion' }], payments: [] },
        { key: 'jovenes', side: 'owed', name: 'Comité de jóvenes', person: 'Comité de jóvenes', notes: 'Adelanto para las camisetas. Lo devuelven con la venta.', dueDate: addDays(a, 15), charges: [{ amountMinor: rd(12_000), date: addDays(a, -14), note: 'Adelanto', account: 'banco' }], payments: [] },
      ],
      schedules: [
        fijo('expense', 'banco', rd(60_000), 'Alquiler del local', monthly(a, [1]), { ...general, categoria: 'alquiler', contacto: 'arrendador' }),
        fijo('expense', 'banco', rd(16_000), 'Factura de electricidad', monthly(a, [7]), { ...general, categoria: 'servicios_basicos' }, { estimate: true }),
        fijo('expense', 'banco', rd(3_200), 'Internet del templo (transmisión de los cultos)', monthly(a, [11]), { ...general, categoria: 'servicios_basicos' }),
        fijo('expense', 'banco', rd(42_500), 'Sustento pastoral de la quincena', monthly(a, [15, 30]), { ...general, categoria: 'salarios' }, { mode: 'confirm' }),
        fijo('expense', 'banco', rd(30_000), 'Envío mensual a la obra misionera del Suroeste', monthly(a, [5]), { fondo: 'misiones', ministerio: 'misiones', categoria: 'misiones', contacto: 'obra_misionera' }, { estimate: true }),
        fijo('expense', 'banco', rd(3_500), 'Mantenimiento del aire acondicionado', late(a), { ...general, categoria: 'mantenimiento' }, { estimate: true }),
      ],
    };
  },
};

export const withUpcoming = (plan: DemoPlan): DemoPlan => ({ ...plan, ...UPCOMING[plan.profile](plan) });
