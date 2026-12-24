// Quien corre las herramientas: una sesión por conversación o por conexión. Recibe un nombre y lo que mandó el modelo, y
// devuelve siempre un texto que se le puede dar, también cuando algo falla. Nunca lanza. No usa temporizadores ni la
// pantalla: con la ventana cerrada tiene que contestar igual.
import { isDomainError } from '../errors';
import type { Clock } from '../ports';
import type { Id, Workspace } from '../types';
import { readerOf, type AnyCuadra, type ReadCuadra } from './coverage';
import { pick } from './names';
import { DATA_NOTICE, fixed, isPartial, joined, MAX_CHARS, OPEN, own, phrase, quote, trim, type OutObject } from './out';
import { RefBook } from './refs';
import { MAX_STRING, text, validate, type ObjectSchema, type Property } from './schema';
import { Desk, moduleOff, ToolFault, type AgentTool, type ModuleId, type Phrases, type Piece } from './tool';
import { TOOLS } from './tools';
import { spaceList } from './tools/contexto';

export interface AgentHost {
  cuadra: AnyCuadra;
  /** Los libros que se le dieron. Se pregunta en cada llamada: quitarle uno vale desde la siguiente. */
  spaces: () => readonly Id[];
  clock: Clock;
  modulesOf: (space: Workspace) => Promise<readonly ModuleId[]>;
  phrases: Phrases;
  /** Un fallo del programa. El modelo solo recibe que algo falló. */
  onFault?: (error: unknown, tool: string) => void;
}
export interface OfferedTool {
  name: string;
  title: string;
  description: string;
  risk: AgentTool['risk'];
  input: ObjectSchema;
}
export interface ToolReply {
  ok: boolean;
  /** JSON, para el modelo. */
  text: string;
  /** Para la pantalla, con identificadores de verdad: nunca se le da al modelo. */
  show: readonly Piece[];
}
export interface AgentSession {
  tools: () => Promise<OfferedTool[]>;
  call: (name: string, input: unknown) => Promise<ToolReply>;
}

/** Lo que se añade a cada herramienta cuando hay más de un libro. */
export const SPACE_PROPERTY: Property = text('De qué libro hablas: su nombre o su referencia (esp_1). contexto_del_libro sin espacio dice cuáles hay.');
/** Sitio para lo que se añade después de recortar: el aviso y la nota. */
const MARGIN = 500;

const withSpace = (tool: AgentTool): ObjectSchema => ({
  ...tool.input,
  properties: { espacio: SPACE_PROPERTY, ...tool.input.properties },
  required: tool.anySpace === true ? tool.input.required : ['espacio', ...tool.input.required],
});
const usable = (tool: AgentTool, modules: ReadonlySet<ModuleId>): boolean => tool.modules === undefined || tool.modules.some((m) => modules.has(m));

/** `paged`: es la continuación de una lista, y lo que falta ya se vio en las páginas de antes. */
function wrap(value: OutObject, paged = false): string {
  const { value: fits, cut } = trim(value, MAX_CHARS - MARGIN);
  if (JSON.stringify(fits).length > MAX_CHARS - MARGIN) throw new ToolFault('no_se_puede', own('La respuesta es demasiado larga. Pide un periodo más corto, un filtro o menos filas.'));
  const out: Record<string, OutObject[string]> = { ...fits };
  // La página siguiente empezaría después de lo que se acaba de quitar.
  if (cut) delete out['siguiente_pagina'];
  if (cut || (!paged && out['siguiente_pagina'] === undefined && isPartial(fits))) {
    // Lo que diga la herramienta de cómo ver el resto vale más que esto.
    out['recortado'] ??= own('No cabía todo. Cada lista dice cuántas filas hay en total. Para ver las demás, acota el periodo o el filtro.');
  }
  const text = JSON.stringify(out);
  return text.includes(OPEN) ? JSON.stringify({ ...out, aviso: DATA_NOTICE }) : text;
}

const faultValue = (f: ToolFault): OutObject => ({
  error: fixed(f.code),
  mensaje: f.said,
  campo: f.extra.field,
  ...(f.extra.options === undefined || f.extra.options.length === 0 ? {} : { opciones: f.extra.options.slice(0, 20) }),
});

export function createAgentSession(host: AgentHost): AgentSession {
  const cuadra: ReadCuadra = readerOf(host.cuadra);
  const refs = new RefBook();

  /** Los que se le dieron y siguen existiendo, en ese orden. */
  const allowed = async (): Promise<Workspace[]> => {
    const found = await Promise.all(
      [...new Set(host.spaces())].map((id) =>
        cuadra.workspaces.get(id).catch((error: unknown) => {
          if (isDomainError(error, 'not_found')) return null;
          throw error;
        }),
      ),
    );
    return found.filter((s) => s !== null);
  };

  /**
   * Bloqueada o prestada, no sale ni un dato. Se pregunta aquí, en cada llamada, y no lo pone quien monta la sesión: así
   * no se puede olvidar.
   */
  const shut = async (): Promise<boolean> => {
    // Lo atado a una transacción de `compose` no tiene sesión: corre dentro de una llamada que ya se miró.
    if (!('auth' in host.cuadra)) return false;
    const s = await host.cuadra.auth.status();
    return s.locked || s.lent !== null;
  };

  async function run(name: string, input: unknown): Promise<{ value: OutObject; show: readonly Piece[] }> {
    const tool = TOOLS.find((t) => t.name === name);
    if (tool === undefined) throw new ToolFault('no_existe', phrase`No hay ninguna herramienta ${quote(name, 60)}. Hay: ${joined(TOOLS.map((t) => fixed(t.name)))}.`);
    if (await shut()) throw new ToolFault('libro_no_disponible', own('Cuadra está bloqueada.'));
    const spaces = await allowed();
    if (spaces.length === 0) throw new ToolFault('libro_no_disponible', own('Esta conversación no tiene ningún libro. La persona lo elige en Cuadra.'));

    // `espacio` se quita antes de validar: vale en todas, y solo se busca entre los que se le dieron.
    const isObject = typeof input === 'object' && input !== null && !Array.isArray(input);
    const { espacio, ...rest } = (isObject ? input : {}) as Record<string, unknown>;
    let space = spaces[0]!;
    if (espacio !== undefined && espacio !== null) {
      if (typeof espacio !== 'string' || espacio.length > MAX_STRING) throw new ToolFault('datos_invalidos', own('Escribe el nombre del libro o su referencia, como texto.'), { field: own('espacio') });
      space = pick({ refs, ws: '' }, 'espacio', own('espacio'), spaces, espacio);
    } else if (spaces.length > 1) {
      if (tool.anySpace === true) return { value: spaceList(spaces, refs), show: [] };
      const options = spaces.slice(0, 20).map((s) => phrase`${quote(s.name)} (${refs.give(s.id, 'espacio', s.id)})`);
      throw new ToolFault('datos_invalidos', phrase`Hay varios libros. Di en espacio de cuál hablas: ${joined(options)}.`, { field: own('espacio'), options });
    }

    const modules = new Set(await host.modulesOf(space));
    if (!usable(tool, modules)) {
      throw moduleOff(tool.modules![0]!);
    }
    const read = validate(tool.input, isObject ? (tool.adapt?.(rest) ?? rest) : input);
    if (!read.ok) {
      const list = read.problems.slice(0, 10).map((p) => (p.field === '' ? p.message : phrase`${p.field}: ${p.message}`));
      throw new ToolFault('datos_invalidos', phrase`${joined(list, '. ')}.`, read.problems[0]!.field === '' ? {} : { field: read.problems[0]!.field });
    }
    const desk = new Desk(cuadra, space, spaces, refs, modules, host.phrases, host.clock);
    const { value, show = [] } = await tool.run(desk, read.value as never);
    return {
      value: {
        ...(spaces.length > 1 ? { libro: quote(space.name) } : {}),
        ...(desk.archived ? { libro_archivado: own('Se puede leer, pero no anotar en él.') } : {}),
        ...value,
      },
      show,
    };
  }

  function explain(error: unknown, name: string): ToolFault {
    if (error instanceof ToolFault) return error;
    if (isDomainError(error)) {
      if (error.code === 'not_found') return new ToolFault('no_existe', own('Eso ya no está en este libro. Búscalo otra vez.'));
      return new ToolFault('no_se_puede', quote(host.phrases.error(error)));
    }
    host.onFault?.(error, name);
    return new ToolFault('fallo', own('Cuadra no pudo contestar. No inventes la cifra: dile a la persona que esto falló y que lo mire en la app.'));
  }

  return {
    async tools() {
      // Cerrada, la lista es la de siempre: no se mira qué libros hay ni qué llevan.
      if (await shut()) return TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, risk: t.risk, input: t.input }));
      const spaces = await allowed();
      const modules = new Set((await Promise.all(spaces.map((s) => host.modulesOf(s)))).flat());
      return TOOLS.filter((t) => usable(t, modules)).map((t) => ({ name: t.name, title: t.title, description: t.description, risk: t.risk, input: spaces.length > 1 ? withSpace(t) : t.input }));
    },
    async call(name, input) {
      try {
        const { value, show } = await run(name, input);
        return { ok: true, text: wrap(value, typeof input === 'object' && input !== null && 'continuar' in input), show };
      } catch (error) {
        return { ok: false, text: wrap(faultValue(explain(error, name))), show: [] };
      }
    },
  };
}
