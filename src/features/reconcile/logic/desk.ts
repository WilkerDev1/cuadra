// Lo que la mesa enseña y manda, sin React. El dinero viene contado del núcleo: aquí solo se decide qué se ofrece en cada
// línea, con qué se anota y en qué orden se lee.
import { addDays, type DifferencePart, type FieldValues, type Id, type IsoDate, type Minor, type StatementLineView, type StatementMovement, type StatementProposal, type StatementRecordItem, type StatementView } from '../../../core';

export const byHand = (v: Pick<StatementView, 'lineCount'>): boolean => v.lineCount === 0;
export const openLines = (v: Pick<StatementView, 'lines'>): StatementLineView[] => v.lines.filter((l) => l.state === 'pending' || l.state === 'differs');

type MatchProposal = Extract<StatementProposal, { as: 'match' }>;
export type RecordProposal = Exclude<StatementProposal, MatchProposal>;

/** Lo que se ofrece para una línea. Una sola cosa: lo demás va en su «Más». */
export type Offer =
  /** Se parece a uno del libro: se mira antes de poder anotar otro. */
  | { do: 'look'; near: NonNullable<StatementLineView['near']> }
  /** Tenía pareja y le cambiaron el monto. */
  | { do: 'changed'; movement: StatementMovement }
  | { do: 'match'; proposal: MatchProposal }
  | { do: 'record'; proposal: RecordProposal };

export function offerOf(line: StatementLineView): Offer | null {
  const changed = line.state === 'differs' ? line.movements.find((m) => !m.voided) : undefined;
  if (changed !== undefined) return { do: 'changed', movement: changed };
  if (line.near !== null) return { do: 'look', near: line.near };
  if (line.proposal === null) return null;
  return line.proposal.as === 'match' ? { do: 'match', proposal: line.proposal } : { do: 'record', proposal: line.proposal };
}

export interface RecordContext {
  /** El campo de la categoría, si el espacio lo tiene. */
  categoryId: Id | null;
  /** Lo que se cambió en la fila, por línea. `null`: sin categoría. */
  chosen: ReadonlyMap<Id, Id | null>;
  /** Hasta dónde está cerrado el libro. */
  closedThrough: IsoDate | null;
  today: IsoDate;
  /** El espacio lleva impuestos. */
  taxes: boolean;
}

type Closing = Pick<RecordContext, 'closedThrough' | 'today'>;
/** Cerrado hasta hoy: lo de esos días no tiene dónde anotarse sin ponerle una fecha que aún no ha llegado. */
export const shut = (line: Pick<StatementLineView, 'date'>, { closedThrough, today }: Closing): boolean => closedThrough !== null && line.date <= closedThrough && closedThrough >= today;
/** Con qué fecha se anota: la del banco o, si ese día ya está cerrado, el primero que no. */
export const dateOf = (line: Pick<StatementLineView, 'date'>, ctx: Closing): IsoDate =>
  ctx.closedThrough !== null && line.date <= ctx.closedThrough && !shut(line, ctx) ? addDays(ctx.closedThrough, 1) : line.date;

/** Los datos con que se anotaría, con la categoría elegida en la fila. */
export function valuesOf(line: StatementLineView, ctx: Pick<RecordContext, 'categoryId' | 'chosen'>): FieldValues {
  const values: FieldValues = line.proposal?.as === 'movement' ? { ...line.proposal.values } : {};
  const { categoryId, chosen } = ctx;
  const own = chosen.get(line.id);
  if (categoryId === null || own === undefined) return values;
  if (own === null) delete values[categoryId];
  else values[categoryId] = { type: 'list', optionId: own };
  return values;
}

export function categoryOf(line: StatementLineView, ctx: Pick<RecordContext, 'categoryId' | 'chosen'>): Id | null {
  const v = ctx.categoryId === null ? undefined : valuesOf(line, ctx)[ctx.categoryId];
  return v?.type === 'list' ? v.optionId : null;
}

/**
 * Lo que se manda para aceptar una línea: lo mismo que enseña su fila, dicho entero. Si el libro cambió entre medias, no
 * se anota otra cosa sin avisar. `as: 'movement'` la anota aparte aunque se propusiera otra cosa.
 */
export function itemOf(line: StatementLineView, ctx: RecordContext, own: Partial<StatementRecordItem> = {}): StatementRecordItem {
  const p = line.proposal;
  const date = dateOf(line, ctx);
  const common = { lineId: line.id, ...(date === line.date ? {} : { date }) };
  const as = own.as ?? (p === null || p.as === 'match' ? 'movement' : p.as);
  if (own.as === undefined && p?.as === 'schedule') return { ...common, as: 'schedule', scheduleId: p.scheduleId, dueDate: p.dueDate, ...own };
  if (own.as === undefined && p?.as === 'debt') return { ...common, as: 'debt', debtId: p.debtId, ...own };
  if (own.as === undefined && p?.as === 'transfer') return { ...common, as: 'transfer', otherAccountId: p.otherAccountId, description: p.description, ...own };
  if (as !== 'movement') return { ...common, ...own };
  const fill = p?.as === 'movement' ? p : null;
  return {
    ...common,
    as,
    ...(fill === null ? {} : { description: fill.description }),
    values: valuesOf(line, ctx),
    ...(ctx.taxes && fill !== null && fill.taxIds.length > 0 ? { taxes: fill.taxIds.map((taxId) => ({ taxId })) } : {}),
    ...own,
  };
}

/** Las que se pueden aceptar de una vez sin mirarlas: ya se hicieron antes, o encajan sin duda. */
export function clearLines(lines: readonly StatementLineView[], ctx: Pick<RecordContext, 'categoryId' | 'chosen'> & Closing): StatementLineView[] {
  return lines.filter((l) => {
    const offer = offerOf(l);
    if (offer === null || offer.do === 'look' || offer.do === 'changed') return false;
    const p = offer.proposal;
    if (p.as === 'match') return p.sure;
    if (shut(l, ctx)) return false;
    if (p.as === 'schedule') return p.sameAmount;
    // El abono de alguien baja lo que debe: ese se mira.
    if (p.as === 'debt') return false;
    return p.as === 'transfer' || categoryOf(l, ctx) !== null;
  });
}

/** Lo que la fila ofrece. De una pareja se dice cuál se vio: si ya no es esa, el núcleo lo dice en vez de anotar otra. */
export const offeredOf = (line: StatementLineView, ctx: RecordContext): StatementRecordItem =>
  line.proposal?.as === 'match' ? { lineId: line.id, as: 'match', transactionIds: line.proposal.transactionIds } : itemOf(line, ctx);
/** Lo mismo para todas en una sola llamada. */
export const itemsOf = (lines: readonly StatementLineView[], ctx: RecordContext): StatementRecordItem[] => lines.map((l) => offeredOf(l, ctx));

const newest = (a: StatementMovement, b: StatementMovement): number => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.seq - a.seq);

export interface BookRow {
  movement: StatementMovement;
  /** El banco lo pasó. */
  checked: boolean;
}

/**
 * Los movimientos del libro que se marcan con su casilla. A mano están todos; con archivo, los marcados de antes van
 * plegados aparte y solo se queda en su sitio lo que se marca aquí (`kept`): la fila no se va de debajo del dedo.
 */
export function bookRows(v: Pick<StatementView, 'lineCount' | 'missing' | 'marked'>, kept: ReadonlySet<Id>): BookRow[] {
  const here = v.marked.filter((m) => !m.voided && (byHand(v) || kept.has(m.id)));
  return [...v.missing.map((movement) => ({ movement, checked: false })), ...here.map((movement) => ({ movement, checked: true }))].sort((a, b) => newest(a.movement, b.movement));
}
/** Los marcados sin línea que no están en esa lista. */
export const setAside = (v: Pick<StatementView, 'lineCount' | 'marked'>, kept: ReadonlySet<Id>): StatementMovement[] =>
  byHand(v) ? [] : v.marked.filter((m) => !m.voided && !kept.has(m.id)).sort(newest);

/** Como quedará al marcar o quitar la marca, para verlo sin esperar. Las cifras las trae la respuesta. */
export function withMark(v: StatementView, id: Id, on: boolean): StatementView {
  const [from, to] = on ? (['missing', 'marked'] as const) : (['marked', 'missing'] as const);
  const movement = v[from].find((m) => m.id === id);
  return movement === undefined ? v : { ...v, [from]: v[from].filter((m) => m.id !== id), [to]: [...v[to], movement] };
}
/** Lo recién resuelto sale de la lista con la respuesta; su pareja se lee después. */
export const withSolved = (v: StatementView, lineIds: ReadonlySet<Id>, state: 'matched' | 'ignored'): StatementView => ({
  ...v,
  lines: v.lines.map((l) => (lineIds.has(l.id) ? { ...l, state, proposal: null, near: null } : l)),
});

/** El movimiento del libro del que habla la fila de una línea. */
export function aboutOf(line: StatementLineView): Id | undefined {
  const offer = offerOf(line);
  if (offer?.do === 'look') return offer.near.movementId;
  return offer?.do === 'match' ? offer.proposal.transactionIds[0] : undefined;
}

/** De qué está hecha la diferencia, sin lo que no dice nada que no se vea ya. */
export const partsOf = (v: Pick<StatementView, 'parts'>): DifferencePart[] => v.parts.filter((p) => p.code !== 'unmarked');

/**
 * El saldo inicial no coincide y lo libre de antes de la primera línea suma justo esa diferencia: eso es lo que falta por
 * marcar. `through`: el último día de «antes».
 */
export function olderThatOpens(v: Pick<StatementView, 'statement' | 'lines' | 'missing' | 'earlier' | 'parts'>): { count: number; through: IsoDate } | null {
  const gap = v.parts.find((p) => p.code === 'opening_gap')?.amountMinor;
  const start = v.statement.fromDate ?? v.lines.reduce<IsoDate | null>((a, l) => (a === null || l.date < a ? l.date : a), null);
  if (gap === undefined || start === null) return null;
  const older = v.missing.filter((m) => m.date < start);
  const count = older.length + (v.earlier?.count ?? 0);
  const minor = older.reduce((sum, m) => sum + m.amountMinor, v.earlier?.amountMinor ?? 0);
  return count > 0 && minor === gap ? { count, through: addDays(start, -1) } : null;
}

/** En una tarjeta el saldo es lo que se debe: se dice en positivo, como en su ficha. */
export const stated = (minor: Minor, card: boolean): { minor: Minor; owed: boolean } => (card && minor < 0 ? { minor: -minor, owed: true } : { minor, owed: false });
