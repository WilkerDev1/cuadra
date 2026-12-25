// La hoja de «Anotar varios»: filas de entrada, salida o transferencia, cada una con lo que la distingue. Lo que se repite
// (cuenta, fecha, lo que se quiera) se dice una vez para todas y la fila lo hereda mientras no diga otra cosa. Las filas
// guardan texto, como se escribió; aquí se interpreta. Puro.
import {
  autofill, parseQuickText, taxesOf, type AccountWithBalance, type CreateManyDraft, type Currency, type Field, type FieldOption, type FieldValue, type FieldValues, type FillContext, type Id, type IsoDate, type Minor,
  type QuickDoubt, type QuickDraft, type QuickKind, type QuickTextContext, type TaxInput,
} from '../../../core';
import { normalizeSearch } from '../../../core';
import { exprFromMinor, parseAmountText } from './amount';
import { isoToDmy, parseLooseDate } from './dates';
import { resolveDescription } from './entry';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION, fieldValue, isRowBlank, resolveChoice, resolveOption, type CellIssue, type EvalContext, type GridChoice, type GridRow } from './grid';
import { fitsKind, valueFits, type Reading } from './quick';

export const COL_KIND = 'kind';
/** La cuenta de la fila. En una transferencia, las dos: «Caja → Banco», o «→ Banco» si sale de la de todas. */
export const COL_ACCOUNT = 'account';

export type ListField = Field & { options: FieldOption[] };
type NamedAccount = Pick<AccountWithBalance, 'id' | 'name'>;

export interface SheetRow extends GridRow {
  /** Columnas que puso la costumbre: se notan y se quitan. */
  usual?: readonly string[];
  /** Campos cuya propuesta se quitó en esta fila: no vuelve. */
  declined?: readonly string[];
  /** El monto es una propuesta: no suma ni se guarda hasta que se confirma. */
  ask?: true;
  /** De qué renglón de qué texto salió: solo si de verdad se leyó de ahí. */
  line?: number;
  paper?: string;
  doubts?: readonly QuickDoubt[];
  /** Montos entre los que elegir. */
  amounts?: readonly Minor[];
  /** El recibo de esta fila. */
  photo?: string;
  /** Los impuestos que dijo la persona, o los de la fila que se repite. Sin ellos, se proponen los de siempre. */
  taxes?: readonly TaxInput[];
  /** La propuesta de una IA de la que salió. */
  proposal?: Id;
}

/** Lo que se dice una vez para todas. */
export interface Shared {
  accountId: Id;
  date: IsoDate;
  /** Por campo, como se escribiría en la celda. */
  values: Readonly<Record<Id, string>>;
}

export interface SheetContext extends EvalContext {
  accounts: readonly NamedAccount[];
  fields: readonly ListField[];
  shared: Shared;
  /** Para proponer impuestos; sin él (o en un espacio sin impuestos) no se propone ninguno. */
  taxes?: FillContext['taxes'];
  /** «Entrada», «Salida»: el concepto de una fila que solo lleva monto. */
  kindWord: (kind: QuickKind) => string;
  transferWord: (from: string, to: string) => string;
}

// ── La cuenta de una fila ────────────────────────────────────────────────────────────

const ARROW = '→';
export const routeText = (from: string, to: string): string => `${from === '' ? '' : `${from} `}${ARROW} ${to}`;

/** «Caja → Banco», «> Banco», «Banco» → qué cuentas nombra. `to` solo en una transferencia. */
export function splitRoute(text: string): { from: string; to: string | null } {
  const m = /^(.*?)(?:→|->|>)(.*)$/.exec(text);
  return m === null ? { from: text.trim(), to: null } : { from: (m[1] ?? '').trim(), to: (m[2] ?? '').trim() };
}

const asChoices = (accounts: readonly NamedAccount[]): GridChoice[] => accounts.map((a) => ({ id: a.id, label: a.name }));

// ── Leer una fila ────────────────────────────────────────────────────────────────────

/** Le falta algo por escribir. Lo demás es que lo escrito no vale. */
export const LACKS: ReadonlySet<CellIssue> = new Set(['amount_missing', 'required', 'to', 'description']);

export interface SheetResult {
  id: string;
  /** `ask`: solo falta confirmar el monto. `lacks`: le falta algo. `bad`: algo escrito no vale. */
  state: 'blank' | 'ok' | 'ask' | 'lacks' | 'bad';
  issues: ReadonlyArray<{ col: string; issue: CellIssue }>;
  kind: QuickKind;
  minor: Minor | null;
  accountId: Id;
  toId: Id | null;
  date: IsoDate;
  description: string;
  values: FieldValues;
  /** Los que se van a guardar: los dichos o los de siempre. Se ven en la fila, donde se quitan. */
  taxes?: readonly TaxInput[];
  /** Qué dice por su cuenta, que no sea lo de todas. */
  own: { date: boolean; account: boolean };
  /** Lista para guardar. */
  draft: CreateManyDraft | null;
  /** Por qué el libro no la admite (código del núcleo): lo dice la vista previa o lo que volvió al guardar. */
  refused?: string;
  /** El impuesto por transferencia que se anotará con ella, aparte del papel. */
  tax?: { amountMinor: Minor; rateBp: number };
}

const KINDS: ReadonlySet<string> = new Set(['income', 'expense', 'transfer']);

/** El campo con las opciones que valen para ese tipo: «Otros» puede ser una de entrada y otra de salida. */
export const narrow = (f: ListField, kind: QuickKind): ListField => (f.type !== 'list' ? f : { ...f, options: f.options.filter((o) => kind === 'transfer' || o.appliesTo === 'both' || (o.appliesTo === 'in') === (kind === 'income')) });

export function readRow(row: SheetRow, ctx: SheetContext): SheetResult {
  const { shared } = ctx;
  const cell = (key: string) => (row.cells[key] ?? '').trim();
  const choices = asChoices(ctx.accounts);
  const issues: Array<{ col: string; issue: CellIssue }> = [];
  const said = cell(COL_KIND);
  const route = splitRoute(cell(COL_ACCOUNT));
  const kind: QuickKind = route.to !== null ? 'transfer' : KINDS.has(said) ? (said as QuickKind) : 'expense';

  let accountId = shared.accountId;
  if (route.from !== '') {
    const from = resolveChoice(route.from, choices);
    if (from === undefined) issues.push({ col: COL_ACCOUNT, issue: 'account' });
    else accountId = from.id;
  }
  let toId: Id | null = null;
  if (kind === 'transfer') {
    const to = resolveChoice(route.to ?? '', choices);
    if (to === undefined) issues.push({ col: COL_ACCOUNT, issue: (route.to ?? '') === '' ? 'to' : 'account' });
    else if (to.id === accountId) issues.push({ col: COL_ACCOUNT, issue: 'same' });
    else toId = to.id;
  }

  let date = shared.date;
  if (cell(COL_DATE) !== '') {
    const own = parseLooseDate(cell(COL_DATE), ctx.today);
    if (own === null) issues.push({ col: COL_DATE, issue: 'date' });
    else date = own;
  }

  let minor: Minor | null = null;
  const amount = parseAmountText(cell(COL_AMOUNT), ctx.locale, ctx.minorDigits);
  if (amount.status === 'empty') issues.push({ col: COL_AMOUNT, issue: 'amount_missing' });
  else if (amount.status === 'invalid' || amount.minor <= 0) issues.push({ col: COL_AMOUNT, issue: 'amount' });
  else minor = amount.minor;

  const values: FieldValues = {};
  const here = kind === 'transfer' ? [] : ctx.fields.filter((f) => fitsKind(f, kind));
  for (const f of ctx.fields) {
    const own = cell(f.id);
    const applies = here.includes(f);
    if (!applies) {
      // Un dato que no vale para el tipo de la fila se señala: callarlo sería perderlo sin decirlo.
      if (own !== '' && f.active) issues.push({ col: f.id, issue: 'applies' });
      continue;
    }
    const fit = narrow(f, kind);
    const v = fieldValue(fit, own === '' ? (shared.values[f.id] ?? '') : own, ctx);
    if (v === 'bad') {
      // Lo de todas que no vale para esta fila (la categoría de las ventas en un gasto) se deja fuera sin más.
      if (own !== '') issues.push({ col: f.id, issue: f.type === 'list' ? (fieldValue(f, own, ctx) === 'bad' ? 'option' : 'applies') : f.type === 'bool' ? 'bool' : f.type === 'date' ? 'date' : 'number' });
    } else if (v !== undefined) values[f.id] = v;
    else if (f.type !== 'bool' && ctx.required?.includes(f.id) === true) issues.push({ col: f.id, issue: 'required' });
  }

  const name = (id: Id | null) => ctx.accounts.find((a) => a.id === id)?.name ?? '';
  const description = kind === 'transfer' ? cell(COL_DESCRIPTION) || ctx.transferWord(name(accountId), name(toId)) : resolveDescription(cell(COL_DESCRIPTION), values, here, ctx.kindWord(kind));
  const blank = isBlank(row);
  const state = blank ? 'blank' : issues.some((i) => !LACKS.has(i.issue)) ? 'bad' : issues.length > 0 ? 'lacks' : row.ask === true ? 'ask' : 'ok';
  const common = { amountMinor: minor ?? 0, date, description };
  const usualTaxes = kind === 'transfer' || blank || row.taxes !== undefined ? [] : taxesOf({ fields: ctx.fields, ...(ctx.taxes === undefined ? {} : { taxes: ctx.taxes }) }, kind, date, values);
  const taxes = kind === 'transfer' ? undefined : (row.taxes ?? (usualTaxes.length === 0 ? undefined : usualTaxes.map((taxId) => ({ taxId }))));
  const draft: CreateManyDraft | null =
    state !== 'ok' || minor === null
      ? null
      : kind === 'transfer'
        ? { kind, fromAccountId: accountId, toAccountId: toId!, ...common }
        : { kind, accountId, ...common, ...(Object.keys(values).length === 0 ? {} : { values }), ...(taxes === undefined ? {} : { taxes }) };
  return {
    id: row.id, state, issues: blank ? [] : issues, kind, minor, accountId, toId, date, description, values, draft, ...(taxes === undefined ? {} : { taxes }),
    own: { date: date !== shared.date, account: accountId !== shared.accountId },
  };
}

/** Sin nada escrito. El tipo solo no cuenta: lo lleva puesto la fila en la que se va a escribir. */
export const isBlank = (row: SheetRow): boolean => isRowBlank({ id: row.id, cells: { ...row.cells, [COL_KIND]: '' } }) && row.photo === undefined;

// ── De una frase a sus celdas ────────────────────────────────────────────────────────

export interface LineContext {
  today: IsoDate;
  currency: Currency;
  accounts: QuickTextContext['accounts'];
  fields: readonly ListField[];
  fill: FillContext | undefined;
  /** La cuenta de todas. */
  accountId: Id;
  /** Lo dicho para todas, por campo: la costumbre no lo pisa. */
  shared?: Readonly<Record<Id, string>>;
  /** El tipo que está elegido, para lo que la frase no dice. */
  kind: QuickKind;
  /** Lo acaba de elegir la persona: manda sobre la costumbre y sobre lo que suele querer decir la palabra. */
  kindSaid?: boolean;
  /** El monto como se escribe aquí: «4,600.00». */
  money: (minor: Minor) => string;
  yes: string;
  no: string;
}

export const cellOf = (f: ListField, value: FieldValue, yes: string, no: string): string => {
  switch (value.type) {
    case 'list':
      return f.options.find((o) => o.id === value.optionId)?.label ?? '';
    case 'bool':
      return value.value ? yes : no;
    case 'date':
      return isoToDmy(value.value);
    default:
      return String(value.value);
  }
};

type Cells = Pick<SheetRow, 'cells' | 'check' | 'usual' | 'doubts' | 'amounts'>;

const quickContext = (ctx: LineContext): QuickTextContext => ({
  today: ctx.today, currency: ctx.currency, accounts: ctx.accounts, fields: ctx.fields,
  suggestions: (ctx.fill?.habits ?? []) as QuickTextContext['suggestions'],
});

/** Un depósito desde la caja va a la cuenta que nombra: «depósito 12000 a banco». */
const DEPOSIT = /^(depos|al? )/;

export function cellsOf(d: QuickDraft, ctx: LineContext): Cells {
  const cells: Record<string, string> = {};
  const check: string[] = [];
  const usual: string[] = [];
  const nameOf = (id: Id | undefined) => ctx.accounts.find((a) => a.id === id)?.name ?? '';
  const put = (key: string, u: { confidence: string; source: string } | null, text: () => string) => {
    if (u === null) return;
    cells[key] = text();
    if (u.source === 'history') usual.push(key);
    else if (u.confidence === 'low') check.push(key);
  };
  const named = d.accountId?.source === 'text' ? d.accountId.value : undefined;
  let kind: QuickKind = d.kind === null || (ctx.kindSaid === true && d.kind.value !== 'transfer') ? ctx.kind : d.kind.value;
  if (d.kind === null && named !== undefined && named !== ctx.accountId && DEPOSIT.test(normalizeSearch(d.description?.value ?? ''))) kind = 'transfer';
  cells[COL_KIND] = kind;
  if (kind === 'transfer') {
    const pair = d.toAccountId !== null ? { from: named, to: d.toAccountId.value } : { from: undefined, to: named };
    if (pair.to !== undefined) cells[COL_ACCOUNT] = routeText(pair.from === undefined || pair.from === ctx.accountId ? '' : nameOf(pair.from), nameOf(pair.to));
  } else if (named !== undefined && named !== ctx.accountId) cells[COL_ACCOUNT] = nameOf(named);
  put(COL_DATE, d.date, () => isoToDmy(d.date!.value));
  put(COL_DESCRIPTION, d.description, () => d.description!.value);
  put(COL_AMOUNT, d.amountMinor, () => ctx.money(d.amountMinor!.value));
  if (kind !== 'transfer')
    for (const f of ctx.fields) {
      const v = d.values[f.id];
      if (v === undefined || (v.source === 'history' && (ctx.shared?.[f.id] ?? '') !== '')) continue;
      if (valueFits(ctx.fields, f.id, v.value, kind)) put(f.id, v, () => cellOf(f, v.value, ctx.yes, ctx.no));
    }
  return {
    cells,
    ...(check.length === 0 ? {} : { check }),
    ...(usual.length === 0 ? {} : { usual }),
    ...(d.doubts.length === 0 ? {} : { doubts: d.doubts }),
    ...(d.amountOptions.length === 0 ? {} : { amounts: [...new Set(d.amountOptions.map((o) => o.minor))] }),
  };
}

/** «pan 100, leche 200»: varias cosas en un renglón, si cada una trae su nombre y su monto. */
function pieces(text: string): string[] {
  const parts = text.split(/;|,\s+/).map((p) => p.trim());
  return parts.length > 1 && parts.every((p) => /\d/.test(p) && /\p{L}{2}/u.test(p)) ? parts : [text];
}

/** Lo que dice un renglón escrito a mano: «hielo 350», «+ventas 8450», «pan 100, leche 200». Vacío: no dice nada. */
export function readLine(text: string, ctx: LineContext): Cells[] {
  return pieces(text.trim()).flatMap((piece): Cells[] => {
    const signed = /^([+\-−])\s*(?=\D)/.exec(piece);
    const body = signed === null ? piece : piece.slice(signed[0].length);
    const own: LineContext = signed === null ? ctx : { ...ctx, kind: signed[1] === '+' ? 'income' : 'expense', kindSaid: true };
    const result = parseQuickText(body, quickContext(own));
    return result.drafts.map((d) => cellsOf(d, own));
  });
}

/** Las filas de un texto pegado, cada una con el renglón del que salió. */
export function rowsOf(reading: Reading, ctx: LineContext, makeId: () => string, paper?: string, drafts: readonly QuickDraft[] = reading.result.drafts): SheetRow[] {
  const { text } = reading.result;
  return drafts.map((d) => {
    const cells = cellsOf(d, ctx);
    // En una lista ajena, lo que no dice si entra o sale se pone como las demás, pero se avisa.
    const check = d.kind === null && cells.cells[COL_KIND] !== 'transfer' ? { check: [...(cells.check ?? []), COL_KIND] } : {};
    return { id: makeId(), ...cells, ...check, line: text.slice(0, d.span.start).split('\n').length - 1, ...(paper === undefined ? {} : { paper }) };
  });
}

/** Lo que un texto dice de todo él y no es una fila: lo que suma («Total 7,500») y su título con la fecha («Cierre 23 dic»). */
export function aboutAll(reading: Reading, ctx: Pick<SheetContext, 'locale' | 'minorDigits'>): { totalMinor: Minor | null; date: IsoDate | null; drafts: QuickDraft[] } {
  const { text, drafts, ignored } = reading.result;
  const totals = ignored.filter((i) => i.reason === 'total').flatMap(({ span }): Minor[] => {
    const figure = /\d[\d.,]*(?=\D*$)/.exec(text.slice(span.start, span.end))?.[0];
    const r = parseAmountText(figure ?? '', ctx.locale, ctx.minorDigits);
    return r.status === 'ok' && r.minor > 0 ? [r.minor] : [];
  });
  const [first, ...rest] = drafts;
  const title = first !== undefined && first.amountMinor === null && first.date?.source === 'text' && rest.length > 1 && rest.every((d) => d.amountMinor !== null);
  return {
    // Con dos totales no se adivina cuál es el del papel.
    totalMinor: totals.length === 1 ? totals[0]! : null,
    date: title && rest.every((d) => d.date === null || d.date.source !== 'text') ? first.date!.value : null,
    drafts: title ? rest : [...drafts],
  };
}

/**
 * Lo escrito en el concepto, puesto cada cosa en su celda. Lo que la fila ya tenía dicho no se toca; lo que había puesto
 * la costumbre sigue al concepto, salvo lo que la persona quitó.
 */
export function spread(row: SheetRow, ctx: LineContext): SheetRow {
  const typed = row.cells[COL_DESCRIPTION] ?? '';
  if (typed.trim() === '') return row;
  const kind = row.cells[COL_KIND];
  const read = readLine(typed, { ...ctx, ...(KINDS.has(kind ?? '') ? { kind: kind as QuickKind } : {}) })[0];
  if (read === undefined) return row;
  const { usual: before, ...kept } = row;
  const cells: Record<string, string> = { ...row.cells };
  for (const key of before ?? []) delete cells[key];
  const own = { ...cells };
  const free = (key: string) => key === COL_DESCRIPTION || key === COL_KIND || ((own[key] ?? '').trim() === '' && row.declined?.includes(key) !== true);
  for (const [key, value] of Object.entries(read.cells)) if (free(key)) cells[key] = value;
  // Con el monto ya puesto, el número del concepto es suyo: «Factura 1234».
  if (!free(COL_AMOUNT)) cells[COL_DESCRIPTION] = typed.trim();
  const { usual, check, amounts, doubts } = read;
  return {
    ...kept, cells,
    ...(usual === undefined ? {} : { usual: usual.filter(free) }),
    ...(check === undefined ? {} : { check: check.filter(free) }),
    ...(amounts === undefined || !free(COL_AMOUNT) ? {} : { amounts }),
    ...(doubts === undefined ? {} : { doubts }),
  };
}

/** A una fila que llega de una tabla, lo habitual con su concepto en lo que no trae: lo mismo que al traer el archivo. */
export function usualFor(row: SheetRow, ctx: LineContext): SheetRow {
  const kind = row.cells[COL_KIND];
  const concept = (row.cells[COL_DESCRIPTION] ?? '').trim();
  if (ctx.fill === undefined || concept === '' || (kind !== 'income' && kind !== 'expense')) return row;
  const said = Object.fromEntries(ctx.fields.flatMap((f) => {
    const option = f.type === 'list' ? resolveOption(row.cells[f.id] ?? '', f.options) : undefined;
    return option === undefined ? [] : [[f.id, { type: 'list' as const, optionId: option.id }]];
  }));
  const fill = autofill({ kind, accountId: ctx.accountId, amountMinor: null, date: null, description: concept, values: said }, ctx.fill);
  const cells: Record<string, string> = { ...row.cells };
  const usual = [...(row.usual ?? [])];
  for (const f of ctx.fields) {
    const v = fill.values[f.id];
    if (v === undefined || v.source === 'said' || (cells[f.id] ?? '').trim() !== '' || (ctx.shared?.[f.id] ?? '') !== '' || row.declined?.includes(f.id) === true) continue;
    cells[f.id] = cellOf(f, v.value, ctx.yes, ctx.no);
    usual.push(f.id);
  }
  return usual.length === 0 ? row : { ...row, cells, usual };
}

/** Un dato que varias filas llevan igual (el método de pago): se dice una vez y no en cada una. */
export interface Common {
  fieldId: Id;
  text: string;
  rowIds: string[];
}

/** Lo que la costumbre repite en dos o más filas sin que otra diga algo distinto. La categoría y la persona distinguen: van en su fila. */
export function commonOf(rows: readonly SheetRow[], fields: readonly ListField[]): Common[] {
  return fields.flatMap((f): Common[] => {
    if (f.role === 'category' || f.role === 'contact') return [];
    const with_ = rows.filter((r) => (r.cells[f.id] ?? '').trim() !== '');
    const text = with_[0]?.cells[f.id] ?? '';
    return with_.length < 2 || with_.some((r) => r.cells[f.id] !== text) ? [] : [{ fieldId: f.id, text, rowIds: with_.map((r) => r.id) }];
  });
}

// ── Cambiar ──────────────────────────────────────────────────────────────────────────

/** Lo que no es un campo del libro: vaciarlo no es rechazar una propuesta. */
const OWN_COLUMNS: ReadonlySet<string> = new Set([COL_KIND, COL_ACCOUNT, COL_AMOUNT, COL_DATE, COL_DESCRIPTION]);

/** Escribe una celda. Lo que era costumbre, dudoso o propuesta deja de serlo: ahora lo dice la persona. */
export function writeCell(row: SheetRow, key: string, value: string): SheetRow {
  const { usual, check, ask, declined, ...rest } = row;
  const without = (list: readonly string[] | undefined) => list?.filter((k) => k !== key) ?? [];
  const [u, c] = [without(usual), without(check)];
  // Vaciar un dato es decir que no: lo habitual no lo vuelve a poner en esta fila.
  const gone = value === '' && (row.cells[key] ?? '') !== '' && !OWN_COLUMNS.has(key) ? [...without(declined), key] : declined;
  return {
    ...rest, cells: { ...row.cells, [key]: value },
    ...(gone === undefined ? {} : { declined: gone }),
    ...(u.length === 0 ? {} : { usual: u }),
    ...(c.length === 0 ? {} : { check: c }),
    ...(ask === true && key !== COL_AMOUNT ? { ask } : {}),
  };
}

/** Cambia el tipo. Lo que no vale para el nuevo se quita: una categoría de gasto no sirve en una venta. */
export function writeKind(row: SheetRow, kind: QuickKind, fields: readonly ListField[], ctx: EvalContext): SheetRow {
  const cells: Record<string, string> = { ...row.cells, [COL_KIND]: kind };
  const { to } = splitRoute(cells[COL_ACCOUNT] ?? '');
  if (kind === 'transfer' && to === null) cells[COL_ACCOUNT] = '';
  if (kind !== 'transfer' && to !== null) cells[COL_ACCOUNT] = splitRoute(cells[COL_ACCOUNT] ?? '').from;
  for (const f of fields) {
    if ((cells[f.id] ?? '') === '') continue;
    if (kind === 'transfer' || !fitsKind(f, kind) || fieldValue(narrow(f, kind), cells[f.id]!, ctx) === 'bad') delete cells[f.id];
  }
  // Los impuestos eran de la otra clase.
  const { check: _, taxes: __, ...said } = row;
  const check = row.check?.filter((k) => k !== COL_KIND) ?? [];
  return { ...said, cells, ...(check.length === 0 ? {} : { check }) };
}

/** El texto del monto tal como queda al salir de la celda: «4600» → «4,600.00». Lo que no se entiende, igual. */
export function tidyAmount(text: string, locale: string, minorDigits: number, money: (minor: Minor) => string): string {
  const r = parseAmountText(text, locale, minorDigits);
  return r.status === 'ok' && r.minor > 0 ? money(r.minor) : text.trim();
}

/** Lo que suma el teclado propio (`1500+350`) para retomarlo. */
export const amountExpr = (text: string, locale: string, minorDigits: number): string => {
  const r = parseAmountText(text, locale, minorDigits);
  return r.status === 'ok' ? (r.hasOps ? r.expr : exprFromMinor(r.minor, minorDigits)) : '';
};
