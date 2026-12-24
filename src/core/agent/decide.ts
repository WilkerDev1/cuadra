// Qué entra solo y qué espera en una tarjeta: una función para todas las puertas (el asistente de dentro, otra IA por el
// puente o la terminal, Android), y este archivo es todo lo que decide. Mira lo que el ensayo escribió, nunca el nombre
// de la herramienta ni lo que diga el modelo o un documento.
//
// | Lo que escribió el ensayo                                   | Leer | Proponer | Anotar  | Editar  | Asistente |
// |-------------------------------------------------------------|------|----------|---------|---------|-----------|
// | nada                                                        | no   | no       | no      | no      | no        |
// | permisos, respaldo, borrar para siempre, libros de prueba   | no   | no       | no      | no      | no        |
// | lo que solo hace la persona en su pantalla, y archivar      | no   | pantalla | pantalla| pantalla| pantalla  |
// | líneas de un documento (estado de cuenta, lista importada)  | no   | pantalla | pantalla| pantalla| pantalla  |
// | crear cliente, categoría o vista (sin dinero)               | no   | tarjeta  | entra   | entra   | entra (1) |
// | anotar dinero nuevo (gasto, ingreso, abono, fiado...)       | no   | tarjeta  | entra   | entra   | tarjeta   |
// | corregir, anular o cambiar algo que ya estaba               | no   | tarjeta  | tarjeta | entra(2)| tarjeta   |
// | siempre propuesta (3)                                       | no   | tarjeta  | tarjeta | tarjeta | tarjeta   |
// | por encima de un tope (4)                                   | no   | tarjeta  | tarjeta | tarjeta | -         |
// | una frase del historial que este archivo no conoce          | no   | tarjeta  | tarjeta | tarjeta | tarjeta   |
//
// (1) Hasta 5 cosas. Con un documento en la conversación, nada.
// (2) Solo las frases de `EDITABLE`, una por una. Tener vuelta en `INVERSES` no basta: una nueva espera hasta que alguien
//     la ponga aquí, y `decide.test.ts` recorre `INVERSES` entero para que ninguna quede sin decidir.
// (3) Saldo inicial; RNC, teléfono, correo o límite de crédito de quien ya existía; perdonar o saldar sin que entre
//     dinero, y dar por perdido lo de un san; un fijo que anota solo (crearlo, ponerlo así, reanudarlo o cambiarle el
//     dinero); lo que no tiene vuelta (un arqueo no se retira); más de 20 cosas; un archivo (por su ruta o adjunto); después de un documento; una
//     duda (cualquier aviso, menos el normal de un abono, o algo que la herramienta no supo).
// (4) 50 cambios o 10 anulaciones por hora, o un monto mayor que el tope del libro (sin tope conocido, cualquier monto).
//     Monto es todo lo que el ensayo escribió como dinero, sea de un movimiento, un fijo, una meta o un límite: el de
//     antes y el de después, y los totales que van en la frase. De más, nunca de menos.
import { INVERSES, undoOutlook } from '../undo';
import type { Composition } from '../compose';
import type { AuditEntry, Id, Minor, Warning } from '../types';

/** `assistant`: el de dentro. Los otros cuatro son los de una conexión (`services/connections.ts`). */
export type Level = 'read' | 'propose' | 'record' | 'edit' | 'assistant';

export interface Permit {
  level: Level;
  /** Lo que queda de la última hora. */
  changesLeft: number;
  voidsLeft: number;
  /** El tope por movimiento de este libro. null: no se sabe qué es normal en él. */
  maxMinor: Minor | null;
  /** En la conversación ya entró un documento o un texto que la persona no escribió. */
  afterDocument?: boolean;
  /** La llamada trae la ruta de un archivo. */
  fromFile?: boolean;
  /** Algo que la herramienta no supo y quedó marcado. Solo puede frenar, nunca dejar pasar. */
  unsure?: boolean;
}

/** Lo que dejó el ensayo (`compose`). */
export type Rehearsal = Pick<Composition<unknown>, 'entries' | 'warnings' | 'movements' | 'born' | 'automatic'>;

export type Why =
  | 'nothing'
  | 'never'
  | 'read_only'
  | 'person_only'
  | 'document_lines'
  | 'opening'
  | 'identity'
  | 'no_money_settle'
  | 'automatic'
  | 'no_way_back'
  | 'too_many'
  | 'from_file'
  | 'after_document'
  | 'doubt'
  | 'propose_only'
  | 'changes_existing'
  | 'not_new'
  | 'not_listed'
  | 'hour_limit'
  | 'void_limit'
  | 'amount_limit'
  | 'no_amount_limit';

export interface Verdict {
  go: 'enter' | 'card' | 'screen' | 'no';
  why: Why[];
  /** Cosas que cambia y cuántas de ellas anula: lo que descuenta de los topes si entra. */
  changes: number;
  voids: number;
}

export const HOUR = { changes: 50, voids: 10 } as const;
const MANY = 20;
const ASSISTANT_MANY = 5;

/** Las frases que solo anotan algo nuevo. Con cualquier otra se está cambiando algo que ya estaba. */
const CREATES: ReadonlySet<string> = new Set([
  'audit.tx.create',
  'audit.transfer.create',
  'audit.split.create',
  'audit.batch.capture',
  'audit.share.mine',
  'audit.share.theirs',
  'audit.debt.create',
  'audit.debt.charge',
  'audit.debt.payment',
  'audit.contact.create',
  'audit.option.create',
  'audit.view.create',
]);
/** Lo nuevo que no mueve dinero: lo único que el asistente de dentro hace sin tarjeta. */
const NO_MONEY: ReadonlySet<string> = new Set(['audit.contact.create', 'audit.option.create', 'audit.view.create']);
const of = (type: string, verbs: string): string[] => verbs.split(' ').map((verb) => `audit.${type}.${verb}`);
/**
 * Con Editar, las frases que entran solas si no las frena otra regla. Lo que no está aquí espera: lo de la pantalla y lo
 * de «siempre propuesta» se dice abajo, y una frase nueva no entra hasta que alguien la ponga.
 */
const EDITABLE: ReadonlySet<string> = new Set([
  'audit.transferTax',
  ...of('tx', 'create edit void restore void_reason move'),
  ...of('transfer', 'create edit void restore'),
  ...of('split', 'create edit void restore split change join'),
  ...of('bulk', 'reclassify date taxes void account'),
  ...of('batch', 'capture append restore void'),
  ...of('share', 'mine theirs'),
  ...of('attachment', 'add restore remove'),
  ...of('voucher', 'add none edit link unlink'),
  ...of('contact', 'create edit'),
  ...of('option', 'create edit rename deactivate reactivate'),
  ...of('field', 'create edit rename deactivate reactivate'),
  ...of('account', 'create edit rename unarchive'),
  ...of('view', 'create duplicate restore edit remove'),
  ...of('debt', 'create charge payment link_charge link_payment edit paid reopen apply_payment void_charge void_payment'),
  ...of('invoice', 'collect create edit undiscard'),
  ...of('quote', 'create edit undiscard'),
  ...of('credit', 'create edit undiscard'),
  ...of('san', 'create edit member paid unpaid put receive close reopen'),
  ...of('schedule', 'create edit post post_many link skip skip_many unskip pause resume end reopen'),
  ...of('subscription', 'create mark unmark trial cancel resume'),
  ...of('budget', 'set clear set_goal clear_goal set_many'),
  ...of('goal', 'create edit put take put_many close reopen'),
  ...of('card', 'terms clear'),
  ...of('question', 'ask close reopen'),
  'audit.allocation.apply',
]);
/** Lo que se queda aunque se deshaga lo que anotó: un arqueo de caja no se retira. Con cualquier permiso, tarjeta. */
const STAYS: ReadonlySet<string> = new Set(of('cash', 'adjusted sold count match'));
/** No se ofrece nunca, ni con pantalla. */
const NEVER = /^(connections\.|audit\.(backup|demo|integrity|code)\.|audit\.workspace\.purge$)/;
const ARCHIVE = /\.archive$/;
/** Se revisan línea a línea en Conciliar y en Traer, que ya existen. */
const DOCUMENT_LINES = /^audit\.(statement\.|import\.|batch\.import$)/;
const VOIDS = /\.void(_charge|_payment)?$/;
/** Lo que dice quién es alguien y cuánto se le fía. */
const IDENTITY: ReadonlySet<string> = new Set(['contact:tax_id', 'contact:tax_id_kind', 'contact:phone', 'contact:email', 'contact:credit_limit_minor']);
/** Un abono cambia lo que falta: es lo que se pidió, no una duda. */
const EXPECTED_WARNINGS: ReadonlySet<Warning['code']> = new Set(['debt_balance']);

const personOnly = (message: string): boolean => {
  const inverse = INVERSES[message];
  return (inverse !== undefined && 'never' in inverse && inverse.never === 'person') || ARCHIVE.test(message);
};

const idsOf = (e: AuditEntry): Id[] => [e.entityId, ...e.changes.map((c) => c.entityId)].filter((id): id is Id => id !== null);
const subject = (e: AuditEntry, c: AuditEntry['changes'][number]): Id => c.entityId ?? e.entityId ?? e.id;
/** Cómo se llama lo que es dinero: `amountMinor` en lo que va dentro, `amount_minor` en la columna que cambió. */
const MONEY_NAME = /(Minor|_minor)$/;
/** Las líneas que llevan el monto suelto sin decirlo en su nombre. */
const MONEY_PATH = /_minor$|^budget:|^taxes\.cardWithheld:/;
/** El monto más grande que hay dentro de `value`. `money`: el nombre por el que se llegó a él dice que es dinero. */
function amountIn(value: unknown, money: boolean): number {
  if (typeof value === 'number') return money ? Math.abs(value) : 0;
  if (value === null || typeof value !== 'object') return 0;
  const inner = Array.isArray(value) ? value.map((v) => amountIn(v, money)) : Object.entries(value).map(([key, v]) => amountIn(v, MONEY_NAME.test(key)));
  return inner.reduce((max, n) => Math.max(max, n), 0);
}
const written = (e: AuditEntry): number[] => [amountIn(e.params, false), ...e.changes.flatMap((c) => [amountIn(c.old, MONEY_PATH.test(c.path)), amountIn(c.new, MONEY_PATH.test(c.path))])];

/** Lo de un fijo que dice cuánto dinero se anotará solo, cuándo y de dónde. */
const FEEDS: ReadonlySet<string> = new Set(['*', 'mode', 'kind', 'account_id', 'to_account_id', 'amount_minor', 'amount_is_estimate', 'rule', 'debt_id']);
/** Estas solo cuando se vacían: es volver a ponerlo en marcha. */
const REVIVES: ReadonlySet<string> = new Set(['paused_at', 'ended_at', 'cancelled_on']);
const feedsLater = (c: AuditEntry['changes'][number]): boolean => FEEDS.has(c.path) || (REVIVES.has(c.path) && (c.new === null || c.new === undefined));

/** Cuántas cosas cambia, cuántas anula y cuál es el movimiento más grande que toca. */
function measure(r: Rehearsal): { changes: number; voids: number; biggest: Minor } {
  // Una transferencia es una cosa, no dos.
  const groupOf = new Map(r.movements.map((m) => [m.id, m.transferGroupId ?? m.id]));
  const groups = new Set(groupOf.values());
  const voided = new Set(r.movements.filter((m) => m.status === 'voided').map((m) => groupOf.get(m.id)!));
  let changes = groups.size;
  let voids = voided.size;
  for (const e of r.entries) {
    if (idsOf(e).some((id) => groupOf.has(id))) continue;
    // Sin movimiento detrás, cada cosa que nombra cuenta una.
    const things = new Set(e.changes.map((c) => subject(e, c))).size || 1;
    changes += things;
    if (VOIDS.test(e.message)) voids += things;
  }
  // Sin `Math.max(...lista)`: una captura enorme no puede reventar la pila.
  const biggest = [...r.movements.map((m) => m.amountMinor), ...r.entries.flatMap(written)].reduce((max, n) => Math.max(max, n), 0);
  return { changes, voids, biggest };
}

/** Lo que va a tarjeta con cualquier permiso. */
function alwaysCard(permit: Permit, r: Rehearsal, changes: number): Why[] {
  const why: Why[] = [];
  const has = (test: (e: AuditEntry) => boolean) => r.entries.some(test);
  if (r.movements.some((m) => m.kind === 'opening') || has((e) => e.message.startsWith('audit.opening.'))) why.push('opening');
  if (has((e) => e.changes.some((c) => IDENTITY.has(c.path) && !r.born.has(subject(e, c))))) why.push('identity');
  const paid = (debt: Id | null) => has((e) => e.entityId === debt && (e.message === 'audit.debt.payment' || e.message === 'audit.debt.link_payment'));
  if (has((e) => e.message === 'audit.debt.forgiven' || e.message === 'audit.san.write_off' || (e.message === 'audit.debt.paid' && !paid(e.entityId)))) why.push('no_money_settle');
  if (has((e) => e.changes.some((c) => r.automatic.has(subject(e, c)) && feedsLater(c)))) why.push('automatic');
  if (!undoOutlook(r.entries).can || has((e) => STAYS.has(e.message))) why.push('no_way_back');
  if (changes > MANY) why.push('too_many');
  if (permit.fromFile === true || has((e) => e.changes.some((c) => c.path.startsWith('attachment:') && (c.old === null || c.old === undefined)))) why.push('from_file');
  if (permit.afterDocument === true) why.push('after_document');
  if (permit.unsure === true || r.warnings.some((w) => !EXPECTED_WARNINGS.has(w.code))) why.push('doubt');
  return why;
}

/** Cambia algo que ya estaba: una frase que no es de crear, una línea con valor anterior o un movimiento de antes. */
function touchesExisting(r: Rehearsal): boolean {
  return (
    r.movements.some((m) => !r.born.has(m.id)) ||
    r.entries.some((e) => !CREATES.has(e.message) || e.changes.some((c) => c.old !== null && c.old !== undefined && !r.born.has(subject(e, c))))
  );
}

export function decide(permit: Permit, r: Rehearsal): Verdict {
  const { changes, voids, biggest } = measure(r);
  const verdict = (go: Verdict['go'], why: Why[]): Verdict => ({ go, why, changes, voids });
  if (r.entries.length === 0) return verdict('no', ['nothing']);
  if (r.entries.some((e) => NEVER.test(e.message))) return verdict('no', ['never']);
  if (permit.level === 'read') return verdict('no', ['read_only']);
  if (r.entries.some((e) => DOCUMENT_LINES.test(e.message))) return verdict('screen', ['document_lines']);
  if (r.entries.some((e) => personOnly(e.message))) return verdict('screen', ['person_only']);

  const why = alwaysCard(permit, r, changes);
  switch (permit.level) {
    case 'propose':
      why.push('propose_only');
      break;
    case 'assistant':
      if (r.movements.length > 0 || r.entries.some((e) => !NO_MONEY.has(e.message)) || touchesExisting(r)) why.push('not_new');
      if (changes > ASSISTANT_MANY && !why.includes('too_many')) why.push('too_many');
      break;
    case 'record':
      if (touchesExisting(r)) why.push('changes_existing');
      break;
    case 'edit':
      if (why.length === 0 && r.entries.some((e) => !EDITABLE.has(e.message))) why.push('not_listed');
      break;
  }
  if (permit.level === 'record' || permit.level === 'edit') {
    if (changes > permit.changesLeft) why.push('hour_limit');
    if (voids > permit.voidsLeft) why.push('void_limit');
    if (biggest > 0 && permit.maxMinor === null) why.push('no_amount_limit');
    if (permit.maxMinor !== null && biggest > permit.maxMinor) why.push('amount_limit');
  }
  return verdict(why.length === 0 ? 'enter' : 'card', why);
}

/**
 * El tope por movimiento que se propone para un libro: lo que casi nunca se pasa en él (19 de cada 20 movimientos quedan
 * por debajo), redondeado hacia arriba a 1, 2 o 5. Con menos de 20 movimientos no hay con qué saberlo.
 */
export function usualLimit(amounts: readonly Minor[]): Minor | null {
  if (amounts.length < 20) return null;
  const sorted = [...amounts].sort((a, b) => a - b);
  const high = sorted[Math.ceil((sorted.length * 19) / 20) - 1]!;
  let unit = 1;
  while (unit * 10 <= high) unit *= 10;
  return [1, 2, 5, 10].map((m) => m * unit).find((v) => v >= high)!;
}
