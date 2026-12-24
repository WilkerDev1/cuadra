// Quién lo propone o lo hizo, con el nombre que le da la persona. Un programa se presenta como quiere («claude-ai 0.14»):
// eso no se enseña si se sabe de qué conexión vino, y si no, se reconoce por cómo empieza.
import type { Actor, Connection, Id } from '../../core';

export const TERMINAL = 'terminal';
/** El asistente de dentro no viene por ninguna conexión. */
export const INSIDE = 'app';

export interface Who {
  /** La conexión, o `INSIDE`. */
  id: string;
  name: string;
  program: string;
}

type T = (key: string, params?: Record<string, string>) => string;

const KNOWN: readonly (readonly [RegExp, string])[] = [
  [/^claude[-_ ]?code/i, 'claude_code'],
  [/^claude/i, 'claude'],
  [/^(chatgpt|openai|codex)/i, 'chatgpt'],
  [/^antigravity/i, 'antigravity'],
  [/^t3/i, 't3code'],
];
/** Qué programa es, por cómo se presenta. `null`: no se conoce. */
export const programOf = (client: string): string | null => KNOWN.find(([re]) => re.test(client.trim()))?.[1] ?? null;

/** «claude-ai 0.14» → «Claude». Uno que no se conoce, sin su versión. */
export function clientName(client: string, t: T): string {
  const program = programOf(client);
  return program === null ? client.trim().replace(/[ /]v?\d+(\.\d+)*\S*$/, '') : t(`connections.program.${program}`);
}

export function whoIs(connectionId: Id | null, client: string, connections: readonly Connection[], t: T): Who {
  const c = connections.find((x) => x.id === connectionId);
  if (c !== undefined) return { id: c.id, name: c.name, program: c.program };
  return { id: connectionId ?? INSIDE, name: clientName(client, t) || t('assistant.someone'), program: programOf(client) ?? 'other' };
}

export const whoDid = (actor: Actor, connections: readonly Connection[], t: T): Who => whoIs(actor.connection ?? null, actor.client, connections, t);
