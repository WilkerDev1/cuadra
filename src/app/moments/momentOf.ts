// Qué merece respuesta y cuánta. Puro: sin React, sin relojes y sin textos ya escritos (solo claves).
//
// Un hecho del libro tiene una sola respuesta. Hay tres niveles:
//   response   la pantalla se mueve lo justo para que se vea dónde quedó; habla el aviso de siempre, con «Deshacer»
//   confirm    algo se comprobó o terminó; lo dice la pantalla que lo enseña
//   celebrate  algo de verdad acabó (un mes, una deuda); la segunda del mismo tipo en un día baja a confirm
//
// El sello no es un adorno del nivel: sale solo cuando dos cuentas hechas por separado dan lo mismo.
import type { ChangeEvent, Id, ImportResult, Minor } from '../../core';

export type MomentLevel = 'response' | 'confirm' | 'celebrate';

/** Un tipo nuevo se añade aquí: el compilador pide su nivel, y su prueba, el texto en `src/i18n/es/moments.ts`. */
const LEVEL = {
  record_saved: 'response',
  batch_balanced: 'confirm',
  import_done: 'confirm',
  backup_verified: 'confirm',
  setup_done: 'confirm',
  cash_matched: 'confirm',
  statement_balanced: 'confirm',
  statement_done: 'celebrate',
} as const satisfies Record<string, MomentLevel>;

export type MomentKind = keyof typeof LEVEL;
export const MOMENT_KINDS = Object.keys(LEVEL) as MomentKind[];

export interface Moment {
  kind: MomentKind;
  level: MomentLevel;
  /** Dos cuentas independientes se compararon y dan lo mismo. */
  stamp: boolean;
  /** Qué elemento de la pantalla responde; `null` si solo puede ser uno. */
  subjectId: Id | null;
  params: Readonly<Record<string, string | number>>;
  /** Clave del texto: lo que oye el lector de pantalla y lo que dice el aviso si nadie lo enseña. */
  announce: string;
}

function moment(kind: MomentKind, more: Partial<Omit<Moment, 'kind' | 'level'>> = {}): Moment {
  return { kind, level: LEVEL[kind], stamp: false, subjectId: null, params: {}, announce: `moments.${kind}`, ...more };
}

// ── Lo que sabe la pantalla ───────────────────────────────────────────────────────────

/** Se anotó un movimiento: su fila entra en la lista. */
export const recordSaved = (transactionId: Id): Moment => moment('record_saved', { subjectId: transactionId });

/** La suma de las líneas llega al total de control. Sin total, o con diferencia, no hay momento. */
export function batchBalanced(subjectId: Id, sumMinor: Minor, controlMinor: Minor | null): Moment | null {
  return controlMinor !== null && controlMinor === sumMinor ? moment('batch_balanced', { subjectId, stamp: true }) : null;
}

/** Terminó una importación. Lleva sello solo si el archivo y el libro suman lo mismo. */
export function importDone(result: Pick<ImportResult, 'batchId' | 'imported' | 'check'>): Moment {
  const stamp = result.check?.matches === true;
  return moment('import_done', {
    subjectId: result.batchId,
    stamp,
    params: { n: result.imported },
    announce: stamp ? 'moments.import_matched' : 'moments.import_done',
  });
}

/** El respaldo se guardó. `verified`: se volvió a leer y trae lo mismo que el libro. `first`: es el primero de este libro. */
export const backupVerified = ({ verified, first }: { verified: boolean; first: boolean }): Moment =>
  moment('backup_verified', { stamp: verified, announce: first ? 'moments.backup_first' : 'moments.backup_verified' });

/** El espacio quedó creado y se puede anotar. */
export const setupDone = (workspaceId: Id): Moment => moment('setup_done', { subjectId: workspaceId });

/** Lo contado y lo que dice el libro son lo mismo. */
export const cashMatched = (accountId: Id): Moment => moment('cash_matched', { subjectId: accountId, stamp: true });

/** Se terminó una conciliación. El sello ya estaba puesto desde que la diferencia llegó a cero. */
export const statementDone = (statementId: Id, params: { name: string; date: string }): Moment => moment('statement_done', { subjectId: statementId, stamp: true, params });

// ── Lo que dice el libro ──────────────────────────────────────────────────────────────

export interface MomentContext {
  /** Tipos que ya tuvieron su celebración hoy. */
  celebratedToday: ReadonlySet<MomentKind>;
}

/** La segunda celebración del mismo tipo en un día baja a confirmación. */
export function grade(m: Moment, { celebratedToday }: MomentContext): Moment {
  return m.level === 'celebrate' && celebratedToday.has(m.kind) ? { ...m, level: 'confirm' } : m;
}

/** Lo que hace la app sola o de una vez: no se celebra ni se avisa uno por uno (CONVERGENCIA §5.2). */
export function isUnattended(reason: string): boolean {
  return reason === 'schedules.runDue' || /^(import|importCsv|demo|backup|template)\./.test(reason);
}

/**
 * El momento que trae un cambio del libro, o `null`.
 *
 * Lo saca de `facts`: umbrales que el núcleo sabe que se cruzaron. El motivo (`reason`) no sirve en su lugar:
 * `debts.settle` no dice si se pagó o se perdonó, y `backup.markVerified` suena también al restaurar.
 *
 * Faltan la deuda, la factura y la meta: sus pantallas siguen diciéndolo con su aviso, y un hecho tiene una sola
 * respuesta. AQUÍ SE ENCHUFAN, uno a uno y a la vez que se quita ese aviso:
 *   1. añadir el tipo a `LEVEL` y su texto a `moments.ts`;
 *   2. escribir su constructor, con sello solo si se compararon dos cifras (la conciliación y el lote sí; una deuda o
 *      una factura en cero, no);
 *   3. devolverlo desde `factOf`.
 * `MomentProvider` ya escucha los cambios y reproduce lo que salga de esta función.
 */
export function momentOf(e: ChangeEvent, ctx: MomentContext): Moment | null {
  const fact = isUnattended(e.reason) ? null : factOf(e);
  return fact === null ? null : grade(fact, ctx);
}

function factOf(e: ChangeEvent): Moment | null {
  for (const f of e.facts) if (f.fact === 'statement_balanced') return moment('statement_balanced', { subjectId: f.statementId, stamp: true });
  return null;
}
