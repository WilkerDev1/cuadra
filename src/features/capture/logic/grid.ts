// Las celdas de la hoja de varios: columnas, texto tabulado de Excel, listas cortas y el valor de cada campo según su
// tipo. Todo puro: la hoja guarda texto y esto lo interpreta.
import type { Field, FieldOption, FieldValue, IsoDate } from '../../../core';
import { normalizeSearch } from '../../../core';
import { isoToDmy, parseLooseDate } from './dates';

/** `choice`: elegir de una lista corta que no es un campo (las cuentas). */
export type ColumnKind = 'date' | 'description' | 'field' | 'choice';

export interface GridChoice {
  id: string;
  label: string;
}

export interface GridColumn {
  key: string;
  kind: ColumnKind;
  label: string;
  field?: Field;
  choices?: readonly GridChoice[];
}

export interface GridRow {
  id: string;
  cells: Readonly<Record<string, string>>;
  /** Columnas deducidas con poca seguridad: se señalan hasta que se editan. */
  check?: readonly string[];
}

export const COL_DATE = 'date';
export const COL_DESCRIPTION = 'description';
export const COL_AMOUNT = 'amount';

export function isRowBlank(row: GridRow): boolean {
  return Object.values(row.cells).every((v) => v.trim() === '');
}

// ── Pegado ────────────────────────────────────────────────────────────────────────────

/** Texto tabulado de Excel/Sheets → matriz. Respeta celdas entre comillas (con tabuladores, saltos o `""`). */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const src = text.replace(/\r\n?/g, '\n');
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i += 2;
        continue;
      }
      if (ch === '"') {
        quoted = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === '\t') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
    i += 1;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== '')).map((r) => r.map((c) => c.trim()));
}

// ── Listas ────────────────────────────────────────────────────────────────────────────

/** Opción por su nombre: exacto (sin tildes ni mayúsculas) o, si es la única que empieza así, por prefijo. */
export function resolveOption(text: string, options: readonly FieldOption[]): FieldOption | undefined {
  const k = normalizeSearch(text);
  if (k === '') return undefined;
  const usable = options.filter((o) => o.active && o.mergedIntoId === null);
  const exact = usable.find((o) => normalizeSearch(o.label) === k);
  if (exact !== undefined) return exact;
  const starts = usable.filter((o) => normalizeSearch(o.label).startsWith(k));
  return starts.length === 1 ? starts[0] : undefined;
}

/** Lo mismo para una lista corta (tipo, cuenta). */
export function resolveChoice(text: string, choices: readonly GridChoice[]): GridChoice | undefined {
  const k = normalizeSearch(text);
  if (k === '') return undefined;
  const exact = choices.find((c) => normalizeSearch(c.label) === k);
  if (exact !== undefined) return exact;
  const starts = choices.filter((c) => normalizeSearch(c.label).startsWith(k));
  return starts.length === 1 ? starts[0] : undefined;
}

export function completeChoice(typed: string, choices: readonly GridChoice[]): string | null {
  const k = normalizeSearch(typed);
  return k === '' ? null : (choices.find((c) => normalizeSearch(c.label).startsWith(k))?.label ?? null);
}

/** Autocompletado en línea: la primera opción que empieza por lo tecleado, o `null`. */
export function completeOption(typed: string, options: readonly FieldOption[]): string | null {
  const k = normalizeSearch(typed);
  if (k === '') return null;
  const hit = options.find((o) => o.active && o.mergedIntoId === null && normalizeSearch(o.label).startsWith(k));
  return hit?.label ?? null;
}

// ── El valor de una celda ─────────────────────────────────────────────────────────────

export type CellIssue =
  | 'date' | 'amount' | 'amount_missing' | 'description' | 'option' | 'number' | 'bool' | 'required'
  | 'account' | 'to' | 'same' | 'applies';

export interface EvalContext {
  today: IsoDate;
  locale: string;
  minorDigits: number;
  /** Campos que el espacio exige. */
  required?: readonly string[];
}

const YES = new Set(['si', 's', 'x', '1', 'true', 'yes', 'y', 'verdadero']);
const NO = new Set(['no', 'n', '0', 'false', 'falso']);

export function fieldValue(field: Field, text: string, ctx: EvalContext): FieldValue | 'bad' | undefined {
  const raw = text.trim();
  if (raw === '') return undefined;
  switch (field.type) {
    case 'text':
      return { type: 'text', value: raw };
    case 'number': {
      const n = raw.replace(/\s|,/g, '');
      return /^-?\d+(\.\d+)?$/.test(n) ? { type: 'number', value: Number(n) } : 'bad';
    }
    case 'date': {
      const d = parseLooseDate(raw, ctx.today);
      return d === null ? 'bad' : { type: 'date', value: d };
    }
    case 'bool': {
      const k = normalizeSearch(raw);
      if (YES.has(k)) return { type: 'bool', value: true };
      if (NO.has(k)) return { type: 'bool', value: false };
      return 'bad';
    }
    case 'list': {
      const o = resolveOption(raw, field.options);
      return o === undefined ? 'bad' : { type: 'list', optionId: o.id };
    }
  }
}

/** Texto que la celda muestra al salir de ella: fechas a `dd/mm/aaaa`, listas al nombre completo de la opción. */
export function normalizeCell(col: GridColumn, text: string, ctx: EvalContext): string {
  const raw = text.trim();
  if (raw === '') return '';
  if (col.kind === 'date' || (col.kind === 'field' && col.field?.type === 'date')) {
    const d = parseLooseDate(raw, ctx.today);
    return d === null ? text : isoToDmy(d);
  }
  if (col.kind === 'choice') return resolveChoice(raw, col.choices ?? [])?.label ?? text;
  if (col.kind === 'field' && col.field?.type === 'list') return resolveOption(raw, col.field.options)?.label ?? text;
  return text;
}
