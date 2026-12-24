// Las 40 preguntas del plan (ASISTENTE.md 9.2): lo que alguien pregunta, la llamada que lo contesta y la respuesta exacta en
// los libros de ejemplo con el reloj en el 15 de junio de 2026. Aquí se comprueba que la herramienta contesta bien; la
// parte 6 usa las mismas para ver si un modelo elige la herramienta, así que este archivo no sabe nada de Vitest.
import type { DemoProfileId } from '../services/demo';
import type { ReadTool } from './coverage';

export const QUESTIONS_TODAY = '2026-06-15';

export interface Question {
  id: string;
  libro: DemoProfileId;
  pregunta: string;
  herramienta: ReadTool;
  entrada: Readonly<Record<string, unknown>>;
  /** Ruta dentro de la respuesta (`valueAt`) y lo que tiene que haber. */
  respuesta: Readonly<Record<string, string | number | boolean>>;
}

/** `grupos.filas[nombre=Café].total`: el valor de esa ruta, sin las marcas ⟦ ⟧. */
export function valueAt(reply: unknown, path: string): unknown {
  const plain = (v: unknown): unknown => (typeof v === 'string' ? v.replace(/[⟦⟧]/gu, '') : v);
  let at: unknown = reply;
  for (const [, key, index, field, wanted] of path.matchAll(/([^.[\]]+)|\[(\d+)\]|\[([^=\]]+)=([^\]]+)\]/gu)) {
    if (typeof at !== 'object' || at === null) return undefined;
    if (key !== undefined) at = (at as Record<string, unknown>)[key];
    else if (index !== undefined) at = (at as unknown[])[Number(index)];
    else at = (at as Record<string, unknown>[]).find((row) => plain(row[field!]) === wanted);
  }
  return plain(at);
}

export const QUESTIONS: readonly Question[] = [
  // ── Un colmado ──
  { id: 'me-debe-carmen', libro: 'colmado', pregunta: '¿Cuánto me debe Doña Carmen?', herramienta: 'consultar_personas', entrada: { persona: 'doña carmen' }, respuesta: { le_debe_a_la_persona: '2870.00 DOP', vence: '2026-06-21' } },
  { id: 'me-deben-total', libro: 'colmado', pregunta: '¿Cuánto me deben en total?', herramienta: 'consultar_personas', entrada: {}, respuesta: { 'en_todo_el_libro.me_deben': '9350.00 DOP' } },
  { id: 'atrasados-colmado', libro: 'colmado', pregunta: '¿Quién ya debía haberme pagado?', herramienta: 'consultar_personas', entrada: { tema: 'atrasos', lado: 'me_deben' }, respuesta: { de_1_a_30_dias: '3400.00 DOP', 'por_persona.filas[0].nombre': 'Julio, el del taller (fiado)', 'por_persona.filas[0].vence_desde': '2026-06-12' } },
  { id: 'en-caja', libro: 'colmado', pregunta: '¿Cuánto dinero hay en la caja?', herramienta: 'contexto_del_libro', entrada: {}, respuesta: { 'cuentas.filas[nombre=Caja].saldo': '27875.00 DOP' } },
  { id: 'banco-en-mayo', libro: 'colmado', pregunta: '¿Cuánto había en el banco al terminar mayo?', herramienta: 'contexto_del_libro', entrada: { fecha: '2026-05-31' }, respuesta: { 'cuentas.filas[nombre=Banco].saldo': '280995.00 DOP' } },
  { id: 'ventas-ayer', libro: 'colmado', pregunta: '¿Cuánto vendí ayer?', herramienta: 'resumir_dinero', entrada: { periodo: 'ayer', categorias: ['Ventas'] }, respuesta: { entro: '14605.00 DOP' } },
  { id: 'en-que-se-fue', libro: 'colmado', pregunta: '¿En qué se me fue el dinero en mayo?', herramienta: 'resumir_dinero', entrada: { periodo: 'mes_pasado', tipos: ['salida'], agrupar_por: 'categoria' }, respuesta: { salio: '1024645.00 DOP', 'reparto.filas[0].nombre': 'Compra de mercancía', 'reparto.filas[0].salio': '609935.00 DOP', 'reparto.filas[1].nombre': 'Retiro del dueño' } },
  { id: 'mayo-contra-abril', libro: 'colmado', pregunta: '¿Vendí más en mayo que en abril?', herramienta: 'resumir_dinero', entrada: { periodo: 'mes_pasado', categorias: ['Ventas'], comparar: true }, respuesta: { entro: '870245.00 DOP', 'periodo_anterior.entro': '813480.00 DOP' } },
  { id: 'pagado-a-suplidor', libro: 'colmado', pregunta: '¿Cuánto le he pagado este año a Bebidas del Valle?', herramienta: 'resumir_dinero', entrada: { periodo: 'este_año', personas: ['Bebidas del Valle'] }, respuesta: { salio: '437150.00 DOP', movimientos: 12 } },
  { id: 'gasto-mas-grande', libro: 'colmado', pregunta: '¿Cuál fue el gasto más grande de este mes?', herramienta: 'buscar_movimientos', entrada: { periodo: 'este_mes', tipos: ['salida'], orden: 'monto_mayor', limite: 1 }, respuesta: { 'movimientos.filas[0].monto': '72750.00 DOP', 'movimientos.filas[0].persona': 'Limpieza Brillante', 'movimientos.total': 46 } },
  { id: 'ultima-luz', libro: 'colmado', pregunta: '¿Cuándo pagué la luz por última vez y cuánto fue?', herramienta: 'buscar_movimientos', entrada: { categorias: ['electricidad'], limite: 1 }, respuesta: { 'movimientos.filas[0].fecha': '2026-06-06', 'movimientos.filas[0].monto': '12000.00 DOP' } },
  { id: 'esta-semana', libro: 'colmado', pregunta: '¿Qué me toca pagar o cobrar esta semana?', herramienta: 'mirar_adelante', entrada: { tema: 'proximos', dias: 7 }, respuesta: { entrara: '7770.00 DOP', saldra: '850.00 DOP', 'lista.total': 4 } },
  { id: 'que-cambio-ayer', libro: 'colmado', pregunta: '¿Qué cambió ayer en el libro?', herramienta: 'ver_historial', entrada: { periodo: 'ayer' }, respuesta: { 'cambios.total': 3, 'cambios.filas[0].que': 'Se guardó un lote de 8 movimientos' } },
  { id: 'pendiente', libro: 'colmado', pregunta: '¿Qué tengo pendiente ahora mismo?', herramienta: 'ver_pendientes', entrada: {}, respuesta: { por_atender_ahora: 2, 'pendientes.filas[0].nombre': 'Julio, el del taller (fiado)', 'pendientes.filas[1].nombre': 'Recogida de basura del local' } },

  // ── Un despacho ──
  { id: 'itbis-de-mayo', libro: 'despacho', pregunta: '¿Cuánto ITBIS me toca pagar de mayo?', herramienta: 'consultar_impuestos', entrada: { mes: '2026-05' }, respuesta: { 'itbis.a_pagar': '136182.21 DOP', 'itbis.de_donde_sale.cobrado_en_ventas': '161355.97 DOP', 'itbis.de_donde_sale.menos_adelantado_en_compras': '25375.76 DOP' } },
  { id: 'proxima-declaracion', libro: 'despacho', pregunta: '¿Qué es lo próximo que tengo que declarar?', herramienta: 'consultar_impuestos', entrada: {}, respuesta: { 'lo_proximo_que_vence.que': '606 (compras)', 'lo_proximo_que_vence.vence': '2026-06-15' } },
  { id: 'comprobantes-malos', libro: 'despacho', pregunta: '¿Qué comprobantes de mayo tengo que arreglar?', herramienta: 'consultar_impuestos', entrada: { tema: 'por_arreglar', mes: '2026-05' }, respuesta: { 'por_arreglar.total': 2, 'por_arreglar.filas[0].que_pasa': 'falta el comprobante', 'por_arreglar.filas[0].monto': '3540.00 DOP' } },
  { id: 'quien-no-ha-pagado', libro: 'despacho', pregunta: '¿Quién no me ha pagado?', herramienta: 'consultar_personas', entrada: { tema: 'atrasos', lado: 'me_deben' }, respuesta: { total: '269802.00 DOP', de_1_a_30_dias: '101778.00 DOP', 'por_persona.filas[0].nombre': 'Cooperativa del Valle', 'por_persona.filas[0].total': '53280.00 DOP' } },
  { id: 'me-debe-ferreteria', libro: 'despacho', pregunta: '¿Cuánto me debe la Ferretería La Central?', herramienta: 'consultar_personas', entrada: { persona: 'ferreteria la central' }, respuesta: { le_debe_a_la_persona: '126024.00 DOP', vence: '2026-07-06' } },
  { id: 'cuanto-gane', libro: 'despacho', pregunta: '¿Cuánto gané este año?', herramienta: 'consultar_contabilidad', entrada: { tema: 'resultado' }, respuesta: { ganancia_o_perdida: '1332205.11 DOP', 'ingresos.total': '4568644.08 DOP', 'gastos.total': '3613133.89 DOP' } },
  { id: 'cuanto-tiene', libro: 'despacho', pregunta: '¿Cuánto tiene y cuánto debe el negocio?', herramienta: 'consultar_contabilidad', entrada: { tema: 'balance' }, respuesta: { 'lo_que_tiene.total': '1965925.31 DOP', 'lo_que_debe.total': '254455.20 DOP', 'patrimonio.total': '1711470.11 DOP', cuadra: true } },
  { id: 'libros-listos', libro: 'despacho', pregunta: '¿Los libros están listos para el contador?', herramienta: 'consultar_contabilidad', entrada: { tema: 'revision' }, respuesta: { listos: true, 'por_mirar.total': 1 } },
  { id: 'alcanza-el-dinero', libro: 'despacho', pregunta: '¿Me alcanza el dinero de aquí a un mes?', herramienta: 'mirar_adelante', entrada: { tema: 'saldo_previsto', dias: 30 }, respuesta: { alcanza: true, saldo_al_final: '1244609.00 DOP', 'dia_mas_bajo.fecha': '2026-07-15' } },
  { id: 'pagos-fijos', libro: 'despacho', pregunta: '¿Cuánto se me va al mes en pagos fijos?', herramienta: 'mirar_adelante', entrada: { tema: 'fijos' }, respuesta: { 'al_mes.sale': '333700.00 DOP', 'fijos.total': 6 } },
  { id: 'cerrado-hasta', libro: 'despacho', pregunta: '¿Hasta qué día está cerrado el libro?', herramienta: 'contexto_del_libro', entrada: {}, respuesta: { cerrado_hasta: '2026-04-30' } },
  { id: 'falta-para-cerrar', libro: 'despacho', pregunta: '¿Qué me falta para cerrar mayo?', herramienta: 'ver_pendientes', entrada: { tema: 'cierre_del_mes', mes: '2026-05' }, respuesta: { pasos_sin_terminar: 4, 'pasos.filas[paso=poner los comprobantes que faltan].faltan': 1, 'pasos.filas[paso=declarar a impuestos].faltan': 4 } },
  { id: 'quien-pago-en-mayo', libro: 'despacho', pregunta: '¿Cuánto me pagó cada cliente en mayo?', herramienta: 'resumir_dinero', entrada: { periodo: 'mes_pasado', tipos: ['entrada'], agrupar_por: 'persona' }, respuesta: { entro: '1207832.00 DOP', 'reparto.filas[0].nombre': 'Grupo Hotelero Costa Azul', 'reparto.filas[0].entro': '385332.00 DOP' } },
  { id: 'mas-itbis', libro: 'despacho', pregunta: 'Si cobro 25,000 más ITBIS, ¿cuánto es en total?', herramienta: 'calcular', entrada: { operacion: 'añadir_itbis', montos: ['25000'] }, respuesta: { itbis: '4500.00 DOP', con_itbis: '29500.00 DOP' } },

  // ── Las cuentas de una persona ──
  { id: 'gastar-por-dia', libro: 'personal', pregunta: '¿Cuánto puedo gastar por día hasta que cobre?', herramienta: 'mirar_adelante', entrada: { tema: 'hasta_el_cobro' }, respuesta: { por_dia: '2723.00 DOP', dias_que_faltan: 15, 'proximo_cobro.fecha': '2026-06-30' } },
  { id: 'pago-de-tarjeta', libro: 'personal', pregunta: '¿Cuánto debo en la tarjeta y cuándo hay que pagarla?', herramienta: 'contexto_del_libro', entrada: {}, respuesta: { 'cuentas.filas[nombre=Tarjeta de crédito].debe': '50515.00 DOP', 'cuentas.filas[nombre=Tarjeta de crédito].ultimo_corte.falta_por_pagar': '27995.00 DOP', 'cuentas.filas[nombre=Tarjeta de crédito].ultimo_corte.pagar_antes_de': '2026-06-20' } },
  { id: 'cafe', libro: 'personal', pregunta: '¿Cuánto se me va en café?', herramienta: 'resumir_dinero', entrada: { agrupar_por: 'gastos_pequeños' }, respuesta: { total: '6710.00 DOP', 'grupos.filas[nombre=Café].total': '675.00 DOP', 'grupos.filas[nombre=Café].veces': 8 } },
  { id: 'a-quien-debo', libro: 'personal', pregunta: '¿A quién le debo dinero?', herramienta: 'consultar_personas', entrada: { lado: 'debo' }, respuesta: { 'en_todo_el_libro.debo': '164000.00 DOP', 'personas.filas[nombre=Dentista].le_debo': '6500.00 DOP', 'personas.filas[nombre=Freddy].le_debo': '3500.00 DOP' } },
  { id: 'meta-playa', libro: 'personal', pregunta: '¿Cuánto me falta para el viaje a la playa?', herramienta: 'mirar_adelante', entrada: { tema: 'metas', cual: 'playa' }, respuesta: { 'meta.falta': '9522.00 DOP', 'meta.para': '2026-08-29' } },
  { id: 'suscripciones', libro: 'personal', pregunta: '¿Cuánto pago en suscripciones?', herramienta: 'mirar_adelante', entrada: { tema: 'suscripciones' }, respuesta: { al_mes: '650.00 DOP', al_año: '7800.00 DOP', 'suscripciones.total': 2 } },
  { id: 'san', libro: 'personal', pregunta: '¿Cómo va el san de la oficina?', herramienta: 'consultar_personas', entrada: { tema: 'sanes' }, respuesta: { 'sanes.filas[0].puesto': '4000.00 DOP', 'sanes.filas[0].cobra_el': '2026-07-02', 'sanes.filas[0].falta_por_cobrar': '10000.00 DOP' } },
  { id: 'cuenta-entre-cuatro', libro: 'personal', pregunta: 'La cuenta fue de 3,451 entre cuatro. ¿Cuánto pone cada uno?', herramienta: 'calcular', entrada: { operacion: 'repartir', montos: ['3451'], partes: 4 }, respuesta: { 'partes.filas[0]': '862.75 DOP', 'partes.total': 4 } },

  // ── Una iglesia ──
  { id: 'diezmos-de-mayo', libro: 'iglesia', pregunta: '¿Cuánto entró en diezmos en mayo?', herramienta: 'resumir_dinero', entrada: { periodo: 'mes_pasado', categorias: ['Diezmos'] }, respuesta: { entro: '355750.00 DOP' } },
  { id: 'gasto-por-fondo', libro: 'iglesia', pregunta: '¿Cuánto se ha gastado este año de cada fondo?', herramienta: 'resumir_dinero', entrada: { periodo: 'este_año', tipos: ['salida'], agrupar_por: 'campo', campo: 'fondo' }, respuesta: { salio: '2833490.00 DOP', 'reparto.filas[0].nombre': 'Fondo general', 'reparto.filas[0].salio': '1563040.00 DOP' } },
  { id: 'techo', libro: 'iglesia', pregunta: '¿Cuánto falta para el techo del templo?', herramienta: 'mirar_adelante', entrada: { tema: 'metas' }, respuesta: { 'metas.filas[nombre=Techo del templo].falta': '345000.00 DOP', 'metas.filas[nombre=Techo del templo].al_mes_para_llegar': '72000.00 DOP' } },
  { id: 'impuesto-transferir', libro: 'iglesia', pregunta: 'Si le mando 30,000 a la misión, ¿cuánto cobra el banco de impuesto?', herramienta: 'calcular', entrada: { operacion: 'impuesto_transferencia', montos: ['30000'] }, respuesta: { impuesto: '45.00 DOP', total_que_sale_de_la_cuenta: '30045.00 DOP' } },
];

export interface Case {
  libro: DemoProfileId;
  herramienta: ReadTool;
  entrada: Readonly<Record<string, unknown>>;
}
/** Lo que las preguntas no tocan. Con ellas, cada tema de cada herramienta se corre al menos una vez. */
export const CASES: readonly Case[] = [
  { libro: 'colmado', herramienta: 'ver_pendientes', entrada: { tema: 'cosas_raras' } },
  { libro: 'colmado', herramienta: 'ver_pendientes', entrada: { tema: 'cierre_del_mes' } },
  { libro: 'colmado', herramienta: 'consultar_personas', entrada: { tema: 'deudas' } },
  { libro: 'colmado', herramienta: 'consultar_personas', entrada: { tema: 'estado_de_cuenta', persona: 'Doña Carmen' } },
  { libro: 'colmado', herramienta: 'consultar_personas', entrada: { tema: 'deudas', cual: 'Distribuidora Sol Naciente' } },
  { libro: 'colmado', herramienta: 'buscar_movimientos', entrada: { texto: 'mercancia', monto_min: '50000' } },
  { libro: 'colmado', herramienta: 'buscar_movimientos', entrada: { falta: 'comprobante', periodo: 'este_mes' } },
  { libro: 'colmado', herramienta: 'ver_historial', entrada: { que_se_hizo: ['anulado', 'cambiado'], periodo: 'todo', limite: 5 } },
  { libro: 'colmado', herramienta: 'ver_historial', entrada: { solo_ia: true } },
  { libro: 'despacho', herramienta: 'consultar_personas', entrada: { tema: 'facturas' } },
  { libro: 'despacho', herramienta: 'consultar_personas', entrada: { tema: 'facturas', cual: '4' } },
  { libro: 'despacho', herramienta: 'ver_pendientes', entrada: { tema: 'preguntas_del_contador' } },
  { libro: 'despacho', herramienta: 'consultar_impuestos', entrada: { tema: 'comprobantes', mes: '2026-05' } },
  { libro: 'despacho', herramienta: 'consultar_impuestos', entrada: { tema: 'tasas' } },
  { libro: 'despacho', herramienta: 'consultar_contabilidad', entrada: { tema: 'resultado', periodo: 'este_mes', comparar: 'periodo_anterior' } },
  { libro: 'despacho', herramienta: 'consultar_contabilidad', entrada: { tema: 'flujo_de_efectivo', comparar: 'año_pasado' } },
  { libro: 'despacho', herramienta: 'consultar_contabilidad', entrada: { tema: 'balanza' } },
  { libro: 'despacho', herramienta: 'consultar_contabilidad', entrada: { tema: 'catalogo' } },
  { libro: 'despacho', herramienta: 'consultar_contabilidad', entrada: { tema: 'mayor', cuenta: 'Alquiler' } },
  { libro: 'despacho', herramienta: 'resumir_dinero', entrada: { agrupar_por: 'mes', periodo: 'este_año' } },
  { libro: 'despacho', herramienta: 'resumir_dinero', entrada: { agrupar_por: 'cuenta', cuentas: ['Caja chica', 'Banco operativo'] } },
  { libro: 'personal', herramienta: 'mirar_adelante', entrada: { tema: 'fijos', cual: 'Salario quincenal' } },
  { libro: 'personal', herramienta: 'mirar_adelante', entrada: { tema: 'presupuesto' } },
  { libro: 'personal', herramienta: 'consultar_personas', entrada: { tema: 'sanes', cual: 'san de la oficina' } },
  { libro: 'personal', herramienta: 'consultar_personas', entrada: { persona: 'Freddy' } },
];
