// Quién hizo cada acción del historial: lo que va en `audit_log.meta`. Entra en el sello y en el respaldo, así que
// es para siempre. Lo que la persona le pidió con sus palabras NO se guarda: si algún día se decide, su sitio es la
// clave `pedido`, y esto es lo único que hay que tocar.
import type { Actor, AuditEntry, Id } from './types';

const MAX_NAME = 60;
const VIAS: readonly unknown[] = ['assistant', 'mcp', 'cli', 'android'] satisfies ReadonlyArray<Actor['via']>;
const isVia = (v: unknown): v is Actor['via'] => VIAS.includes(v);

/** El nombre lo dice un programa de fuera: sin saltos, sin caracteres invisibles y corto. */
const cleanLabel = (text: string): string =>
  text.normalize('NFC').replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, MAX_NAME).trim();

/** Sin `actor` lo hizo la persona, y solo se anota que va en grupo. */
export function writeMeta(input: { actor: Actor | null; group: Id; undoes?: Id }): string {
  const { actor, group, undoes } = input;
  return JSON.stringify({
    ...(actor === null ? {} : { via: actor.via, cliente: cleanLabel(actor.client), modelo: actor.model === null ? null : cleanLabel(actor.model) }),
    ...(actor?.connection === undefined ? {} : { conexion: actor.connection }),
    grupo: group,
    ...(undoes === undefined ? {} : { deshace: undoes }),
  });
}

/** Tolerante: puede venir de un respaldo de otra versión. Lo que no se entiende no sale. */
export function readMeta(json: string): Pick<AuditEntry, 'author' | 'group' | 'undoes'> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return {};
  }
  if (typeof raw !== 'object' || raw === null) return {};
  const m = raw as Record<string, unknown>;
  const text = (v: unknown): v is string => typeof v === 'string' && v !== '';
  return {
    ...(isVia(m['via'])
      ? { author: { via: m['via'], client: text(m['cliente']) ? m['cliente'] : '', model: text(m['modelo']) ? m['modelo'] : null, ...(text(m['conexion']) ? { connection: m['conexion'] } : {}) } }
      : {}),
    ...(text(m['grupo']) ? { group: m['grupo'] } : {}),
    ...(text(m['deshace']) ? { undoes: m['deshace'] } : {}),
  };
}
