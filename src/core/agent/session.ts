// Quien corre las herramientas: una sesión por conversación o por conexión. Recibe un nombre y lo que mandó el modelo, y
// devuelve siempre un texto que se le puede dar, también cuando algo falla. Nunca lanza. No usa temporizadores ni la
// pantalla: con la ventana cerrada tiene que contestar igual.
import { isDomainError } from '../errors';
import { Mutex } from '../mutex';
import type { Clock } from '../ports';
import type { Id, Workspace } from '../types';
import { readerOf, type AnyCuadra, type ReadCuadra } from './coverage';
import { pick } from './names';
import { DATA_NOTICE, fixed, isPartial, joined, MAX_CHARS, OPEN, own, phrase, quote, rowCount, trim, type OutObject } from './out';
import { RefBook } from './refs';
import { MAX_STRING, text, validate, type ObjectSchema, type Property } from './schema';
import { Desk, moduleOff, ToolFault, type AgentTool, type FaultCode, type ModuleId, type OpenScreen, type Phrases, type Piece } from './tool';
import { TOOLS } from './tools';
import { spaceList } from './tools/contexto';
import { writeCall, type Door, type Outcome } from './write';

export interface AgentHost {
  cuadra: AnyCuadra;
  /** Los libros que se le dieron. Se pregunta en cada llamada: quitarle uno vale desde la siguiente. */
  spaces: () => readonly Id[];
  clock: Clock;
  modulesOf: (space: Workspace) => Promise<readonly ModuleId[]>;
  phrases: Phrases;
  /** Un fallo del programa. El modelo solo recibe que algo falló. */
  onFault?: (error: unknown, tool: string) => void;
  /** La marca de sus referencias: `newMark()`, una nueva cada vez que se abre una sesión. */
  mark: string;
  /** Quién escribe y con qué permiso, cuando la puerta no lo dice en cada llamada. Sin puerta no se escribe. */
  door?: Door;
  openScreen?: OpenScreen;
}
export interface CallOptions {
  door?: Door;
  /** `rehearse`: decir qué pasaría sin guardar nada. */
  mode?: 'do' | 'rehearse';
  seen?: string;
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
  /** Por qué no, cuando no. */
  code?: FaultCode;
  /** En una herramienta de escribir, en qué quedó. */
  outcome?: Outcome;
  /** JSON, para el modelo. */
  text: string;
  /** Para la pantalla, con identificadores de verdad: nunca se le da al modelo. */
  show: readonly Piece[];
  /** Qué se llevó, para apuntarlo: de qué libro (null: de ninguno, o la lista de los que tiene) y cuántas filas. */
  took: { space: Id | null; rows: number };
}
export interface AgentSession {
  tools: () => Promise<OfferedTool[]>;
  call: (name: string, input: unknown, options?: CallOptions) => Promise<ToolReply>;
  /** Los libros que tiene, con su referencia. */
  books: () => Promise<ToolReply>;
  /** Cuál es un libro, por su nombre o su referencia (sin decirlo, el único que haya). `reply`: por qué no se sabe. */
  book: (espacio?: string) => Promise<{ space: Workspace } | { reply: ToolReply }>;
}

/** Lo que se añade a cada herramienta cuando hay más de un libro. */
export const SPACE_PROPERTY: Property = text('De qué libro hablas: su nombre o su referencia (esp_…). contexto_del_libro sin espacio dice cuáles hay.');
/** Sitio para lo que se añade después de recortar: el aviso y la nota. */
const MARGIN = 500;

const withSpace = (tool: AgentTool): ObjectSchema => ({
  ...tool.input,
  properties: { espacio: SPACE_PROPERTY, ...tool.input.properties },
  required: tool.anySpace === true ? tool.input.required : ['espacio', ...tool.input.required],
});
const usable = (tool: AgentTool, modules: ReadonlySet<ModuleId>): boolean => tool.modules === undefined || tool.modules.some((m) => modules.has(m));

/** `paged`: es la continuación de una lista, y lo que falta ya se vio en las páginas de antes. */
function wrap(value: OutObject, paged = false): { text: string; rows: number } {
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
  return { text: text.includes(OPEN) ? JSON.stringify({ ...out, aviso: DATA_NOTICE }) : text, rows: rowCount(fits) };
}

const faultValue = (f: ToolFault): OutObject => ({
  error: fixed(f.code),
  mensaje: f.said,
  campo: f.extra.field,
  ...(f.extra.options === undefined || f.extra.options.length === 0 ? {} : { opciones: f.extra.options.slice(0, 20) }),
});

export function createAgentSession(host: AgentHost): AgentSession {
  const cuadra: ReadCuadra = readerOf(host.cuadra);
  const refs = new RefBook(host.mark);
  /** Las escrituras, de una en una: la misma llamada dos veces a la vez no se anota dos veces. */
  const writing = new Mutex();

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
  const open = async (): Promise<Workspace[]> => {
    if (await shut()) throw new ToolFault('bloqueada', own('Cuadra está bloqueada.'));
    return allowed();
  };

  /** El libro del que se habla: el único que tiene, o el que dice `espacio`, que solo se busca entre los que se le dieron. */
  function choose(spaces: readonly Workspace[], espacio: unknown): Workspace {
    if (spaces.length === 0) throw new ToolFault('libro_no_disponible', own('Esta conversación no tiene ningún libro. La persona lo elige en Cuadra.'));
    if (espacio !== undefined && espacio !== null) {
      if (typeof espacio !== 'string' || espacio.length > MAX_STRING) throw new ToolFault('datos_invalidos', own('Escribe el nombre del libro o su referencia, como texto.'), { field: own('espacio') });
      return pick({ refs, ws: '' }, 'espacio', own('espacio'), spaces, espacio);
    }
    if (spaces.length > 1) {
      const options = spaces.slice(0, 20).map((s) => phrase`${quote(s.name)} (${refs.give(s.id, 'espacio', s.id)})`);
      throw new ToolFault('datos_invalidos', phrase`Hay varios libros. Di en espacio de cuál hablas: ${joined(options)}.`, { field: own('espacio'), options });
    }
    return spaces[0]!;
  }

  async function run(name: string, input: unknown, about: (space: Id) => void, options: CallOptions): Promise<{ value: OutObject; show: readonly Piece[]; outcome?: Outcome }> {
    const tool = TOOLS.find((t) => t.name === name);
    if (tool === undefined) throw new ToolFault('no_existe', phrase`No hay ninguna herramienta ${quote(name, 60)}. Hay: ${joined((await offered()).map((t) => fixed(t.name)))}.`);
    const spaces = await open();
    // `espacio` se quita antes de validar: vale en todas.
    const isObject = typeof input === 'object' && input !== null && !Array.isArray(input);
    const { espacio, ...rest } = (isObject ? input : {}) as Record<string, unknown>;
    if ((espacio === undefined || espacio === null) && spaces.length > 1 && tool.anySpace === true) return { value: spaceList(spaces, refs), show: [] };
    const space = choose(spaces, espacio);
    about(space.id);
    const modules = new Set(await host.modulesOf(space));
    if (!usable(tool, modules)) {
      throw moduleOff(tool.modules![0]!);
    }
    const read = validate(tool.input, isObject ? (tool.adapt?.(rest) ?? rest) : input);
    if (!read.ok) {
      const list = read.problems.slice(0, 10).map((p) => (p.field === '' ? p.message : phrase`${p.field}: ${p.message}`));
      throw new ToolFault('datos_invalidos', phrase`${joined(list, '. ')}.`, read.problems[0]!.field === '' ? {} : { field: read.problems[0]!.field });
    }
    const door = options.door ?? host.door;
    const desk = new Desk(cuadra, space, spaces, refs, modules, host.phrases, host.clock, {
      ...(door?.connection === null || door === undefined ? {} : { connection: door.connection }),
      ...(host.openScreen === undefined ? {} : { openScreen: host.openScreen }),
    });
    let done: { value: OutObject; show?: readonly Piece[]; outcome?: Outcome };
    if (tool.risk === 'write') {
      const full = host.cuadra;
      if (door === undefined || !('agentProposals' in full)) throw new ToolFault('sin_permiso', own('Aquí no se puede anotar: solo leer.'));
      done = await writing.run(() =>
        writeCall({ cuadra: full, desk, tool, input: read.value as Record<string, unknown>, door, mode: options.mode ?? 'do', ...(options.seen === undefined ? {} : { seen: options.seen }) }),
      );
    } else done = await tool.run(desk, read.value as never);
    const { value, show = [], outcome } = done;
    return {
      value: {
        ...(spaces.length > 1 ? { libro: quote(space.name) } : {}),
        ...(desk.archived ? { libro_archivado: own('Se puede leer, pero no anotar en él.') } : {}),
        ...value,
      },
      show,
      ...(outcome === undefined ? {} : { outcome }),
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

  function failed(error: unknown, name: string, space: Id | null): ToolReply {
    const fault = explain(error, name);
    // Un error también puede llevar nombres del libro: los parecidos que ofrece.
    return { ok: false, code: fault.code, text: wrap(faultValue(fault)).text, show: [], took: { space, rows: fault.extra.options?.length ?? 0 } };
  }

  async function offered(): Promise<OfferedTool[]> {
    // Cerrada, la lista es la de siempre: no se mira qué libros hay ni qué llevan.
    if (await shut()) return TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, risk: t.risk, input: t.input }));
    const spaces = await allowed();
    const modules = new Set((await Promise.all(spaces.map((s) => host.modulesOf(s)))).flat());
    return TOOLS.filter((t) => usable(t, modules)).map((t) => ({ name: t.name, title: t.title, description: t.description, risk: t.risk, input: spaces.length > 1 ? withSpace(t) : t.input }));
  }

  return {
    tools: offered,
    async call(name, input, options = {}) {
      let space: Id | null = null;
      try {
        const { value, show, outcome } = await run(name, input, (id) => (space = id), options);
        const { text, rows } = wrap(value, typeof input === 'object' && input !== null && 'continuar' in input);
        // La ficha de una sola cosa no trae lista, y es un dato que sale.
        return { ok: true, text, show, took: { space, rows: show.some((p) => p.kind === 'entity') ? Math.max(rows, 1) : rows }, ...(outcome === undefined ? {} : { outcome }) };
      } catch (error) {
        return failed(error, name, space);
      }
    },
    async books() {
      try {
        const { text, rows } = wrap(spaceList(await open(), refs));
        return { ok: true, text, show: [], took: { space: null, rows } };
      } catch (error) {
        return failed(error, 'books', null);
      }
    },
    async book(espacio) {
      try {
        return { space: choose(await open(), espacio) };
      } catch (error) {
        return { reply: failed(error, 'book', null) };
      }
    },
  };
}
