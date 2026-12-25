// Qué merece respuesta y cuánta. Puro: sin React, sin relojes y sin textos ya escritos (solo claves).
//
// Un hecho del libro tiene una sola respuesta. Hay tres niveles:
//   response   la pantalla se mueve lo justo para que se vea dónde quedó; habla el aviso de siempre, con «Deshacer»
//   confirm    algo se comprobó o terminó; lo dice la pantalla que lo enseña
//   celebrate  algo de verdad acabó (un mes, una deuda); la segunda del mismo tipo en un día baja a confirm
//
// El sello no es un adorno del nivel: sale solo cuando dos cuentas hechas por separado dan lo mismo.
import type { ChangeEvent, DomainFact, Id, ImportResult, Minor } from '../../core';

export type MomentLevel = 'response' | 'confirm' | 'celebrate';

/** Un tipo nuevo se añade aquí: el compilador pide su nivel, y su prueba, el texto en `src/i18n/es/moments.ts`. */
const LEVEL = {
  record_saved: 'response',
  batch_balanced: 'confirm',
  import_done: 'confirm',
  backup_verified: 'confirm',
  book_verified: 'confirm',
  setup_done: 'confirm',
  cash_matched: 'confirm',
  statement_balanced: 'confirm',
  statement_done: 'celebrate',
  debt_cleared: 'confirm',
  invoice_paid: 'confirm',
  debt_settled: 'celebrate',
  goal_reached: 'celebrate',
  month_ready: 'confirm',
  month_closed: 'celebrate',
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

/** El libro, o un papel suyo, se volvió a calcular y da lo mismo. `subjectId`: el espacio, o el código del papel. */
export const bookVerified = (subjectId: Id): Moment => moment('book_verified', { subjectId, stamp: true });

/** El espacio quedó creado y se puede anotar. */
export const setupDone = (workspaceId: Id): Moment => moment('setup_done', { subjectId: workspaceId });

/** Lo contado y lo que dice el libro son lo mismo. */
export const cashMatched = (accountId: Id): Moment => moment('cash_matched', { subjectId: accountId, stamp: true });

/** Se terminó una conciliación. El sello ya estaba puesto desde que la diferencia llegó a cero. */
export const statementDone = (statementId: Id, params: { name: string; date: string }): Moment => moment('statement_done', { subjectId: statementId, stamp: true, params });

/** Se dio por pagada una deuda: se acabó. La que se perdona no se celebra. */
export const debtSettled = (debtId: Id): Moment => moment('debt_settled', { subjectId: debtId });

/** Al mes de Impuestos no le queda nada por arreglar. */
export const monthReady = (name: string): Moment => moment('month_ready', { params: { name } });

/** Un mes cerrado. Lleva sello solo si lo de antes y los movimientos dan el saldo con que se cerró. */
export const monthClosed = (closingId: Id, name: string, squares: boolean): Moment => moment('month_closed', { subjectId: closingId, stamp: squares, params: { name } });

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
 * El momento que trae un cambio del libro, o `null`. Sale de los hechos del evento (`core/facts.ts`), no del motivo:
 * `debts.settle` no dice si se pagó o se perdonó, y `backup.markVerified` suena también al restaurar.
 *
 * Un hecho nuevo: su tipo en `LEVEL`, su texto en `moments.ts` y su caso en `factOf`. La pantalla que lo provoca no lo
 * repite: si tiene «Deshacer», pasa el mismo momento a `playMoment` con su aviso y sale ese (`stage.ts`).
 */
export function momentOf(e: ChangeEvent, ctx: MomentContext): Moment | null {
  const fact = isUnattended(e.reason) ? null : factOf(e.facts);
  return fact === null ? null : grade(fact, ctx);
}

/**
 * Cobrar la última factura de alguien también deja su cuenta en cero: se dice lo de la factura, que es lo que se hizo.
 * `batch_balanced` no sale de aquí: ese lote ya cuadró a la vista, en la cinta, antes de guardarlo (`batchBalanced`).
 */
export function factOf(facts: readonly DomainFact[]): Moment | null {
  const paid = facts.find((f) => f.fact === 'invoice_paid');
  if (paid !== undefined) return moment('invoice_paid', { subjectId: paid.invoiceId, params: { number: paid.number } });
  const cleared = facts.find((f) => f.fact === 'debt_cleared');
  if (cleared !== undefined) {
    const announce = `moments.debt_cleared${cleared.rest === true ? '_one' : ''}${cleared.side === 'owed' ? '' : '_owe'}${cleared.credit === true ? '_credit' : ''}`;
    return moment('debt_cleared', { subjectId: cleared.debtId, params: { name: cleared.name }, announce });
  }
  const balanced = facts.find((f) => f.fact === 'statement_balanced');
  // Aquí sí se compararon dos cifras, la del banco y la del libro: lleva sello.
  if (balanced !== undefined) return moment('statement_balanced', { subjectId: balanced.statementId, stamp: true });
  const goal = facts.find((f) => f.fact === 'goal_reached');
  if (goal !== undefined) return moment('goal_reached', { subjectId: goal.goalId, params: { name: goal.name } });
  return null;
}
