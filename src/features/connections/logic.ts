import type { AgentProgram, AgentTerminal, Connection, ConnectionLevel, Grant, Id, Outgoing } from '../../core';
import { TERMINAL } from '../../app/proposals/who';
import { toIsoDate } from '../../core/dates';
import { getLocale } from '../../i18n/format';

/** Con la forma de una clave, para pedir las líneas antes de que haya ninguna. */
export const SAMPLE_KEY = `cuadra_${'x'.repeat(43)}`;
const COVERED = `cuadra_${'•'.repeat(8)}`;
export const cover = (lines: string, key: string): string => lines.replaceAll(key, COVERED).trimEnd();

/** La carpeta de la persona, como se escribe en una terminal. */
export const shortPath = (path: string): string => path.replace(/^(?:\/home\/[^/]+|\/Users\/[^/]+|\/var\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[/\\])/, '~');

const MINUTE = 60;
/** «hace 5 minutos», «ayer». null: menos de un minuto. */
export function ago(at: string, now: number, locale: string = getLocale()): string | null {
  const seconds = Math.max(0, (now - Date.parse(at)) / 1000);
  if (seconds < MINUTE) return null;
  const [n, unit] = ([[MINUTE * 60, MINUTE, 'minute'], [MINUTE * 60 * 24, MINUTE * 60, 'hour'], [MINUTE * 60 * 24 * 30, MINUTE * 60 * 24, 'day'], [Infinity, MINUTE * 60 * 24 * 30, 'month']] as const)
    .filter(([top]) => seconds < top)
    .map(([, size, name]) => [Math.floor(seconds / size), name] as const)[0]!;
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-n, unit);
}

/** Lo que salió, por días y lo último primero, como llega. */
export function byDay(out: readonly Outgoing[]): { day: string; rows: Outgoing[] }[] {
  const days: { day: string; rows: Outgoing[] }[] = [];
  for (const o of out) {
    const day = toIsoDate(new Date(o.at));
    const last = days.at(-1);
    if (last?.day === day) last.rows.push(o);
    else days.push({ day, rows: [o] });
  }
  return days;
}

export { TERMINAL };
export const OTHER = 'other';

/** Una fila de la lista: algo que ya está conectado, o algo que se puede conectar. */
export type Slot = { program: string; connection: Connection | null };

/** Cada programa en su sitio de siempre, conectado o no: al conectarlo no salta de lugar. */
export function slots(programs: readonly Pick<AgentProgram, 'id' | 'installed'>[], live: readonly Connection[]): Slot[] {
  const of = (program: string) => live.filter((c) => c.program === program).map((connection) => ({ program, connection }));
  const known = [...programs.filter((p) => p.installed || live.some((c) => c.program === p.id)).map((p) => p.id), TERMINAL];
  const rest = live.filter((c) => !known.includes(c.program)).reverse();
  return [...known.flatMap((program): Slot[] => (of(program).length > 0 ? of(program) : [{ program, connection: null }])), ...rest.map((connection) => ({ program: connection.program, connection }))];
}

/** Qué se hará al conectar: escribir su archivo, o dar las líneas para que la persona las ponga. */
export type Way = { kind: 'write'; file: string } | { kind: 'paste'; why: 'by_hand' | 'taken' | 'unreadable' } | { kind: 'terminal'; files: readonly string[] };
export function wayOf(program: string, programs: readonly AgentProgram[], terminal: AgentTerminal): Way {
  if (program === TERMINAL) return { kind: 'terminal', files: terminal.files };
  const found = programs.find((p) => p.id === program);
  if (found === undefined || found.file === null) return { kind: 'paste', why: 'by_hand' };
  return found.state === 'taken' || found.state === 'unreadable' ? { kind: 'paste', why: found.state } : { kind: 'write', file: found.file };
}
/** Las líneas de un programa. Cualquier otro lleva las de Claude, que son las que admite casi todo el mundo. */
export const linesOf = (program: string, programs: readonly AgentProgram[]): string => (programs.find((p) => p.id === program) ?? programs.find((p) => p.id === 'claude'))?.lines ?? '';

/** Cuánto dura editar. `off`: hasta que se quite. */
export const EDIT_TIMES = ['30', '60', '240', 'off'] as const;
export type EditTime = (typeof EDIT_TIMES)[number];

/** Lo que puede en un espacio, sin contar la edición. */
export const grantIn = (c: Pick<Connection, 'grant' | 'grants'>, space: Id): Grant => c.grants?.[space] ?? c.grant;
/** Lo que puede ahora. Editar no sube un espacio que se dejó más bajo que los demás a propósito. */
export function levelIn(c: Pick<Connection, 'grant' | 'grants'>, space: Id, editing: boolean): ConnectionLevel {
  const own = grantIn(c, space);
  const order: readonly Grant[] = ['read', 'propose', 'record'];
  return editing && own !== 'read' && order.indexOf(own) >= order.indexOf(c.grant) ? 'edit' : own;
}

/** Cómo se dice conectar cada uno: en su botón y arriba en la hoja. */
export const connectKey = (program: string): string => `connections.connect.${program === OTHER ? 'other' : program === TERMINAL ? 'terminal' : 'name'}`;
