// Las herramientas, en el orden en que se ofrecen: las de leer, las de escribir y la de abrir una pantalla.
import type { ReadTool, WriteTool } from '../coverage';
import type { AgentTool } from '../tool';
import { abrir } from './abrir';
import { adelante } from './adelante';
import { anotar } from './anotar';
import { buscar } from './buscar';
import { contar_caja } from './caja';
import { responder_al_contador } from './contador';
import { calcular } from './calcular';
import { contabilidad } from './contabilidad';
import { contexto } from './contexto';
import { corregir } from './corregir';
import { deudas } from './deudas';
import { facturar } from './facturar';
import { fijos } from './fijos';
import { historial } from './historial';
import { impuestos } from './impuestos';
import { organizar } from './organizar';
import { pendientes } from './pendientes';
import { persona } from './persona';
import { personas } from './personas';
import { planificar } from './planificar';
import { resumir } from './resumir';
import { sanes } from './sanes';

const byName = {
  contexto_del_libro: contexto,
  buscar_movimientos: buscar,
  resumir_dinero: resumir,
  mirar_adelante: adelante,
  ver_pendientes: pendientes,
  consultar_personas: personas,
  consultar_impuestos: impuestos,
  consultar_contabilidad: contabilidad,
  ver_historial: historial,
  calcular,
} as const satisfies { [N in ReadTool]: { readonly name: N } };
/** Las de escribir que ya están. Falta `traer_estado_de_cuenta`, que espera a Papeles (coverage.ts). */
const writing = {
  anotar_movimientos: anotar,
  corregir_movimientos: corregir,
  guardar_persona: persona,
  deudas_y_cobros: deudas,
  sanes,
  facturar,
  fijos_y_suscripciones: fijos,
  planificar,
  contar_caja,
  organizar_libro: organizar,
  responder_al_contador,
} as const satisfies { [N in WriteTool]?: { readonly name: N } };
/** Cada una valida su entrada con su propio esquema antes de correr: aquí da igual cuál sea. */
export const TOOLS = [...Object.values(byName), ...Object.values(writing), abrir] as unknown as readonly AgentTool[];
