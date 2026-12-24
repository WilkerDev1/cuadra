// La puerta por la que entra una IA de fuera (ARCHITECTURE.md 3.20). Cada llamada pasa entera por aquí, venga del
// protocolo o de la terminal: de quién es la clave, si la conexión puede, y qué se apunta. Lo que no pasa no se lleva nada:
// ni un dato, ni el nombre de un espacio.
//
// Que con Cuadra bloqueada o prestada no conteste nada lo mira la sesión, en cada llamada. Aquí solo se dice con palabras
// que la otra IA entienda, y se mira una vez más al final: apuntar tarda, y se pudo bloquear entre medias.
//
// Orden que no se cambia: contestar por dentro → apuntarlo → mirar el bloqueo → entregar. Si no se puede apuntar, no sale.
// Sin temporizadores ni pantalla: con la ventana minimizada tiene que contestar igual.
import type { AuthService } from '../services/auth';
import type { Connection, ConnectionsService, Face, Grant } from '../services/connections';
import type { Id } from '../types';
import { OPEN, own, phrase, quote, type Said } from './out';
import type { AgentSession, ToolReply } from './session';
import type { AgentTool, FaultCode } from './tool';
import { TOOLS } from './tools';

/**
 * Con qué termina el comando de la terminal. El ayudante lo usa tal cual: aquí está la única tabla.
 * 3 (cerrada) lo pone él, que es quien la encuentra cerrada; 6 y 8 son de escribir.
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

/** Qué riesgo cabe en cada permiso. */
const GRANT_RISKS: Record<Grant, readonly AgentTool['risk'][]> = { read: ['read', 'screen'] };
const GRANT_WORDS: Record<Grant, Said> = { read: own('leer') };

export interface GateRequest {
  key: string;
  face: Face;
  /** Quién dice ser: «claude-code 2.1». */
  client: string | null;
  ask: { do: 'status' } | { do: 'tools' } | { do: 'call'; tool: string; input: unknown } | { do: 'open'; screen: string; space?: string };
}
export interface GateAnswer {
  code: ExitCode;
  /** JSON, el mismo por el protocolo y por la terminal. */
  text: string;
  /** Lo que se ofrece a esta conexión, con la forma de `catalogo.json`. Solo al pedir `tools`. */
  tools?: readonly { name: string; title: string; description: string; risk: AgentTool['risk']; inputSchema: object }[];
}

/** Llevar a la persona a una pantalla. Lo pone la app: el núcleo no conoce sus rutas. */
export type OpenScreen = (space: Id, screen: string) => Promise<{ ok: true; name: string } | { ok: false; why: 'unknown'; names: readonly string[] } | { ok: false; why: 'busy' }>;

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

  async function pass(request: GateRequest, again: boolean): Promise<GateAnswer> {
    const connection = await host.connections.resolve(request.key);
    if (connection === null) return NOBODY;
    if (connection.removedAt !== null) {
      sessions.delete(connection.id);
      return REMOVED;
    }
    const { ask, face, client } = request;
    const session = sessionOf(connection);
    const risks = GRANT_RISKS[connection.grant];

    /** Lo que se lleva algo del libro sale por aquí y por ningún otro sitio. */
    const deliver = async (tool: string, reply: ToolReply, text = reply.text): Promise<GateAnswer> => {
      if (reply.code === 'bloqueada') return LOCKED;
      const { space, rows } = reply.took;
      // Solo se deja sin apuntar el error que no llegó a mirar ningún libro ni dice nada de ninguno.
      if (!reply.ok && space === null && rows === 0 && !text.includes(OPEN)) {
        await host.connections.contact(connection.id, client);
        return shutNow() ? LOCKED : { code: EXIT_OF[reply.code ?? 'fallo'], text };
      }
      const out = { tool, space, rows, face, ...(reply.ok ? {} : { failed: true as const }) };
      const kept = await host.connections.record(connection.id, out, { spaces: space === null ? connection.spaces : [space], client });
      // Le quitaron la conexión o el espacio mientras contestaba: se mira otra vez desde el principio.
      if (!kept) return again ? FAILED : pass(request, true);
      if (shutNow()) return LOCKED;
      return { code: reply.ok ? EXIT.done : EXIT_OF[reply.code ?? 'fallo'], text };
    };

    switch (ask.do) {
      case 'status': {
        const reply = await session.books();
        const text = reply.ok ? JSON.stringify({ conexion: quote(connection.name), permiso: GRANT_WORDS[connection.grant], ...(JSON.parse(reply.text) as object) }) : reply.text;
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
        return deliver(tool.name, await session.call(tool.name, ask.input));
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
