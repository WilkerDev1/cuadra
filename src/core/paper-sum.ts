// Lo que suma el papel de un lote (ARCHITECTURE.md 3.5). Es la única cuenta: la usan la vista previa, el guardado, los
// avisos, la ficha y la lista de lotes, las pantallas y el asistente. Nadie más suma un lote.
//
// El papel se lee desde sus cuentas: la de arriba o, si no se dijo ninguna, las de sus entradas y salidas. Ahí una
// entrada suma, una salida resta y una transferencia cuenta con el signo que tiene: salir resta, entrar suma, y entre dos
// cuentas del papel no cambia nada. Si solo hay de un lado, la cifra es la suma de ese lado; con mezcla, entradas menos
// salidas.
import { MAX_MINOR } from './money';
import type { Direction, Id, Minor, TxKind } from './types';

/** Lo que la persona puede elegir: lo de siempre, o solo lo que entró o lo que salió (un papel con dos totales). */
export const PAPER_MODES = ['net', 'in', 'out'] as const;
export type PaperMode = (typeof PAPER_MODES)[number];
/** `unsigned`: los lotes con total anteriores al modo suman los montos sin signo, como se comprobaron al guardarlos. */
export type PaperRule = PaperMode | 'unsigned';

/** Una línea del papel, o varias de la misma clase ya juntas. */
export type PaperItem =
  | {
      kind: Exclude<TxKind, 'transfer'>;
      /** Solo hace falta en un saldo inicial, que puede ir en negativo. */
      direction?: Direction;
      accountId: Id;
      amountMinor: Minor;
      /** El 0.15 % u otro cargo que el banco pone: se anota en el lote y no está en el papel. */
      aside?: boolean;
    }
  | { kind: 'transfer'; fromAccountId: Id; toAccountId: Id; amountMinor: Minor; aside?: boolean };

/**
 * Qué dice la cifra: lo que entró, lo que salió, entradas menos salidas (puede ser negativa), lo que se movió entre
 * cuentas (un lote sin cuenta y solo de transferencias) o nada.
 */
export type PaperSense = 'in' | 'out' | 'mixed' | 'moved' | 'none';

export interface PaperSum {
  sumMinor: Minor;
  sense: PaperSense;
  /** Lo que suma y lo que resta en las cuentas del papel. */
  inMinor: Minor;
  outMinor: Minor;
}

interface Tally {
  enter: bigint;
  leave: bigint;
  /** Todo lo que se pasó de una cuenta a otra, y lo que suman los montos sin signo. */
  moved: bigint;
  unsigned: bigint;
}

const BIG_MAX = BigInt(MAX_MINOR);
/** El espacio no deja que sus sumas pasen de aquí; lo que viene de una pantalla sin guardar, se recorta. */
const clamp = (v: bigint): Minor => Number(v > BIG_MAX ? BIG_MAX : v < -BIG_MAX ? -BIG_MAX : v);

/** Las cuentas desde las que se lee el papel. */
export function paperAccounts(items: readonly PaperItem[], accountId: Id | null): ReadonlySet<Id> {
  if (accountId !== null) return new Set([accountId]);
  const own = new Set<Id>();
  for (const it of items) if (it.kind !== 'transfer' && it.aside !== true) own.add(it.accountId);
  return own;
}

/** Lo que una línea cambia en el papel, con su signo. */
function share(item: PaperItem, own: ReadonlySet<Id>, amount: bigint): bigint {
  if (item.aside === true) return 0n;
  if (item.kind === 'transfer') return (own.has(item.toAccountId) ? amount : 0n) - (own.has(item.fromAccountId) ? amount : 0n);
  const direction = item.direction ?? (item.kind === 'expense' ? 'out' : 'in');
  return direction === 'in' ? amount : -amount;
}

function tally(items: readonly PaperItem[], own: ReadonlySet<Id>): Tally {
  const t: Tally = { enter: 0n, leave: 0n, moved: 0n, unsigned: 0n };
  for (const it of items) {
    if (it.aside === true) continue;
    const amount = BigInt(it.amountMinor);
    const s = share(it, own, amount);
    if (s > 0n) t.enter += s;
    else t.leave -= s;
    if (it.kind === 'transfer') t.moved += amount;
    t.unsigned += amount;
  }
  return t;
}

/** `own` vacío: un lote sin cuenta que solo pasa dinero de unas a otras; lo que dice el papel es cuánto se pasó. */
function read(t: Tally, rule: PaperRule, ownAccounts: number): { sum: bigint; sense: PaperSense } {
  const both: PaperSense = t.enter !== 0n && t.leave !== 0n ? 'mixed' : t.enter !== 0n ? 'in' : t.leave !== 0n ? 'out' : 'none';
  if (rule === 'unsigned') return { sum: t.unsigned, sense: ownAccounts === 0 && t.moved !== 0n ? 'moved' : both };
  if (ownAccounts === 0) return { sum: t.moved, sense: t.moved === 0n ? 'none' : 'moved' };
  if (rule === 'in') return { sum: t.enter, sense: t.enter === 0n ? 'none' : 'in' };
  if (rule === 'out') return { sum: t.leave, sense: t.leave === 0n ? 'none' : 'out' };
  return { sum: both === 'out' ? t.leave : t.enter - t.leave, sense: both };
}

/** La suma del papel. `accountId`: la cuenta de arriba del lote, o `null` si no se dijo. */
export function paperSum(items: readonly PaperItem[], accountId: Id | null, rule: PaperRule): PaperSum {
  const own = paperAccounts(items, accountId);
  const t = tally(items, own);
  const { sum, sense } = read(t, rule, own.size);
  return { sumMinor: clamp(sum), sense, inMinor: clamp(t.enter), outMinor: clamp(t.leave) };
}

/**
 * Cómo está el lote contra su total: cuadra, o cuánto falta o sobra. Con un total negativo (una mezcla en la que salió
 * más de lo que entró), faltar es haber sacado de menos.
 */
export function paperGap(sumMinor: Minor, controlMinor: Minor): { status: 'balanced' | 'missing' | 'extra'; gapMinor: Minor } {
  const difference = (BigInt(sumMinor) - BigInt(controlMinor)) * (controlMinor < 0 ? -1n : 1n);
  return {
    status: difference === 0n ? 'balanced' : difference < 0n ? 'missing' : 'extra',
    gapMinor: clamp(difference < 0n ? -difference : difference),
  };
}

// ── La pista ─────────────────────────────────────────────────────────────────────────

export interface PaperHintRow {
  item: PaperItem;
  /** Posición de la fila en lo que se está anotando. */
  index: number;
  /** Con el monto y la clase, dice si dos filas son la misma cosa: concepto y fecha. */
  key: string;
}

/** La única explicación de que no cuadre: cifras cambiadas de sitio, una fila repetida o una con el signo al revés. */
export type PaperHint =
  | { kind: 'swap'; index: number; amountMinor: Minor; suggestedMinor: Minor }
  | { kind: 'duplicate'; index: number; amountMinor: Minor }
  | { kind: 'sign'; index: number; amountMinor: Minor };

/** Los montos que salen de cambiar de sitio dos cifras seguidas. */
function swapped(amountMinor: Minor): Minor[] {
  const digits = String(amountMinor);
  const out: Minor[] = [];
  for (let i = 0; i + 1 < digits.length; i++) {
    if (digits[i] === digits[i + 1] || (i === 0 && digits[1] === '0')) continue;
    const value = Number(digits.slice(0, i) + digits[i + 1]! + digits[i]! + digits.slice(i + 2));
    if (value <= MAX_MINOR) out.push(value);
  }
  return out;
}

/**
 * Si hay una sola forma de que el lote cuadre cambiando una fila, cuál es; con dos o más, nada. `rows`: todas las que
 * cuentan (quien llama no pide pista mientras quede alguna sin contar). `saved`: lo ya guardado del lote, que suma y no
 * se toca.
 */
export function paperHint(rows: readonly PaperHintRow[], accountId: Id | null, rule: PaperRule, controlMinor: Minor, saved: readonly PaperItem[] = []): PaperHint | null {
  const items = [...saved, ...rows.map((r) => r.item)];
  const own = paperAccounts(items, accountId);
  const all = tally(items, own);
  const control = BigInt(controlMinor);
  if (read(all, rule, own.size).sum === control) return null;

  const signature = ({ item, key }: PaperHintRow) =>
    JSON.stringify([item.kind, item.kind === 'transfer' ? [item.fromAccountId, item.toAccountId] : item.accountId, item.amountMinor, key]);
  const signatures = rows.map(signature);
  const times = new Map<string, number>();
  for (const s of signatures) times.set(s, (times.get(s) ?? 0) + 1);

  /** Cuadra si esta fila pasa de `before` a `after` en el papel. */
  const fixes = (before: PaperItem | null, after: PaperItem | null): boolean => {
    const t = { ...all };
    for (const [item, sign] of [[before, -1n], [after, 1n]] as const) {
      if (item === null) continue;
      const amount = BigInt(item.amountMinor);
      const s = share(item, own, amount);
      if (s > 0n) t.enter += sign * s;
      else t.leave -= sign * s;
      if (item.kind === 'transfer') t.moved += sign * amount;
      t.unsigned += sign * amount;
    }
    return read(t, rule, own.size).sum === control;
  };
  const flipped = (item: PaperItem): PaperItem | null => {
    if (item.kind === 'transfer') return { ...item, fromAccountId: item.toAccountId, toAccountId: item.fromAccountId };
    if (item.kind === 'opening') return null;
    return { ...item, kind: item.kind === 'income' ? 'expense' : 'income' };
  };

  // Dos filas iguales con la misma corrección son una sola explicación: se señala la primera, y de las repetidas la última.
  const found = new Map<string, PaperHint>();
  const first = (key: string, hint: PaperHint) => found.has(key) || found.set(key, hint);
  for (let i = 0; i < rows.length && found.size < 2; i++) {
    const { item, index } = rows[i]!;
    if (item.aside === true) continue;
    const sig = signatures[i]!;
    for (const suggestedMinor of swapped(item.amountMinor)) {
      if (fixes(item, { ...item, amountMinor: suggestedMinor })) first(`swap ${suggestedMinor} ${sig}`, { kind: 'swap', index, amountMinor: item.amountMinor, suggestedMinor });
    }
    if (times.get(sig)! > 1 && fixes(item, null)) found.set(`duplicate ${sig}`, { kind: 'duplicate', index, amountMinor: item.amountMinor });
    const other = flipped(item);
    if (other !== null && share(item, own, BigInt(item.amountMinor)) !== 0n && fixes(item, other)) first(`sign ${sig}`, { kind: 'sign', index, amountMinor: item.amountMinor });
  }
  return found.size === 1 ? [...found.values()][0]! : null;
}
