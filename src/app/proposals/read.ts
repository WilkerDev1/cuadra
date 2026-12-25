// Lo que una IA quiere hacer, listo para enseñarse: de lo que salió al ensayar (`preview`) a las cosas que van a cambiar, con
// su monto, sus datos y lo que decían antes. Lógica pura: ni sabe quién lo pinta ni de qué programa vino.
import type { AccountType, AgentProposalPreview, AuditEntry, BalanceChange, DebtSide, FieldValues, Id, IsoDate, Minor, TxKind } from '../../core';
import { changeLines, describeChange, entryName, entryParts, type ChangeContext, type ChangeLine } from '../data/changes';
import { readingOf } from './facts';

/** `add`: entra algo nuevo. `edit`: cambia lo que había. `void`: se anula. `other`: lo que no es ninguna (cerrar, reabrir). */
export type Deed = 'add' | 'edit' | 'void' | 'other';

export interface ProposedPart {
  id: Id;
  kind: TxKind;
  minor: Minor;
  values: FieldValues;
  description: string;
}

export interface ProposedThing {
  /** La entrada del ensayo. */
  id: Id;
  /** Qué se le hace, como lo anota el historial: de ahí sale lo que dice el botón. */
  message: string;
  entityType: string;
  /** Lo que se toca o se crea. Si es nuevo, ese id no existe hasta que se acepta. */
  entityId: Id | null;
  deed: Deed;
  /** Es una persona: por dentro es una opción de su lista. */
  contact: boolean;
  title: string;
  /** Qué se le hace, cuando el monto y el botón no lo dicen: «Se creó el fijo». */
  did: string | null;
  /** Qué clase de cosa es, si no es un movimiento: «Fijo nuevo», «Tope». */
  what: string | null;
  /** Lo demás que la sitúa, en la misma línea: «vence 10 jun 2026». */
  extra: string[];
  /** Las líneas de una factura, con sus impuestos. */
  items: { id: string; label: string; minor: Minor }[];
  /** El cliente de una factura. */
  person: Id | null;
  /** El tipo de la cuenta de la que se habla, si la entrada lo dice: la nueva aún no está en el libro. */
  accountType: AccountType | null;
  /** Lo que se crea o se toca es una categoría. */
  category: boolean;
  /** Lo propuesto no cabe entero en el formulario de siempre: no se ofrece cambiarlo, se perdería algo. */
  wontFit: boolean;
  kind: TxKind | null;
  minor: Minor | null;
  /** Lo que decía antes, si el monto cambia. */
  wasMinor: Minor | null;
  accountId: Id | null;
  /** La otra punta de una transferencia. */
  toAccountId: Id | null;
  date: IsoDate | null;
  values: FieldValues;
  reason: string | null;
  /** Los demás datos que cambian, antes y después. El monto no: ya manda arriba. */
  lines: ChangeLine[];
  parts: ProposedPart[];
  /** Una deuda: cómo queda, y de qué lado. */
  debt: (BalanceChange & { side: DebtSide }) | null;
}

export interface ProposalView {
  things: ProposedThing[];
  /** Lo que conviene mirar antes de aceptar. */
  doubts: string[];
  /** Lo que se rellenó por costumbre. */
  notes: string[];
}

type Fresh = { accountId: Id; kind: TxKind; direction: 'in' | 'out'; amountMinor: Minor; date: IsoDate; description: string; values?: FieldValues };
const isFresh = (v: unknown): v is Fresh => typeof v === 'object' && v !== null && typeof (v as Fresh).amountMinor === 'number' && typeof (v as Fresh).kind === 'string';
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const minorOf = (v: unknown): Minor | null => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null);

/** Las palabras que vienen de fuera llegan con el nombre entre marcas, para que una IA no lo tome por una orden. Aquí sobran. */
export const unmark = (s: string): string => s.replace(/[⟦⟧]/g, '');

const DEEDS: Readonly<Partial<Record<AuditEntry['action'], Deed>>> = { edit: 'edit', void: 'void', batch_void: 'void', discard: 'void', create: 'add', batch_create: 'add', post: 'add' };
const KINDS: ReadonlySet<string> = new Set<TxKind>(['income', 'expense', 'transfer', 'opening']);
const IN_DEBT = new Set(['audit.debt.payment', 'audit.debt.charge', 'audit.debt.create']);

function read(e: AuditEntry, balances: readonly BalanceChange[], ctx: ChangeContext): ProposedThing {
  const p = e.params ?? {};
  const born = e.changes.flatMap((c) => (c.path === '*' && isFresh(c.new) ? [{ id: c.entityId ?? e.id, ...c.new }] : []));
  const [first] = born;
  const amount = e.changes.find((c) => c.path === 'amount_minor' && c.entityId === e.entityId) ?? e.changes.find((c) => c.path === 'amount_minor');
  const { title, did } = entryParts(e, ctx);
  const moved = e.entityType === 'transfer' || e.message.startsWith('audit.transfer.');
  const [out, into] = [born.find((b) => b.direction === 'out'), born.find((b) => b.direction === 'in')];
  const split = e.entityType === 'split' && born.length > 1;
  const debt = IN_DEBT.has(e.message) ? balances.find((b) => b.type === 'debt' && b.id === e.entityId) : undefined;
  // Una factura también dice su `kind`, y no es el de un movimiento.
  const said = text(p['kind']);
  const kind = moved ? 'transfer' : said !== null && KINDS.has(said) ? (said as TxKind) : (first?.kind ?? null);
  const lines = e.action === 'create' ? e.changes.flatMap((c) => (c.path === '*' ? [] : (describeChange(c, ctx) ?? []))).filter((l) => l.new !== null && l.path !== 'amount_minor') : changeLines(e, ctx).filter((l) => l.path !== 'void_reason' && !(l.path === 'amount_minor' && amount !== undefined));
  const thing: ProposedThing = {
    id: e.id,
    message: e.message,
    entityType: e.entityType,
    entityId: e.entityId,
    deed: DEEDS[e.action] ?? 'other',
    contact: e.message.startsWith('audit.contact.'),
    title: entryName(e) ?? title,
    did,
    what: null,
    extra: [],
    items: [],
    person: null,
    accountType: null,
    category: false,
    wontFit: false,
    kind,
    minor: minorOf(amount?.new) ?? minorOf(p['amountMinor']) ?? minorOf(p['totalMinor']) ?? first?.amountMinor ?? null,
    wasMinor: amount === undefined ? null : minorOf(amount.old),
    accountId: (moved ? out?.accountId : first?.accountId) ?? e.accountId,
    toAccountId: moved ? (into?.accountId ?? null) : null,
    date: (text(p['date']) as IsoDate | null) ?? first?.date ?? null,
    values: first?.values ?? {},
    reason: text(p['reason']),
    lines,
    parts: split ? born.map((b) => ({ id: b.id, kind: b.kind, minor: b.amountMinor, values: b.values ?? {}, description: b.description })) : [],
    debt: debt === undefined ? null : { ...debt, side: p['side'] === 'owe' ? 'owe' : 'owed' },
  };
  return { ...thing, ...readingOf(e, ctx, lines) };
}

/** Todo lo que va a cambiar, en el orden en que se propuso. Lo que se corrige de algo recién creado ahí mismo es parte de crearlo. */
export function readProposal(preview: AgentProposalPreview, ctx: ChangeContext, warnings: readonly string[]): ProposalView {
  const things: ProposedThing[] = [];
  for (const e of preview.entries) {
    const thing = read(e, preview.balances, ctx);
    const made = things.find((x) => x.deed === 'add' && x.entityId !== null && x.entityId === thing.entityId);
    // Lo mismo dos veces seguidas sobre una cosa (dos nombres de un san) es un solo cambio.
    const twin = things.find((x) => x.deed === 'edit' && x.entityId !== null && x.entityId === thing.entityId && x.message === thing.message && x.minor === null && thing.minor === null);
    if (made !== undefined && thing.deed === 'edit') made.lines.push(...thing.lines.map((l) => ({ ...l, old: null })));
    else if (twin !== undefined) twin.lines.push(...thing.lines);
    else things.push(thing);
  }
  return { things, doubts: [...preview.unsure.map(unmark), ...warnings], notes: preview.notes.map(unmark) };
}

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;
/** Lo que haría, sin lo que cambia de un ensayo a otro: los ids de lo nuevo, su número y la hora. */
function whatItDoes({ entries }: Pick<AgentProposalPreview, 'entries'>): string {
  const order = new Map<string, number>();
  return JSON.stringify(entries.map((e) => [e.message, e.params, e.changes]), (key, v: unknown) => (key === 'seq' ? undefined : v))
    .replace(UUID, (id) => { if (!order.has(id)) order.set(id, order.size); return `#${order.get(id)!}`; })
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '@');
}
/** ¿Sigue haciendo lo mismo que cuando se propuso? Que entre tanto se moviera la cuenta no cuenta: su saldo ya se dice aparte. */
export const sameDeed = (a: Pick<AgentProposalPreview, 'entries'>, b: Pick<AgentProposalPreview, 'entries'>): boolean => whatItDoes(a) === whatItDoes(b);

/** Lo que le pasa al dinero: lo que suben o bajan las cuentas. Pasar de una a otra no mueve nada. */
export const moneyMoved = (balances: readonly BalanceChange[]): Minor =>
  balances.reduce((n, b) => (b.type === 'account' ? n + b.afterMinor - (b.beforeMinor ?? 0) : n), 0);

/** Las cosas que cambia una propuesta, para «Aceptar las 12» y para los avisos. */
export const thingsIn = (previews: readonly AgentProposalPreview[]): number => previews.reduce((n, p) => n + p.entries.length, 0);
