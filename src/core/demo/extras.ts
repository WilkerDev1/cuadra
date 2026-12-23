// Lo que va encima del libro en los datos de ejemplo: facturas, el mes fiscal, arqueos, conciliación a medias,
// apartados, cuentas compartidas, asientos y un mes cerrado. Sale del plan ya hecho y del día ancla, sin azar:
// todo va con fechas relativas, y lo que caería antes del primer día del plan no se pone. Todo es ficticio,
// también los RNC y las cédulas (con su dígito de control bien, para que la app no avise de ellos).
import { addDays, compareIsoDate, monthKey } from '../dates';
import type { IsoDate } from '../types';
import { rd } from './builder';
import {
  lastDayOfMonth,
  monthStarts,
  type DemoContact,
  type DemoFiscal,
  type DemoInvoice,
  type DemoInvoiceLine,
  type DemoPlan,
  type DemoProfileId,
} from './plan';

/** RNC inventado: ocho dígitos y el de control (módulo 11). */
export function fakeRnc(body: string): string {
  const rest = [7, 9, 8, 6, 5, 4, 3, 2].reduce((s, w, i) => s + w * Number(body[i]), 0) % 11;
  return `${body}${rest === 0 ? 2 : rest === 1 ? 1 : 11 - rest}`;
}
/** Cédula inventada: diez dígitos y el de control (Luhn). */
export function fakeCedula(body: string): string {
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    const n = Number(body[i]) * (i % 2 === 0 ? 1 : 2);
    sum += n > 9 ? n - 9 : n;
  }
  return `${body}${(10 - (sum % 10)) % 10}`;
}

type Extras = Partial<Pick<DemoPlan, 'modules' | 'contacts' | 'invoices' | 'fiscal' | 'counts' | 'statements' | 'goals' | 'shares' | 'adjustments' | 'closing'>>;

/** Meses completos antes del mes del ancla: 1 = el pasado. null si el plan no llega tan atrás. */
function monthBefore(p: DemoPlan, n: number): IsoDate | null {
  const months = monthStarts(p.start, p.anchor);
  return months[months.length - 1 - n] ?? null;
}

const line = (description: string, price: number, tax: DemoInvoiceLine['tax'] = 'itbis', more: Partial<DemoInvoiceLine> = {}): DemoInvoiceLine => ({
  description,
  unitPriceMinor: rd(price),
  tax,
  ...more,
});

/**
 * Lo presentado: del mes antepasado, todo; del pasado, solo la nómina y las retenciones (que el libro ya muestra
 * pagadas) si su día ya llegó. Los formatos 606, 607 y 608 y el IT-1 del mes pasado quedan por presentar.
 */
function filings(filed: IsoDate, after: IsoDate, anchor: IsoDate): DemoFiscal['filings'] {
  const file = (period: IsoDate, dueMonth: IsoDate, [obligation, day]: readonly [DemoFiscal['filings'][number]['obligation'], number]) => {
    const filedAt = `${dueMonth.slice(0, 8)}${String(day).padStart(2, '0')}` as IsoDate;
    return { obligation, period: monthKey(period), filedAt, reference: `EJ-${monthKey(period).replace('-', '')}-${obligation.toUpperCase()}` };
  };
  const payments = [['tss', 3], ['ir3', 9], ['infotep', 9], ['ir17', 9]] as const;
  const forms = [['606', 14], ['607', 14], ['608', 14], ['it1', 18]] as const;
  return [...[...payments, ...forms].map((o) => file(filed, after, o)), ...payments.map((o) => file(after, anchor, o))].filter((f) => compareIsoDate(f.filedAt, anchor) <= 0);
}

function despacho(p: DemoPlan): Extras {
  const a = p.anchor;
  const ago = (days: number) => addDays(a, -days);
  const rnc = (field: string, key: string, body: string, creditDays?: number): DemoContact => ({ field, key, taxId: fakeRnc(body), ...(creditDays === undefined ? {} : { creditDays }) });
  const client = (key: string, body: string) => rnc('contacto', key, body, 30);
  const contacts: DemoContact[] = [
    client('costa_azul', '13100101'),
    client('cafe_montana', '13100102'),
    client('ferreteria_central', '13100103'),
    client('clinica_vida', '13100104'),
    client('escuela_arcoiris', '13100105'),
    client('panaderia_trigo', '13100106'),
    client('inmobiliaria_horizonte', '13100107'),
    client('gimnasio_impulso', '13100108'),
    client('tienda_brisa_mar', '13100109'),
    client('cooperativa_valle', '13100110'),
    client('agroindustrias_cibao', '13100111'),
    rnc('contacto', 'imprenta_caribe', '13200201'),
    rnc('contacto', 'sonido_bahia', '13200202'),
    rnc('contacto', 'equipos_camaras', '13200203'),
    { field: 'contacto', key: 'fotografo_libre', taxId: fakeCedula('0310004567') },
    { field: 'contacto', key: 'traductora', taxId: fakeCedula('0010007812') },
    rnc('contacto', 'mensajeria_rapida', '13200204'),
    rnc('contacto', 'arrendador', '13200205'),
    { field: 'contacto', key: 'contador', taxId: fakeCedula('0010009341'), phone: '(809) 555-0147' },
  ];

  const doc = (key: string, days: number, who: string, lines: DemoInvoiceLine[], more: Partial<DemoInvoice> = {}): DemoInvoice => ({
    key,
    kind: 'invoice',
    client: { field: 'contacto', key: who },
    category: 'servicios',
    date: ago(days),
    lines,
    issue: true,
    collections: [],
    ...more,
  });
  const bank = 'banco_operativo';
  const invoices: DemoInvoice[] = [
    // Cobrada entera, con la retención del ITBIS que hizo el cliente.
    doc('hotel', 62, 'costa_azul', [line('Campaña de temporada alta: concepto y piezas', 64_000), line('Sesión de fotos en el hotel', 9_000, 'itbis', { quantityMilli: 2000 })], {
      collections: [{ date: ago(34), account: bank, withhold: ['ret_itbis_30'] }],
    }),
    // La cotización que se volvió factura, cobrada en parte.
    doc('cotizacion_video', 55, 'cooperativa_valle', [line('Video institucional: guion, rodaje y edición', 96_000)], { kind: 'quote' }),
    doc('video', 44, 'cooperativa_valle', [], { fromQuote: 'cotizacion_video', collections: [{ date: ago(16), account: bank, amountMinor: rd(60_000) }] }),
    // Anulada.
    doc('anulada', 47, 'agroindustrias_cibao', [line('Identidad de marca: manual y aplicaciones', 58_000)], { void: { date: ago(45), reason: 'Se facturó con un precio que no era', code: 4 } }),
    // Vencida.
    doc('catalogo', 37, 'tienda_brisa_mar', [line('Catálogo de temporada', 41_100)]),
    // Con descuento, y cobrada.
    doc('descuento', 33, 'clinica_vida', [line('Diseño de folletos para pacientes', 24_000, 'exento', { discountBp: 1000 }), line('Impresión de folletos', 85, 'exento', { quantityMilli: 100_000 })], {
      collections: [{ date: ago(9), account: bank }],
    }),
    // Emitidas y todavía no vencen: una ya con un abono.
    doc('senalizacion', 18, 'clinica_vida', [line('Señalización del edificio', 72_000, 'exento')], { collections: [{ date: ago(6), account: bank, amountMinor: rd(30_000) }] }),
    doc('rotulacion', 9, 'ferreteria_central', [line('Rotulación de los camiones de reparto', 35_600, 'itbis', { quantityMilli: 3000 })]),
    // Una cotización sin contestar y un borrador a medio escribir.
    doc('cotizacion_local', 5, 'inmobiliaria_horizonte', [line('Renovación de la imagen de la oficina de ventas', 47_500)], { kind: 'quote' }),
    doc('borrador', 1, 'cafe_montana', [line('Empaques de la línea nueva de café', 28_500)], { issue: false }),
  ];

  // Lo declarado en Cuadra empieza hace dos meses: aquel ya está presentado; el pasado, por presentar.
  const filed = monthBefore(p, 2);
  const after = monthBefore(p, 1);
  const before = monthBefore(p, 3);
  const issuerRnc = fakeRnc('13055501');
  return {
    modules: { invoices: true, taxes: true, books: true },
    contacts,
    invoices,
    fiscal:
      filed === null || after === null
        ? null
        : {
            legalName: 'Estudio Creativo Brisa, SRL',
            taxId: issuerRnc,
            since: monthKey(filed),
            sequences: [
              { prefix: 'B01', from: 9001, to: 9500, expiresOn: `${Number(a.slice(0, 4)) + 1}-12-31` },
              { prefix: 'B02', from: 1, to: 200, expiresOn: `${Number(a.slice(0, 4)) + 1}-12-31` },
            ],
            issuer: {
              legalName: 'Estudio Creativo Brisa, SRL',
              taxId: issuerRnc,
              address: 'Calle Las Palmeras n.º 14, Santiago de los Caballeros',
              phone: '(809) 555-0132',
              email: 'facturas@estudiobrisa.example',
              footer: 'Gracias por confiar en nosotros. Pagos por transferencia a la cuenta operativa.',
            },
            expenseTypes: { usual: 2, byContact: [{ field: 'contacto', key: 'arrendador', type: 3 }] },
            filings: filings(filed, after, a),
          },
    adjustments: [before, filed].flatMap((m) =>
      m === null ? [] : [{ date: lastDayOfMonth(m), memo: 'Depreciación del mes de los equipos de diseño', debit: 'depreciation', credit: 'accumulated_depreciation', amountMinor: rd(4_650) }],
    ),
    closing: filed === null ? null : { throughDate: lastDayOfMonth(filed), note: 'Declaraciones presentadas y banco conciliado.' },
  };
}

function colmado(p: DemoPlan): Extras {
  const ago = (days: number) => addDays(p.anchor, -days);
  return {
    counts: [
      { account: 'caja', date: ago(23), differenceMinor: -rd(350), note: 'Contado dos veces al cerrar: faltan RD$ 350.' },
      { account: 'caja', date: ago(3), differenceMinor: 0, note: 'Cuadra con el libro.' },
    ],
    statements: [{ account: 'banco', bankOnly: [{ description: 'Cargo por chequera', amountMinor: -rd(450) }] }],
  };
}

function personal(p: DemoPlan): Extras {
  const ago = (days: number) => addDays(p.anchor, -days);
  const monthly = (amount: number, note: string, from: number) => Array.from({ length: from }, (_, i) => ({ amountMinor: rd(amount), date: ago(3 + 30 * (from - 1 - i)), note }));
  return {
    modules: { san: true },
    goals: [
      { account: 'ahorros', name: 'Fondo para emergencias', targetMinor: rd(60_000), moves: monthly(1_500, 'Aporte del mes', 6) },
      { account: 'ahorros', name: 'Fin de semana en la playa', targetMinor: rd(12_000), targetDate: addDays(p.anchor, 75), moves: monthly(1_000, 'Para la playa', 3) },
    ],
    shares: [
      {
        date: ago(20),
        description: 'Villa para el fin de semana',
        amountMinor: rd(14_000),
        mineMinor: rd(3_500),
        category: 'otros_gastos',
        paidBy: 'Freddy',
      },
      {
        date: ago(12),
        description: 'Cena de cumpleaños entre amigos',
        amountMinor: rd(6_400),
        mineMinor: rd(1_600),
        category: 'restaurantes',
        account: 'tarjeta',
        others: [
          { person: 'Yohanna', amountMinor: rd(1_600), paidBack: { date: ago(6), account: 'cuenta' } },
          { person: 'Wilfredo', amountMinor: rd(1_600) },
          { person: 'Rafelina', amountMinor: rd(1_600) },
        ],
      },
    ],
  };
}

function iglesia(p: DemoPlan): Extras {
  const ago = (days: number) => addDays(p.anchor, -days);
  const monthly = (amount: number, note: string, times: number) => Array.from({ length: times }, (_, i) => ({ amountMinor: rd(amount), date: ago(6 + 30 * (times - 1 - i)), note }));
  return {
    goals: [
      { account: 'fondo_construccion', name: 'Techo del templo', targetMinor: rd(420_000), targetDate: addDays(p.anchor, 120), moves: monthly(15_000, 'Apartado de las ofrendas pro-templo', 5) },
      { account: 'banco', name: 'Retiro de Semana Santa', targetMinor: rd(95_000), moves: monthly(8_000, 'Cuota del mes', 3) },
    ],
  };
}

const EXTRAS: Record<DemoProfileId, (p: DemoPlan) => Extras> = { colmado, despacho, personal, iglesia };

export function withExtras(plan: DemoPlan): DemoPlan {
  const e = EXTRAS[plan.profile](plan);
  const inside = (d: IsoDate) => compareIsoDate(d, plan.start) >= 0;
  const invoices = (e.invoices ?? []).filter((i) => inside(i.date));
  const keys = new Set(invoices.map((i) => i.key));
  return {
    ...plan,
    ...e,
    invoices: invoices.filter((i) => i.fromQuote === undefined || keys.has(i.fromQuote)),
    counts: (e.counts ?? []).filter((c) => inside(c.date)),
    goals: (e.goals ?? []).map((g) => ({ ...g, moves: g.moves.filter((m) => inside(m.date)) })),
    shares: (e.shares ?? []).filter((s) => inside(s.date)),
  };
}
