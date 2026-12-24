// Las herramientas de leer, en el orden en que se ofrecen. Las de escribir se añaden aquí (parte 4 del plan).
import type { ReadTool } from '../coverage';
import type { AgentTool } from '../tool';
import { adelante } from './adelante';
import { buscar } from './buscar';
import { calcular } from './calcular';
import { contabilidad } from './contabilidad';
import { contexto } from './contexto';
import { historial } from './historial';
import { impuestos } from './impuestos';
import { pendientes } from './pendientes';
import { personas } from './personas';
import { resumir } from './resumir';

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
/** Cada una valida su entrada con su propio esquema antes de correr: aquí da igual cuál sea. */
export const TOOLS = Object.values(byName) as unknown as readonly AgentTool[];
