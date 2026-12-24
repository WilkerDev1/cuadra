// Lo mismo arreglado varias veces seguidas se cuenta una vez, igual en Historial y al pie de cada ficha.
import type { AuditEntry } from '../../core';

/** Seguir tocando lo mismo dentro de este rato, contado desde la última vez, es el mismo arreglo. */
const SAME_FIX_MS = 60_000;

export interface Fix {
  key: string;
  /** La que da la cara: con varias ediciones seguidas, la última, con el antes de la primera. */
  head: AuditEntry;
  /** Cuántas entradas del historial cuenta. */
  times: number;
}

const ms = (e: AuditEntry): number => new Date(e.at).getTime();
const sameThing = (a: AuditEntry, b: AuditEntry): boolean => a.entityId !== null && a.entityId === b.entityId && a.entityType === b.entityType;

/** ¿`newer` sigue contando lo mismo que `older`? El que da la cara de los dos, o `null` si son hechos distintos. */
function faceOf(newer: AuditEntry, older: AuditEntry): AuditEntry | null {
  // Solo corregir lo mismo: enlazar seis abonos a una deuda son seis hechos, aunque también sean «ediciones» de ella.
  if (/\.(edit|change)$/.test(newer.message) && newer.message === older.message) return newer;
  // El motivo se escribe justo después de anular: es parte de la anulación.
  if (newer.message.endsWith('.void_reason') && older.action === 'void') return older;
  // Empezar y terminar en el acto es una sola cosa: haber conciliado, haber emitido la factura.
  if ((newer.action === 'reconcile' && older.message === 'audit.statement.start') || (newer.action === 'issue' && older.message.endsWith('.create'))) return newer;
  return null;
}

type Change = AuditEntry['changes'][number];

/** De cada dato, lo que valía antes de la primera y lo que quedó con la última. Lo que volvió a su sitio no cambió. */
export function mergeChanges(newer: readonly Change[], older: readonly Change[]): Change[] {
  const keyOf = (c: Change) => `${c.entityId ?? ''} ${c.path}`;
  const first = new Map(older.map((c) => [keyOf(c), c]));
  const last = new Map(newer.map((c) => [keyOf(c), c]));
  return [...new Set([...first.keys(), ...last.keys()])].flatMap((k) => {
    const a = first.get(k);
    const b = last.get(k);
    const c = a === undefined ? b! : b === undefined ? a : { ...b, old: a.old };
    return JSON.stringify(c.old ?? null) === JSON.stringify(c.new ?? null) ? [] : [c];
  });
}

/**
 * Entran de lo más reciente a lo más antiguo, y así salen. Junta aunque entre medias se tocara otra cosa, pero no por
 * encima de otro hecho de la misma (anular, restaurar), ni si al juntar no quedaría nada que enseñar: ida y vuelta son dos.
 */
export function foldFixes(entries: readonly AuditEntry[]): Fix[] {
  const out: (Fix & { newest: number })[] = [];
  for (const e of entries) {
    let into: (typeof out)[number] | undefined;
    for (let i = out.length - 1; i >= 0; i -= 1) {
      const s = out[i]!;
      if (s.newest - ms(e) > SAME_FIX_MS) break;
      if (!sameThing(s.head, e)) continue;
      into = s;
      break;
    }
    // Lo de un asistente se aceptó y se deshace aparte: no se junta con lo de antes ni con lo de después.
    const face = into === undefined || into.head.group !== e.group ? null : faceOf(into.head, e);
    const changes = face === null ? [] : mergeChanges(into!.head.changes, e.changes);
    if (face === null || (changes.length === 0 && into!.head.changes.length + e.changes.length > 0)) out.push({ key: e.id, head: e, times: 1, newest: ms(e) });
    else {
      into!.head = { ...face, changes };
      into!.times += 1;
    }
  }
  return out.map(({ key, head, times }) => ({ key, head, times }));
}
