// Lo que la hoja le manda al núcleo, para ver y para guardar: las filas listas, lo dicho para todas y el papel. Las demás no
// viajan: se quedan en la hoja y se cuentan como retenidas.
import type { BatchInput, BatchRow, Id, IsoDate, Minor, PaperMode } from '../../../core';
import type { SheetResult, SheetRow } from './sheet';

export interface ReadyRow {
  row: SheetRow;
  result: SheetResult;
}

/** Las filas terminadas, con lo que se escribió de cada una. `rows` y `results` van a la par. */
export const readyRows = (rows: readonly SheetRow[], results: readonly SheetResult[]): ReadyRow[] =>
  results.flatMap((result, i) => (result.state === 'ok' && result.draft !== null ? [{ row: rows[i]!, result }] : []));

export function batchRow({ result }: ReadyRow): BatchRow {
  const common = { amount: result.minor!, date: result.date, description: result.description, accountId: result.accountId };
  if (result.kind === 'transfer') return { kind: 'transfer', toAccountId: result.toId!, ...common };
  return {
    kind: result.kind, ...common,
    ...(Object.keys(result.values).length === 0 ? {} : { values: result.values }),
    ...(result.taxes === undefined ? {} : { taxes: result.taxes }),
  };
}

/** Lo que el libro dice de una fila: por qué no la admite o el impuesto que le toca. */
export interface RowCheck {
  refused?: string;
  tax?: { amountMinor: Minor; rateBp: number };
}

// La misma fila con el mismo aviso es el mismo objeto: así la tabla no vuelve a pintarla.
const marked = new WeakMap<SheetResult, { sign: string; result: SheetResult }>();
export function withCheck(result: SheetResult, check: RowCheck | undefined): SheetResult {
  if (check === undefined || result.state === 'blank' || (check.refused === undefined && check.tax === undefined)) return result;
  const sign = `${check.refused ?? ''} ${check.tax?.amountMinor ?? ''}`;
  const known = marked.get(result);
  if (known?.sign === sign) return known.result;
  const next: SheetResult = check.refused === undefined ? { ...result, tax: check.tax! } : { ...result, state: 'bad', draft: null, refused: check.refused };
  marked.set(result, { sign, result: next });
  return next;
}

export interface SheetSend {
  workspaceId: Id;
  /** El lote que se completa. */
  batchId: Id | undefined;
  accountId: Id;
  date: IsoDate;
  label: string;
  paperMinor: Minor | null;
  mode: PaperMode;
  ready: readonly ReadyRow[];
  /** Filas escritas que se quedan en la hoja. */
  leftOut: number;
  required: readonly Id[];
  /** Cómo se llama la línea del impuesto por transferencia, con «{rate}» donde va la tasa. */
  taxLabel: string;
}

export function batchInput(s: SheetSend): BatchInput {
  return {
    workspaceId: s.workspaceId,
    ...(s.batchId === undefined ? {} : { batchId: s.batchId }),
    accountId: s.accountId,
    date: s.date,
    label: s.label,
    // Un total negativo solo tiene sentido comparando todo.
    controlTotalMinor: s.paperMinor !== null && s.paperMinor < 0 && s.mode !== 'net' ? null : s.paperMinor,
    mode: s.mode,
    rows: s.ready.map(batchRow),
    leftOut: s.leftOut,
    required: s.required,
    transferTax: { label: s.taxLabel },
  };
}
