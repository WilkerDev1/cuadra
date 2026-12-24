// Ayudas de PRUEBA: una propuesta de verdad por cada operación de las siete herramientas que no nacieron con la tarjeta, sobre
// los libros de ejemplo. `prepare` deja antes lo que cada una necesita (algo pausado, una meta cerrada, una pregunta).
import type { Id } from '../../core';
import type { Bench, BookName } from './proposals.testkit';

export interface Operation {
  book: BookName;
  tool: 'fijos_y_suscripciones' | 'planificar' | 'organizar_libro' | 'sanes' | 'facturar' | 'contar_caja' | 'responder_al_contador';
  /** `que` de la herramienta, y si hace falta distinguir dos, algo más. */
  name: string;
  /** Lo que se le pide. */
  input: Record<string, unknown> | ((b: Bench, x: Prepared) => Record<string, unknown> | Promise<Record<string, unknown>>);
}

export interface Prepared {
  /** El efectivo que el libro dice que hay en la caja del colmado. */
  boxMinor: number;
}

const amount = (minor: number): string => (minor / 100).toFixed(2);

export async function prepare(b: Bench): Promise<Prepared> {
  const { cuadra } = b;
  const { colmado, personal } = b.ws;
  const account = async (ws: Id, name: string) => (await cuadra.accounts.list(ws, { includeArchived: true })).find((a) => a.name === name)!.id;
  const fields = async (ws: Id) => cuadra.fields.list(ws, { includeInactive: true });
  const option = async (ws: Id, role: 'category' | 'contact', label: string) => (await fields(ws)).find((f) => f.role === role)!.options.find((o) => o.label === label)!.id;
  const fixed = (ws: Id, description: string, accountId: Id, startDate: string, amountMinor: number) =>
    cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId, amountMinor, description, rule: { freq: 'month', startDate } });

  // Fijos: uno en pausa, uno terminado, uno con una fecha saltada y un pago que ya estaba anotado.
  const caja = await account(colmado, 'Caja');
  const banco = await account(colmado, 'Banco');
  const paused = (await fixed(colmado, 'Seguro del local', banco, '2026-07-01', 210_000)).value.id;
  await cuadra.schedules.pause(paused);
  const ended = (await fixed(colmado, 'Vigilancia nocturna', banco, '2026-07-03', 450_000)).value.id;
  await cuadra.schedules.end(ended);
  const skipped = (await fixed(colmado, 'Fumigación del local', caja, '2026-04-10', 180_000)).value.id;
  await cuadra.schedules.skip(skipped, '2026-04-10');
  await cuadra.transactions.create({ accountId: caja, kind: 'expense', amountMinor: 180_000, date: '2026-05-11', description: 'Pago al fumigador', values: {} });

  // Lo planeado. En Ahorros entra algo para que quede qué apartar.
  await cuadra.transactions.create({ accountId: await account(personal, 'Ahorros'), kind: 'income', amountMinor: 2_000_000, date: '2026-06-10', description: 'Bono', values: {} });
  const restaurants = await option(personal, 'category', 'Restaurantes y salidas');
  await cuadra.budgets.setMany(personal, { items: [{ optionId: restaurants, amountMinor: 500_000 }] });
  const savings = await account(personal, 'Ahorros');
  const laptop = (await cuadra.goals.create({ workspaceId: personal, accountId: savings, name: 'Computadora nueva', targetMinor: 4_500_000 })).value.id;
  await cuadra.goals.close(laptop);

  // Cómo está montado el libro.
  await cuadra.fields.deactivateOption(await option(colmado, 'category', 'Publicidad'));
  await cuadra.accounts.create({ workspaceId: colmado, name: 'Caja chica', type: 'cash' });
  await cuadra.fields.create({ workspaceId: colmado, label: 'Turno', type: 'list', options: [{ label: 'Mañana' }, { label: 'Tarde' }] });
  const route = (await cuadra.fields.create({ workspaceId: colmado, label: 'Ruta de entrega', type: 'text' })).value.id;
  await cuadra.fields.deactivate(route);

  // Sanes: uno en el que solo se participa, uno sin nada puesto y uno cerrado.
  const payer = await account(personal, 'Cuenta bancaria');
  const san = (name: string, numbers: number, mine: number[], startDate: string, priorRounds = 0) =>
    cuadra.sans.create({ workspaceId: personal, name, quotaMinor: 200_000, numbers, mine, freq: 'week', every: 1, days: null, startDate, priorRounds, organizer: false, accountId: payer });
  await san('San del barrio', 10, [3], '2026-06-01', 2);
  await san('San de la familia', 8, [5], '2026-07-06');
  const closed = (await san('San del colmado', 6, [2], '2026-07-13')).value.id;
  await cuadra.sans.close(closed);

  // Facturas: un borrador, una cotización emitida y una factura emitida.
  const carmen = await option(colmado, 'contact', 'Doña Carmen');
  const lines = [{ description: 'Canasta navideña', quantityMilli: 3000, unitPriceMinor: 185_000 }, { description: 'Entrega a domicilio', unitPriceMinor: 25_000 }];
  await cuadra.invoices.create({ workspaceId: colmado, kind: 'invoice', contactId: carmen, lines });
  const quote = (await cuadra.invoices.create({ workspaceId: colmado, kind: 'quote', contactId: carmen, lines })).value.id;
  await cuadra.invoices.issue(quote);
  const invoice = (await cuadra.invoices.create({ workspaceId: colmado, kind: 'invoice', contactId: carmen, lines })).value.id;
  await cuadra.invoices.issue(invoice);

  // Preguntas del contador: una abierta, otra para clasificar, una contestada y una cerrada.
  const movement = async (text: string) => (await cuadra.queries.listTransactions(colmado, { filter: { text, status: 'active' }, limit: 1 })).items[0]!.id;
  const ask = async (text: string, about: string) => (await cuadra.questions.ask({ workspaceId: colmado, transactionIds: [await movement(about)], text })).value.id;
  await ask('¿Ese pago al fumigador tiene comprobante?', 'Pago al fumigador');
  await ask('¿En qué categoría va lo del techo?', 'Reparación del techo');
  const answered = await ask('¿Quién recibió la mercancía del sábado?', 'Pago al fumigador');
  await cuadra.questions.answer(answered, { text: 'La recibió la encargada de la tarde' });
  const done = await ask('¿Se pagó en efectivo?', 'Pago al fumigador');
  await cuadra.questions.answer(done, { text: 'Sí, de la caja' });
  await cuadra.questions.close([done]);

  return { boxMinor: (await cuadra.cash.compare(caja, 0)).expectedMinor };
}

export const OPERATIONS: readonly Operation[] = [
  // ── Fijos y suscripciones ──────────────────────────────────────────────
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'crear', input: { que: 'crear', concepto: 'Recolector de cartón', tipo: 'salida', monto: '600.00', cuenta: 'Caja', categoria: 'Otros gastos', cada: 'mes', desde: '2026-07-01' } },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'crear (se anota solo, con fin)', input: { que: 'crear', concepto: 'Cuota de la vitrina nueva', tipo: 'salida', monto: '2500.00', cuenta: 'Banco', cada: 'semana', cada_cuantos: 2, desde: '2026-06-19', veces: 8, se_anota_solo: true, fin_de_semana: 'antes', nota: 'Se paga a la carpintería' } },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'crear (transferencia)', input: { que: 'crear', concepto: 'Depósito de la semana', tipo: 'transferencia', monto: '8000.00', aproximado: true, cuenta: 'Caja', cuenta_destino: 'Banco', cada: 'semana', dias: [5] } },
  { book: 'personal', tool: 'fijos_y_suscripciones', name: 'crear (suscripción con prueba)', input: { que: 'crear', concepto: 'Gimnasio del barrio', suscripcion: true, monto: '1500.00', cuenta: 'Tarjeta de crédito', categoria: 'Suscripciones', cada: 'mes', desde: '2026-06-30', fin_de_prueba: '2026-06-30' } },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'cambiar', input: { que: 'cambiar', fijo: 'Alquiler del local', monto: '38000.00', cada: 'mes', dias: [3] } },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'registrar', input: { que: 'registrar', fijo: 'Factura de electricidad', monto: '10350.00', vence: '2026-07-06' } },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'saltar', input: { que: 'saltar', fijo: 'Fumigación del local', vence: '2026-06-10' } },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'volver_a_pedir', input: { que: 'volver_a_pedir', fijo: 'Fumigación del local' } },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'enlazar', input: async (b) => ({ que: 'enlazar', fijo: 'Fumigación del local', movimiento: await b.movementRef('colmado', 'Pago al fumigador') }) },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'pausar', input: { que: 'pausar', fijo: 'Internet y teléfono del local' } },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'reanudar', input: { que: 'reanudar', fijo: 'Seguro del local' } },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'terminar', input: { que: 'terminar', fijo: 'Recogida de basura del local' } },
  { book: 'colmado', tool: 'fijos_y_suscripciones', name: 'volver_a_poner', input: { que: 'volver_a_poner', fijo: 'Vigilancia nocturna' } },
  { book: 'personal', tool: 'fijos_y_suscripciones', name: 'cancelar_suscripcion', input: { que: 'cancelar_suscripcion', fijo: 'Plataforma de series', fecha: '2026-06-14' } },
  { book: 'personal', tool: 'fijos_y_suscripciones', name: 'marcar_suscripcion', input: { que: 'marcar_suscripcion', fijo: 'Mensualidad del colegio' } },
  { book: 'personal', tool: 'fijos_y_suscripciones', name: 'quitar_marca', input: { que: 'quitar_marca', fijo: 'Plataforma de series' } },
  { book: 'personal', tool: 'fijos_y_suscripciones', name: 'prueba', input: { que: 'prueba', fijo: 'Música sin anuncios', fin_de_prueba: '2026-07-15' } },

  // ── Planificar ─────────────────────────────────────────────────────────
  { book: 'personal', tool: 'planificar', name: 'tope', input: { que: 'tope', categoria: 'Supermercado y colmado', monto: '15000.00' } },
  { book: 'personal', tool: 'planificar', name: 'tope (solo un mes)', input: { que: 'tope', categoria: 'Restaurantes y salidas', monto: '7500.00', mes: '2026-07', solo_ese_mes: true } },
  { book: 'personal', tool: 'planificar', name: 'quitar_tope', input: { que: 'quitar_tope', categoria: 'Restaurantes y salidas' } },
  { book: 'personal', tool: 'planificar', name: 'crear_meta', input: { que: 'crear_meta', nombre: 'Bicicleta nueva', cuenta: 'Ahorros', objetivo: '18000.00', para: '2026-12-15', monto: '2000.00' } },
  { book: 'personal', tool: 'planificar', name: 'cambiar_meta', input: { que: 'cambiar_meta', meta: 'Fondo para emergencias', objetivo: '80000.00', para: '2027-03-31' } },
  { book: 'personal', tool: 'planificar', name: 'apartar', input: { que: 'apartar', meta: 'Fondo para emergencias', monto: '2500.00', nota: 'Del sueldo' } },
  { book: 'personal', tool: 'planificar', name: 'sacar', input: { que: 'sacar', meta: 'Fin de semana en la playa', monto: '800.00' } },
  { book: 'personal', tool: 'planificar', name: 'cerrar_meta', input: { que: 'cerrar_meta', meta: 'Fin de semana en la playa' } },
  { book: 'personal', tool: 'planificar', name: 'reabrir_meta', input: { que: 'reabrir_meta', meta: 'Computadora nueva' } },
  { book: 'colmado', tool: 'planificar', name: 'corte_tarjeta', input: { que: 'corte_tarjeta', cuenta: 'Tarjeta de crédito', dia_corte: 25, dia_limite: 15 } },
  { book: 'personal', tool: 'planificar', name: 'quitar_corte', input: { que: 'quitar_corte', cuenta: 'Tarjeta de crédito' } },

  // ── Organizar el libro ────────────────────────────────────────────────
  { book: 'colmado', tool: 'organizar_libro', name: 'crear_cuenta', input: { que: 'crear_cuenta', nombre: 'Cuenta de nómina', tipo_cuenta: 'banco', saldo: '12500.00' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'crear_cuenta (tarjeta)', input: { que: 'crear_cuenta', nombre: 'Tarjeta del proveedor', tipo_cuenta: 'tarjeta', saldo: '3200.00', fecha: '2026-06-01' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'cambiar_cuenta', input: { que: 'cambiar_cuenta', cuenta: 'Caja', nombre: 'Caja del mostrador' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'saldo_inicial', input: { que: 'saldo_inicial', cuenta: 'Caja chica', saldo: '1500.00', fecha: '2026-06-01' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'saldo_inicial (cambiar)', input: { que: 'saldo_inicial', cuenta: 'Caja', saldo: '9000.00' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'recuperar_cuenta', input: { que: 'recuperar_cuenta', cuenta: 'Cuenta de ahorro anterior' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'crear_opcion', input: { que: 'crear_opcion', nombre: 'Decoración', lado: 'gasto' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'cambiar_opcion', input: { que: 'cambiar_opcion', opcion: 'Transporte y combustible', nombre: 'Combustible' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'desactivar_opcion', input: { que: 'desactivar_opcion', opcion: 'Comisiones bancarias' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'reactivar_opcion', input: { que: 'reactivar_opcion', opcion: 'Publicidad' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'crear_campo', input: { que: 'crear_campo', nombre: 'Repartidor', tipo_campo: 'lista', opciones: ['Norte', 'Sur'], lado: 'gasto', en_lista: true } },
  { book: 'colmado', tool: 'organizar_libro', name: 'cambiar_campo', input: { que: 'cambiar_campo', campo: 'Turno', nombre: 'Tanda', en_lista: true } },
  { book: 'colmado', tool: 'organizar_libro', name: 'desactivar_campo', input: { que: 'desactivar_campo', campo: 'Turno' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'reactivar_campo', input: { que: 'reactivar_campo', campo: 'Ruta de entrega' } },
  { book: 'colmado', tool: 'organizar_libro', name: 'guardar_vista', input: { que: 'guardar_vista', nombre: 'Luz y agua del mes', periodo: 'este_mes', categorias: ['Electricidad', 'Agua'], fijada: true } },
  { book: 'colmado', tool: 'organizar_libro', name: 'cambiar_vista', input: { que: 'cambiar_vista', vista: 'Gastos de este mes', nombre: 'Lo gastado este mes', fijada: true } },
  { book: 'colmado', tool: 'organizar_libro', name: 'quitar_vista', input: { que: 'quitar_vista', vista: 'Banco sin conciliar' } },

  // ── Sanes ──────────────────────────────────────────────────────────────
  { book: 'personal', tool: 'sanes', name: 'crear', input: { que: 'crear', nombre: 'San de los primos', cuota: '1500.00', numeros: 10, mis_numeros: [4], cada: 'semana', desde: '2026-06-22', cuenta: 'Cuenta bancaria' } },
  { book: 'personal', tool: 'sanes', name: 'crear (que organizo)', input: { que: 'crear', nombre: 'San del trabajo', cuota: '1000.00', numeros: 4, organizo: true, mis_numeros: [1, 3], cada: 'mes', dias: [15, 30], desde: '2026-06-30', cuenta: 'Cuenta bancaria', participantes: [{ numero: 2, nombre: 'Wilfredo' }, { numero: 4, nombre: 'Yohanna' }] } },
  { book: 'personal', tool: 'sanes', name: 'cambiar', input: { que: 'cambiar', san: 'San del barrio', nombre: 'San de la calle Duarte', quien_lleva: 'Freddy' } },
  { book: 'personal', tool: 'sanes', name: 'participantes', input: { que: 'participantes', san: 'San de la oficina', participantes: [{ numero: 7, nombre: 'Rafelina' }, { numero: 2, nombre: 'Junior' }] } },
  { book: 'personal', tool: 'sanes', name: 'marcar_pago', input: { que: 'marcar_pago', san: 'San de la oficina', ronda: 5, numero: 2 } },
  { book: 'personal', tool: 'sanes', name: 'poner', input: { que: 'poner', san: 'San del barrio' } },
  { book: 'personal', tool: 'sanes', name: 'cobrar', input: { que: 'cobrar', san: 'San del barrio' } },
  { book: 'personal', tool: 'sanes', name: 'cerrar', input: { que: 'cerrar', san: 'San de la familia' } },
  { book: 'personal', tool: 'sanes', name: 'cerrar (dando por perdido)', input: { que: 'cerrar', san: 'San del barrio', dar_por_perdido: true } },
  { book: 'personal', tool: 'sanes', name: 'reabrir', input: { que: 'reabrir', san: 'San del colmado' } },

  // ── Facturar ──────────────────────────────────────────────────────────
  { book: 'colmado', tool: 'facturar', name: 'crear', input: { que: 'crear', cliente: 'Don Rafelito', lineas: [{ descripcion: 'Caja de refrescos', cantidad: '4', precio: '720.00' }, { descripcion: 'Bolsa de hielo', cantidad: '10', precio: '60.00' }], vence: '2026-06-30', nota: 'Entregar el viernes' } },
  { book: 'colmado', tool: 'facturar', name: 'crear (cotización sin cliente)', input: { que: 'crear', tipo: 'cotizacion', lineas: [{ descripcion: 'Picadera para 30 personas', precio: '6500.00' }] } },
  { book: 'colmado', tool: 'facturar', name: 'cambiar', input: { que: 'cambiar', factura: 'Doña Carmen', lineas: [{ descripcion: 'Canasta navideña', cantidad: '5', precio: '1850.00' }] } },
  { book: 'colmado', tool: 'facturar', name: 'desde_cotizacion', input: { que: 'desde_cotizacion', factura: 'Doña Carmen' } },
  { book: 'colmado', tool: 'facturar', name: 'duplicar', input: async (b) => ({ que: 'duplicar', factura: await b.invoiceRef('colmado', 'Doña Carmen', 'factura 1') }) },
  { book: 'colmado', tool: 'facturar', name: 'nota_de_credito', input: { que: 'nota_de_credito', factura: 'Doña Carmen' } },

  // ── Contar la caja ────────────────────────────────────────────────────
  { book: 'colmado', tool: 'contar_caja', name: 'cuadra', input: (_b, x) => ({ cuenta: 'Caja', contado: amount(x.boxMinor) }) },
  { book: 'colmado', tool: 'contar_caja', name: 'dejar', input: (_b, x) => ({ cuenta: 'Caja', contado: amount(x.boxMinor - 45_000), si_no_cuadra: 'dejar', nota: 'Falta el menudo' }) },
  { book: 'colmado', tool: 'contar_caja', name: 'ajustar', input: (_b, x) => ({ cuenta: 'Caja', contado: amount(x.boxMinor - 45_000), si_no_cuadra: 'ajustar', categoria: 'Otros gastos' }) },
  { book: 'colmado', tool: 'contar_caja', name: 'venta', input: (_b, x) => ({ cuenta: 'Caja', contado: amount(x.boxMinor + 350_000), si_no_cuadra: 'venta', otras_ventas: { cuenta: 'Banco', monto: '1200.00' } }) },

  // ── Responder al contador ────────────────────────────────────────────
  { book: 'colmado', tool: 'responder_al_contador', name: 'preguntar', input: async (b) => ({ que: 'preguntar', movimientos: [await b.movementRef('colmado', 'Pago al fumigador')], texto: '¿Este pago fue por el servicio del mes pasado o por adelantado? Si fue adelantado, dime a qué fecha cubre.' }) },
  { book: 'colmado', tool: 'responder_al_contador', name: 'contestar', input: { que: 'contestar', pregunta: '¿Ese pago al fumigador tiene comprobante?', texto: 'Sí, el comprobante llegó el lunes y está en la gaveta de la caja.' } },
  { book: 'colmado', tool: 'responder_al_contador', name: 'contestar (y clasificar)', input: { que: 'contestar', pregunta: '¿En qué categoría va lo del techo?', texto: 'Es mantenimiento del local.', categoria: 'Otros gastos' } },
  { book: 'colmado', tool: 'responder_al_contador', name: 'cerrar', input: { que: 'cerrar', pregunta: '¿Quién recibió la mercancía del sábado?' } },
  { book: 'colmado', tool: 'responder_al_contador', name: 'reabrir', input: { que: 'reabrir', pregunta: '¿Se pagó en efectivo?' } },
];
