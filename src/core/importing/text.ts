// Un texto pegado: una tabla copiada de una hoja, o renglones escritos a mano o sacados de una conversación.

import type { Pace } from '../pace';
import { parseQuickText, QUICK_TEXT_MAX_ENTRIES, QUICK_TEXT_MAX_LENGTH, type QuickAbove, type QuickDraft } from '../quicktext';
import { headerKind, isBlank, isWrittenDate, normHeader, type RawTable } from '../tabular/cells';
import { csvRows, parseCsvText } from '../tabular/csv';
import { normalizeSearch } from '../text';
import type { Account, Field, FieldValues } from '../types';
import { directionOf } from './direction';
import { isBalanceLabel } from '../statements/words';
import { finishRow, OPENING_RE, type ReadingContext, type ReadRows } from './table';
import type { ImportIssue, ImportPreviewRow } from './types';

/** Una tabla pegada (columnas con tabulador, punto y coma o coma), o null si son renglones sueltos. */
export function pastedTable(text: string): RawTable | null {
  const { rows, delimiter } = csvRows(text);
  const filled = rows.filter((r) => r.some((c) => !isBlank(c)));
  if (filled.length < 2) return null;
  const widths = filled.map((r) => r.filter((c) => !isBlank(c)).length);
  const least = delimiter === ',' ? 3 : 2;
  const wide = widths.filter((w) => w >= least).length;
  // Una coma también separa frases: solo cuenta si todas las filas parten igual.
  const even = delimiter !== ',' || new Set(filled.map((r) => r.length)).size === 1;
  if (!even || wide * 10 < filled.length * 6) return null;
  const table = parseCsvText(text);
  // «Pan 50 / Leche 80» no trae cabecera: su primer renglón no puede perderse como si lo fuera.
  const headless = table.headerRowIndex !== null && table.headers.every((h) => headerKind(normHeader(h)) === 'unknown') && !table.rows.some((r) => r.some(isWrittenDate));
  return headless ? null : table;
}

/** Trozos que el lector acepta, cortados entre renglones. */
function chunksOf(text: string): string[] {
  const out: string[] = [];
  let lines: string[] = [];
  let size = 0;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (lines.length > 0 && (size + line.length + 1 > QUICK_TEXT_MAX_LENGTH || lines.length >= QUICK_TEXT_MAX_ENTRIES)) {
      out.push(lines.join('\n'));
      [lines, size] = [[], 0];
    }
    lines.push(line.slice(0, QUICK_TEXT_MAX_LENGTH - 1));
    size += line.length + 1;
  }
  if (lines.length > 0) out.push(lines.join('\n'));
  return out;
}

export async function readPasted(text: string, accounts: readonly Account[], ctx: ReadingContext, pace: Pace): Promise<ReadRows> {
  const rows: ImportPreviewRow[] = [];
  const chunks = chunksOf(text);
  let above: QuickAbove | undefined;
  for (const [i, chunk] of chunks.entries()) {
    const read = parseQuickText(chunk, { today: ctx.today, currency: ctx.currency, accounts, fields: ctx.fields, suggestions: ctx.fill.habits, ...(above === undefined ? {} : { above }) });
    above = read.above;
    const lines = [...read.drafts.map((d) => ({ at: d.span.start, d })), ...read.ignored.filter((x) => x.reason !== 'noise').map((x) => ({ at: x.span.start, d: null, span: x.span }))].sort((a, b) => a.at - b.at);
    for (const line of lines) {
      const span = line.d?.span ?? (line as { span: { start: number; end: number } }).span;
      const base: ImportPreviewRow = {
        index: rows.length, status: 'ignored', skipByDefault: true, draft: null, opening: null, transfer: null, issues: ['total_row'], pendingOptions: [], duplicateOf: null, filled: null, match: null,
        raw: [read.text.slice(span.start, span.end)],
      };
      rows.push(line.d === null ? base : draftRow(base, line.d, read.text, ctx));
    }
    await pace('read', i + 1, chunks.length);
  }
  return { rows, newOptions: [], unknownAccounts: [], statedTotals: [], resolved: { dateFormat: 'dd/MM/yyyy', amountLocale: 'es-DO' }, parts: new Map(), openings: new Set() };
}

/** ¿Se escribió la categoría con su nombre delante («categoría: …»)? Entonces es lo que la persona dijo. */
function labelled(text: string, d: QuickDraft, category: Field): boolean {
  const at = d.values[category.id]?.spans[0]?.start;
  if (at === undefined) return false;
  const before = normalizeSearch(text.slice(d.span.start, at));
  return ['categoria', normalizeSearch(category.label)].some((name) => new RegExp(`(?<![a-z])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ?: ?[^,;|]*$`).test(before));
}

function draftRow(base: ImportPreviewRow, d: QuickDraft, text: string, ctx: ReadingContext): ImportPreviewRow {
  const issues = new Set<ImportIssue>();
  if (d.amountMinor === null) issues.add(d.doubts.includes('foreign_currency') ? 'foreign_currency' : 'amount_empty');
  if (d.date === null) issues.add('date_assumed');
  const category = ctx.fields.find((f) => f.role === 'category');
  const stated = category !== undefined && labelled(text, d, category);
  // Lo dicho con todas las letras. Lo que solo suena a algo lo propone el motor, igual que en los demás sitios.
  const values: FieldValues = Object.fromEntries(
    Object.entries(d.values).filter(([id, v]) => v.source === 'text' && (v.confidence === 'high' || (v.confidence === 'medium' && (id !== category?.id || stated)))).map(([id, v]) => [id, v.value]),
  );
  // La cuenta elegida al importar manda sobre la costumbre; solo la pisa una escrita en el renglón.
  const from = d.accountId?.source === 'text' ? d.accountId.value : ctx.accountId;
  // Sin concepto vale la categoría que se dijo o, si no hay, el renglón tal cual.
  const said = category === undefined ? undefined : d.values[category.id]?.value;
  const label = said?.type === 'list' ? category?.options.find((o) => o.id === said.optionId)?.label : undefined;
  const description = d.description?.value ?? label ?? base.raw[0]!.replace(/\s+/g, ' ').slice(0, 80);
  // Un saldo final o disponible no es un movimiento: se queda como total. Con su verbo («pagué 300 del saldo final») sí lo es.
  if (d.kind?.source !== 'text' && isBalanceLabel(description)) return base;
  let kind = d.kind?.value ?? null;
  // Con otras cifras, lo de la otra vez solo se propone (regla 13).
  let sure = d.kind?.source !== 'history' || d.kind.confidence !== 'low';
  if (OPENING_RE.test(normalizeSearch(description))) {
    const negative = (d.kind?.source === 'text' && kind === 'expense') || /\(\s*(?:(?:rd|us)?\$)?\s*\d[\d.,]*\s*\)/i.test(base.raw[0]!);
    kind = directionOf({ value: negative ? -1 : 1, mark: null }, { by: 'sign' }, true, () => null).side === 'in' ? 'income' : 'expense';
    sure = true;
  }
  if (kind === null || !sure) issues.add('unclear_kind');
  const to = d.toAccountId?.value ?? null;
  const transfer = kind === 'transfer' && to !== null && to !== from ? { fromAccountId: from, toAccountId: to } : null;
  if (kind === 'transfer' && transfer === null) issues.add('unclear_kind');
  return finishRow({
    ...base,
    transfer,
    draft: d.amountMinor === null ? null : { accountId: from, kind: kind === 'income' ? 'income' : 'expense', amountMinor: d.amountMinor.value, date: d.date?.value ?? ctx.today, description, values },
  }, issues, ctx);
}
