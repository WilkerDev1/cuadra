// Revisión de varias filas leídas de un texto. Reutiliza la tabla de captura con tres columnas más (Tipo, Cuenta y,
// si hay transferencias, Hacia), porque aquí cada fila puede ser de un tipo y una cuenta distintos. Lo dudoso llega
// vacío o señalado y una fila con algo pendiente no se guarda.
import { paperSum, type Account, type BatchRow, type CreateManyDraft, type Field, type FieldValue, type Id, type IsoDate, type Minor, type QuickDraft, type QuickDoubt, type QuickKind, type QuickTextResult } from '../../../core';
import { exprFromMinor } from './amount';
import { isoToDmy } from './dates';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION, evaluateRow, isRowBlank, optionLabel, resolveChoice, resolveOption, type EvalContext, type GridChoice, type GridColumn, type GridRow, type RowResult } from './grid';
import { fitsKind, valueFits, type Reading } from './quick';

export const COL_KIND = 'kind';
export const COL_ACCOUNT = 'account';
export const COL_TO = 'to';

export interface ReviewRow extends GridRow {
  /** Lo que se leyó para esta fila, tal cual. */
  source?: string;
  doubts?: readonly QuickDoubt[];
  /** Montos entre los que elegir. */
  amounts?: readonly Minor[];
}

export interface ReviewDefaults {
  /** Para las filas cuyo texto no dice si entra o sale. Vacío hasta que la persona lo elige. */
  kind: 'income' | 'expense' | null;
  accountId: Id;
  date: IsoDate;
}

type NamedAccount = Pick<Account, 'id' | 'name'>;

export interface ReviewLabels {
  date: string;
  kind: string;
  description: string;
  account: string;
  to: string;
  amount: string;
  kinds: Record<QuickKind, string>;
}

export const kindChoices = (labels: ReviewLabels): GridChoice[] => (['income', 'expense', 'transfer'] as const).map((id) => ({ id, label: labels.kinds[id] }));

export function reviewColumns(fields: readonly Field[], accounts: readonly NamedAccount[], labels: ReviewLabels, defaults: ReviewDefaults, withTransfers: boolean): GridColumn[] {
  const choices = accounts.map((a) => ({ id: a.id, label: a.name }));
  const account = accounts.find((a) => a.id === defaults.accountId)?.name;
  return [
    { key: COL_DATE, kind: 'date', label: labels.date },
    { key: COL_KIND, kind: 'choice', label: labels.kind, choices: kindChoices(labels), ...(defaults.kind === null ? {} : { placeholder: labels.kinds[defaults.kind] }) },
    { key: COL_DESCRIPTION, kind: 'description', label: labels.description },
    { key: COL_ACCOUNT, kind: 'choice', label: labels.account, choices, ...(account === undefined ? {} : { placeholder: account }) },
    ...(withTransfers ? [{ key: COL_TO, kind: 'choice' as const, label: labels.to, choices }] : []),
    ...fields.filter((f) => f.active).map((f): GridColumn => ({ key: f.id, kind: 'field', label: f.label, field: f })),
    { key: COL_AMOUNT, kind: 'amount', label: labels.amount },
  ];
}

/** Valor de un campo como lo escribiría la persona en la celda. */
export function cellText(field: Field, value: FieldValue, yes: string, no: string): string {
  switch (value.type) {
    case 'list':
      return optionLabel(field, value.optionId);
    case 'bool':
      return value.value ? yes : no;
    case 'date':
      return isoToDmy(value.value);
    default:
      return String(value.value);
  }
}

export interface RowsContext {
  accounts: readonly NamedAccount[];
  labels: ReviewLabels;
  minorDigits: number;
  /** Texto del monto como se escribe en esta región. */
  formatAmount: (expr: string) => string;
  yes: string;
  no: string;
}

export function reviewRow(id: string, text: string, d: QuickDraft, fields: readonly Field[], ctx: RowsContext): ReviewRow {
  const cells: Record<string, string> = {};
  const check: string[] = [];
  const put = (key: string, u: { confidence: string } | null, value: () => string) => {
    if (u === null) return;
    cells[key] = value();
    if (u.confidence === 'low') check.push(key);
  };
  const nameOf = (accountId: Id) => ctx.accounts.find((a) => a.id === accountId)?.name ?? '';
  put(COL_DATE, d.date, () => isoToDmy(d.date!.value));
  put(COL_KIND, d.kind, () => ctx.labels.kinds[d.kind!.value]);
  put(COL_DESCRIPTION, d.description, () => d.description!.value);
  put(COL_ACCOUNT, d.accountId, () => nameOf(d.accountId!.value));
  put(COL_TO, d.toAccountId, () => nameOf(d.toAccountId!.value));
  put(COL_AMOUNT, d.amountMinor, () => ctx.formatAmount(exprFromMinor(d.amountMinor!.value, ctx.minorDigits)));
  for (const f of fields) {
    const v = d.values[f.id];
    if (v === undefined || (d.kind !== null && !valueFits(fields, f.id, v.value, d.kind.value))) continue;
    put(f.id, v, () => cellText(f, v.value, ctx.yes, ctx.no));
  }
  return {
    id,
    cells,
    source: text.slice(d.span.start, d.span.end).trim(),
    ...(check.length === 0 ? {} : { check }),
    ...(d.doubts.length === 0 ? {} : { doubts: d.doubts }),
    ...(d.amountOptions.length === 0 ? {} : { amounts: [...new Set(d.amountOptions.map((o) => o.minor))] }),
  };
}

export function reviewRows(reading: Reading, ctx: RowsContext, makeId: () => string): ReviewRow[] {
  return reading.result.drafts.map((d) => reviewRow(makeId(), reading.result.text, d, reading.fields, ctx));
}

export interface ReviewContext extends EvalContext {
  defaults: ReviewDefaults;
  transferDescription: (from: string, to: string) => string;
}

/** Lo que puede salir de un texto: nunca un saldo inicial. */
export type ReviewDraft = Exclude<CreateManyDraft, { kind: 'opening' }>;

export interface ReviewResult extends RowResult {
  kind: QuickKind | null;
  draft: ReviewDraft | null;
}

export interface ReviewSummary {
  results: ReviewResult[];
  inMinor: Minor;
  outMinor: Minor;
  validCount: number;
  errorCount: number;
}

export function evaluateReviewRow(row: GridRow, index: number, columns: readonly GridColumn[], ctx: ReviewContext): ReviewResult {
  if (isRowBlank(row)) return { index, blank: true, capture: null, minor: null, issues: [], kind: null, draft: null };
  const cell = (key: string) => (row.cells[key] ?? '').trim();
  const choicesOf = (key: string) => columns.find((c) => c.key === key)?.choices ?? [];
  const issues: RowResult['issues'] = [];

  const kindText = cell(COL_KIND);
  const kind = kindText === '' ? ctx.defaults.kind : ((resolveChoice(kindText, choicesOf(COL_KIND))?.id as QuickKind | undefined) ?? null);
  if (kind === null) issues.push({ col: COL_KIND, issue: kindText === '' ? 'kind' : 'option' });

  const accounts = choicesOf(COL_ACCOUNT);
  const accountText = cell(COL_ACCOUNT);
  const account = accountText === '' ? accounts.find((a) => a.id === ctx.defaults.accountId) : resolveChoice(accountText, accounts);
  if (account === undefined) issues.push({ col: COL_ACCOUNT, issue: 'account' });

  const toText = cell(COL_TO);
  const to = resolveChoice(toText, accounts);
  if (kind === 'transfer') {
    if (to === undefined) issues.push({ col: COL_TO, issue: toText === '' ? 'to' : 'account' });
    else if (to.id === account?.id) issues.push({ col: COL_TO, issue: 'same' });
  } else if (kind !== null && toText !== '') issues.push({ col: COL_TO, issue: 'applies' });

  // Un valor que no vale para el tipo de la fila se señala; callarlo sería perderlo sin decirlo.
  const cells: Record<string, string> = { ...row.cells };
  const fields = columns.flatMap((c) => (c.field === undefined ? [] : [c.field]));
  for (const f of fields) {
    const text = cell(f.id);
    if (text === '' || kind === null) continue;
    const option = f.type === 'list' ? resolveOption(text, f.options) : undefined;
    const value: FieldValue = option === undefined ? { type: 'text', value: text } : { type: 'list', optionId: option.id };
    if (kind !== 'transfer' && (valueFits(fields, f.id, value, kind) || (f.type === 'list' && option === undefined))) continue;
    issues.push({ col: f.id, issue: 'applies' });
    delete cells[f.id];
  }
  if (kind === 'transfer' && cell(COL_DESCRIPTION) === '') cells[COL_DESCRIPTION] = ctx.transferDescription(account?.label ?? '', to?.label ?? '');

  // Lo que el espacio exige se pide solo donde aplica: no a una transferencia ni a un campo del otro tipo.
  const required = (ctx.required ?? []).filter((id) => kind !== null && kind !== 'transfer' && fields.some((f) => f.id === id && fitsKind(f, kind)));
  const base = evaluateRow({ id: row.id, cells }, index, columns, { ...ctx, required });
  const order = new Map(columns.map((c, i) => [c.key, i]));
  const all = [...issues, ...base.issues].sort((a, b) => (order.get(a.col) ?? 0) - (order.get(b.col) ?? 0));
  const c = base.capture;
  if (all.length > 0 || c === null || base.minor === null || kind === null || account === undefined) return { ...base, capture: null, issues: all, kind, draft: null };
  const common = { amountMinor: base.minor, date: c.date ?? ctx.defaults.date, description: c.description };
  const draft: ReviewDraft =
    kind === 'transfer'
      ? { kind, fromAccountId: account.id, toAccountId: to!.id, ...common }
      : { kind, accountId: account.id, ...common, ...(c.values === undefined ? {} : { values: c.values }) };
  return { ...base, issues: [], kind, draft };
}

export function evaluateReview(rows: readonly GridRow[], columns: readonly GridColumn[], ctx: ReviewContext): ReviewSummary {
  const results = rows.map((r, i) => evaluateReviewRow(r, i, columns, ctx));
  const drafts = results.flatMap((r) => (r.draft === null ? [] : [r.draft]));
  // La misma cuenta con la que el lote dirá lo que suma, ya guardado.
  const items = drafts.map((d) =>
    d.kind === 'transfer'
      ? { kind: d.kind, fromAccountId: d.fromAccountId, toAccountId: d.toAccountId, amountMinor: d.amountMinor }
      : { kind: d.kind, accountId: d.accountId, amountMinor: d.amountMinor },
  );
  const { inMinor, outMinor } = paperSum(items, reviewAccount(drafts), 'net');
  return { results, inMinor, outMinor, validCount: drafts.length, errorCount: results.filter((r) => !r.blank).length - drafts.length };
}

/** La cuenta del lote de una revisión: la de todas las filas, o ninguna si hay varias o alguna transferencia. */
export function reviewAccount(drafts: readonly ReviewDraft[]): Id | null {
  const used = new Set(drafts.map((d) => (d.kind === 'transfer' ? null : d.accountId)));
  return used.size === 1 ? [...used][0]! : null;
}

/** La fila de lote que es un borrador ya revisado. */
export function batchRowOf(d: ReviewDraft): BatchRow {
  const common = { amount: d.amountMinor, date: d.date, ...(d.description === undefined ? {} : { description: d.description }) };
  return d.kind === 'transfer'
    ? { ...common, kind: 'transfer', accountId: d.fromAccountId, toAccountId: d.toAccountId }
    : { ...common, kind: d.kind, accountId: d.accountId, ...(d.values === undefined ? {} : { values: d.values }) };
}

/** Cuántos renglones del texto se dejaron fuera por ser un total o una operación rechazada. */
export function leftOut(result: QuickTextResult): { totals: number; declined: number } {
  const n = (reason: string) => result.ignored.filter((i) => i.reason === reason).length;
  return { totals: n('total'), declined: n('declined') };
}
