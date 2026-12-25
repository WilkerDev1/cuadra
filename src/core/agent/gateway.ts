// La puerta por la que entra una IA de fuera (ARCHITECTURE.md 3.21). Cada llamada pasa entera por aquí, venga del
// protocolo o de la terminal: de quién es la clave, si la conexión puede, y qué se apunta. Lo que no pasa no se lleva nada:
// ni un dato, ni el nombre de un espacio.
//
// Que con Cuadra bloqueada o prestada no conteste nada lo mira la sesión, en cada llamada. Aquí solo se dice con palabras
// que la otra IA entienda, y se mira una vez más al final: apuntar tarda, y se pudo bloquear entre medias.
//
// Orden que no se cambia: contestar por dentro → apuntarlo → mirar el bloqueo → entregar. Si no se puede apuntar, no sale.
// Sin temporizadores ni pantalla: con la ventana minimizada tiene que contestar igual.
import type { AuthService } from '../services/auth';
import type { Connection, ConnectionLevel, ConnectionsService, Face } from '../services/connections';
import type { Id } from '../types';
import { OPEN, own, phrase, quote, type Said } from './out';
import type { AgentSession, ToolReply } from './session';
import type { AgentTool, FaultCode, OpenScreen } from './tool';
import { TOOLS } from './tools';
import type { Door } from './write';

/**
 * Con qué termina el comando de la terminal. El ayudante lo usa tal cual: aquí está la única tabla.
 * 3 (cerrada) lo pone él, que es quien la encuentra cerrada. 6: quedó en propuesta y NO está anotado. 8: cambió desde el
 * ensayo y no se guardó nada.
 */
export const EXIT = { done: 0, failed: 1, misspelt: 2, closed: 3, locked: 4, denied: 5, proposed: 6, missing: 7, changed: 8 } as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];
type GateCode = 'conexion_quitada' | 'sin_conexion' | 'sin_permiso' | 'ocupada';
const EXIT_OF: Record<FaultCode | GateCode, ExitCode> = {
  datos_invalidos: EXIT.misspelt,
  ambiguo: EXIT.misspelt,
  no_existe: EXIT.missing,
  // Falta algo que solo puede poner la persona, en Cuadra.
  modulo_apagado: EXIT.denied,
  libro_no_disponible: EXIT.denied,
  conexion_quitada: EXIT.denied,
  sin_conexion: EXIT.denied,
  sin_permiso: EXIT.denied,
  no_se_puede: EXIT.failed,
  fallo: EXIT.failed,
  ocupada: EXIT.failed,
  bloqueada: EXIT.locked,
};

/**
 * Qué herramientas se le ofrecen: las de escribir, si en algún libro puede otra cosa que leer. En cuál puede lo mira cada
 * llamada, sobre el libro del que habla.
 */
const risksOf = (c: Connection): readonly AgentTool['risk'][] =>
  c.editing !== undefined || [c.grant, ...Object.values(c.grants ?? {})].some((g) => g !== 'read') ? ['read', 'screen', 'write'] : ['read', 'screen'];
const GRANT_WORDS: Record<ConnectionLevel, Said> = {
  read: own('leer'),
  propose: own('leer y proponer: nada entra sin que la persona lo acepte en Cuadra'),
  record: own('anotar lo nuevo; corregir y anular quedan en propuesta'),
  edit: own('editar, por ahora'),
};

export const CALL_MODES = ['see', 'rehearse', 'do'] as const;
export type CallMode = (typeof CALL_MODES)[number];
export interface GateRequest {
  key: string;
  face: Face;
  /** Quién dice ser: «claude-code 2.1». */
  client: string | null;
  ask:
    | { do: 'status' }
    | { do: 'tools' }
    /**
     * `mode`: consultar, ensayar o hacer. Sin decirlo, por el protocolo se hace y por la terminal solo se consulta.
     * `seen`: el `visto` de un ensayo.
     */
    | { do: 'call'; tool: string; input: unknown; mode?: CallMode; seen?: string }
    | { do: 'open'; screen: string; space?: string };
}
export interface GateAnswer {
  code: ExitCode;
  /** JSON, el mismo por el protocolo y por la terminal. */
  text: string;
  /** Lo que se ofrece a esta conexión, con la forma de `catalogo.json`. Solo al pedir `tools`. */
  tools?: readonly { name: string; title: string; description: string; risk: AgentTool['risk']; inputSchema: object }[];
}

export type { OpenScreen };

export interface GateHost {
  auth: Pick<AuthService, 'snapshot'>;
  connections: ConnectionsService;
  /** Una sesión nueva, con su marca: las referencias de una conexión no valen en otra, ni al volver a abrir la app. */
  openSession: (spaces: () => readonly Id[]) => AgentSession;
  openScreen: OpenScreen;
  onFault?: (error: unknown, doing: string) => void;
}
export interface Gate {
  /** Nunca lanza. */
  answer(request: GateRequest): Promise<GateAnswer>;
}

const say = (code: FaultCode | GateCode, mensaje: Said, more: Record<string, unknown> = {}): GateAnswer => ({ code: EXIT_OF[code], text: JSON.stringify({ error: code, mensaje, ...more }) });
const LOCKED = say('bloqueada', own('Cuadra está bloqueada. Pídele a la persona que la abra y vuelve a intentarlo.'));
const NOBODY = say('sin_conexion', own('Cuadra no conoce esta conexión. La persona la crea en Ajustes, Conexiones con otras IA.'));
const REMOVED = say('conexion_quitada', own('Esta conexión se quitó en Cuadra. No vuelvas a intentarlo.'));
const CHANGED_MIDWAY = say('sin_permiso', own('Lo que esta conexión puede cambió mientras contestaba. Si algo quedó anotado, está en el Historial de Cuadra: no repitas sin mirarlo.'));
const FAILED = say('fallo', own('Cuadra no pudo contestar. No inventes la cifra: dile a la persona que esto falló.'));

export function createGate(host: GateHost): Gate {
  /** Una sesión por conexión mientras Cuadra esté abierta: así una referencia sigue valiendo entre llamadas. */
  const sessions = new Map<Id, { session: AgentSession; spaces: readonly Id[] }>();
  const sessionOf = (c: Connection) => {
    let mine = sessions.get(c.id);
    if (mine === undefined) {
      const fresh: { session: AgentSession; spaces: readonly Id[] } = { spaces: c.spaces, session: host.openSession(() => fresh.spaces) };
      sessions.set(c.id, (mine = fresh));
    }
    mine.spaces = c.spaces;
    return mine.session;
  };
  const shutNow = (): boolean => {
    const s = host.auth.snapshot();
    return s === null || s.locked || s.lent !== null;
  };

  /** Con qué se escribe: quién es y qué puede lo pone la puerta, no lo que mande el modelo. */
  const doorOf = (c: Connection, face: Face, client: string | null): Door => ({
    connection: c.id,
    actor: { via: face, client: client ?? c.name, model: null, connection: c.id },
    level: async (space, tx) => (await host.connections.levelOf(c.id, space, tx)) ?? 'read',
    limit: async (space) => c.limits?.[space],
  });

  async function pass(request: GateRequest, again: boolean): Promise<GateAnswer> {
    const connection = await host.connections.resolve(request.key);
    if (connection === null) return NOBODY;
    if (connection.removedAt !== null) {
      sessions.delete(connection.id);
      return REMOVED;
    }
    const { ask, face, client } = request;
    const session = sessionOf(connection);
    const risks = risksOf(connection);

    /** Lo que se lleva algo del libro sale por aquí y por ningún otro sitio. */
    const deliver = async (tool: string, reply: ToolReply, text = reply.text): Promise<GateAnswer> => {
      const done = reply.outcome === 'proposed' ? EXIT.proposed : reply.outcome === 'changed' ? EXIT.changed : EXIT.done;
      const code = reply.ok ? done : EXIT_OF[reply.code ?? 'fallo'];
      if (reply.code === 'bloqueada') return LOCKED;
      const { space, rows } = reply.took;
      // Solo se deja sin apuntar el error que no llegó a mirar ningún libro ni dice nada de ninguno.
      if (!reply.ok && space === null && rows === 0 && !text.includes(OPEN)) {
        await host.connections.contact(connection.id, client);
        return shutNow() ? LOCKED : { code, text };
      }
      const out = { tool, space, rows, face, ...(reply.ok ? {} : { failed: true as const }) };
      const kept = await host.connections.record(connection.id, out, { spaces: space === null ? connection.spaces : [space], client });
      // Le quitaron la conexión o el espacio mientras contestaba: se mira otra vez desde el principio. Lo que escribe no se
      // vuelve a correr, tampoco si se negó: repetido, podría caer en otro libro.
      if (!kept && TOOLS.some((t) => t.name === tool && t.risk === 'write')) return CHANGED_MIDWAY;
      if (!kept) return again ? FAILED : pass(request, true);
      if (shutNow()) return LOCKED;
      return { code, text };
    };

    switch (ask.do) {
      case 'status': {
        const reply = await session.books();
        const permiso = GRANT_WORDS[connection.editing !== undefined ? 'edit' : connection.grant];
        const otros = connection.grants === undefined ? {} : { en_algun_libro: own('puede otra cosa: la respuesta de cada llamada lo dice') };
        const text = reply.ok ? JSON.stringify({ conexion: quote(connection.name), permiso, ...otros, ...(JSON.parse(reply.text) as object) }) : reply.text;
        return deliver('estado', reply, text);
      }
      case 'tools': {
        const tools = (await session.tools()).filter((t) => risks.includes(t.risk)).map(({ input, ...t }) => ({ ...t, inputSchema: input }));
        if (shutNow()) return LOCKED;
        await host.connections.contact(connection.id, client);
        return { code: EXIT.done, text: '{}', tools };
      }
      case 'call': {
        const tool = TOOLS.find((t) => t.name === ask.tool);
        // Las mismas que su lista: nada de ofrecer lo que sus libros no llevan.
        if (tool === undefined) return say('no_existe', phrase`No hay ninguna herramienta ${quote(ask.tool, 60)}.`, { opciones: (await session.tools()).filter((t) => risks.includes(t.risk)).map((t) => t.name) });
        if (!risks.includes(tool.risk)) return say('sin_permiso', own('Esta conexión no puede hacer eso. La persona cambia el permiso en Cuadra.'));
        const mode = ask.mode ?? (face === 'mcp' ? 'do' : 'see');
        if (mode === 'see' && tool.risk === 'write') return say('datos_invalidos', own('Con ver solo se consulta. Para anotar o cambiar: cuadra ensayar y cuadra hacer.'));
        if (mode === 'rehearse' && tool.risk !== 'write') return say('datos_invalidos', own('Solo se ensaya lo que anota o cambia algo. Esto se consulta con cuadra ver.'));
        const options = { door: doorOf(connection, face, client), mode: mode === 'rehearse' ? ('rehearse' as const) : ('do' as const), ...(ask.seen === undefined ? {} : { seen: ask.seen }) };
        return deliver(tool.name, await session.call(tool.name, ask.input, options));
      }
      case 'open': {
        const book = await session.book(ask.space);
        if ('reply' in book) return deliver('abrir', book.reply);
        const done = await host.openScreen(book.space.id, ask.screen);
        await host.connections.contact(connection.id, client);
        if (shutNow()) return LOCKED;
        if (done.ok) return { code: EXIT.done, text: JSON.stringify({ abierta: done.name }) };
        if (done.why === 'busy') return say('ocupada', own('Hay algo a medio escribir en Cuadra. La persona decide si lo deja.'));
        return say('no_existe', phrase`No hay ninguna pantalla ${quote(ask.screen, 60)}.`, { opciones: done.names });
      }
    }
  }

  return {
    async answer(request) {
      try {
        return await pass(request, false);
      } catch (error) {
        host.onFault?.(error, request.ask.do);
        return FAILED;
      }
    },
  };
}
