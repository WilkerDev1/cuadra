// Traer movimientos de un archivo o de un texto pegado: formas de datos. Nada de esto se guarda sin confirmarlo.
import type { ExpectedMatch, FillResult } from '../autofill';
import type { ErrorCode } from '../errors';
import type { MoneyParseError } from '../money';
import type { OpeningInput } from '../services/accounts';
import type { TxDraft } from '../services/transactions';
import type { TaxDefaults } from '../tax-defaults';
import type { DateFormat, ResolvedDateFormat } from '../tabular/cells';
import type { Direction, Id, IsoDate, Minor, Warning } from '../types';

export interface ColumnMapping {
  date: { column: number; format: DateFormat };
  amount:
    /**
     * Una columna con signo: negativo = salida. `positive`: si el archivo no escribe signos, qué son sus montos. 'in' u
     * 'out' es lo que dice el nombre de la columna (Ingreso, Gasto): lo de signo contrario a la mayoría es una
     * devolución. Con `each`, lo que diga cada fila (su categoría, la costumbre o sus palabras).
     */
    | { mode: 'signed'; column: number; positive?: Direction | 'each' }
    /** «Todos entran» o «Todos salen», dicho por la persona: todas las filas de ese lado, traigan el signo que traigan. */
    | { mode: 'one_side'; column: number; side: Direction }
    | { mode: 'split'; inColumn: number; outColumn: number } // columnas Debe/Haber, Entrada/Salida
    | { mode: 'with_type'; column: number; typeColumn: number; inValues: string[] };
  /** Cómo vienen los números: 'es-DO' (1,234.56), 'es-ES' (1.234,56) o 'auto'. */
  amountLocale: string;
  description: { column: number } | { fixed: string };
  notes?: { column: number };
  /** Columna con el nombre de la cuenta; vacía → la cuenta elegida al importar. */
  account?: { column: number };
  /** Cuentas del archivo que aquí se llaman de otro modo: texto (se normaliza) → cuenta. */
  accountMap?: Record<string, Id>;
  /** La otra cuenta de una transferencia. */
  counterpart?: { column: number };
  /** Las filas que ahí dicen «anulado» no se traen. */
  status?: { column: number };
  fields: Record<Id, { column: number }>; // listas: el texto se casa con opciones
  /** Alias del usuario para listas: texto (se normaliza) → id de opción existente. */
  optionMap?: Record<Id, Record<string, Id>>;
  createMissingOptions: boolean;
}

/** `ignored`: no es un movimiento (un total, un título, una anulada): no se cuenta ni se puede traer. */
export type ImportRowStatus = 'ok' | 'warning' | 'error' | 'duplicate' | 'opening_suspect' | 'ignored' | 'empty';

export type ImportIssue =
  | ErrorCode
  | MoneyParseError
  | Warning['code']
  | 'unparseable_date'
  | 'amount_empty'
  | 'both_amounts'
  | 'unknown_account'
  | 'unknown_option'
  | 'invalid_value'
  | 'duplicate_in_file'
  | 'opening_suspect'
  /** Un saldo inicial de una cuenta que ya tiene el suyo: no entra. */
  | 'opening_exists'
  /** El monto está en otra moneda. */
  | 'foreign_currency'
  /** Filas que no son un movimiento. */
  | 'total_row'
  | 'title_row'
  | 'voided_row'
  /** Lo que el banco o la pasarela aún no confirma. */
  | 'pending'
  /** El otro lado de una transferencia que ya entra con su fila. */
  | 'other_side'
  /** Lo que se supuso y conviene mirar: la fecha de la fila de arriba, la de hoy, o si entró o salió. */
  | 'date_from_above'
  | 'date_assumed'
  | 'unclear_kind';

/** Fila que se importaría como saldo inicial de su cuenta. */
export type ImportOpening = OpeningInput & { accountId: Id; description: string };

export interface ImportPreviewRow {
  index: number;
  status: ImportRowStatus;
  skipByDefault: boolean;
  /** Movimiento a crear (null si la fila no se puede leer). En una transferencia, visto desde su cuenta. */
  draft: TxDraft | null;
  /** Si la fila parece un saldo inicial y su cuenta aún no tiene: se importa como saldo inicial. */
  opening: ImportOpening | null;
  /** Si pasa dinero entre dos cuentas propias. */
  transfer: { fromAccountId: Id; toAccountId: Id } | null;
  issues: ImportIssue[];
  /** Opciones de lista que se crearán al confirmar y se pondrán en esta fila. */
  pendingOptions: Array<{ fieldId: Id; label: string }>;
  duplicateOf: { transactionId: Id; seq: number; date: IsoDate } | null;
  /**
   * Lo que el archivo no trae y se puede proponer por costumbre (`source` ≠ 'said'). Los valores de campos se aceptan por
   * fila con `commit`, `fill`; los impuestos (`taxIds`), todos a la vez con `taxes`.
   */
  filled?: FillResult | null;
  /**
   * El fijo o la deuda que esta fila parece cumplir, solo si está claro. Se acepta después de importar, con
   * `schedules.link` o `debts.addPayment` y el movimiento de `ImportResult.rows`.
   */
  match?: ExpectedMatch | null;
  raw: string[];
}

export interface ImportTotals {
  inMinor: Minor;
  outMinor: Minor;
  /** Saldos iniciales (con signo), en su propia línea: nunca suman a entradas/salidas. */
  openingMinor: Minor;
  /** Lo que solo cambia de cuenta. */
  transferMinor: Minor;
  count: number;
}

/** Dos sumas hechas por separado al terminar: la del archivo, al leerlo, y la del lote, releída del libro. */
export interface ImportCheck {
  file: ImportTotals;
  book: ImportTotals;
  /** Suman lo mismo y no quedó ninguna fila fuera. */
  matches: boolean;
}

/** Una fila de total del archivo y lo que suman de verdad las filas que tiene encima. */
export interface StatedTotal {
  index: number;
  statedMinor: Minor;
  sumMinor: Minor;
}

/** Este mismo archivo ya se trajo y sigue en el libro. */
export interface EarlierImport {
  batchId: Id;
  at: string;
  label: string;
}

export interface ImportPreview {
  rows: ImportPreviewRow[];
  totals: ImportTotals; // solo filas que se importarían por defecto
  /** Todo lo legible del archivo, se importe o no (duplicados incluidos). */
  fileTotals: ImportTotals;
  newOptions: Array<{ fieldId: Id; label: string; rowCount: number; similar: Array<{ id: Id; label: string }> }>;
  /** Cuentas que el archivo nombra y aquí no existen. */
  unknownAccounts: Array<{ name: string; rowCount: number }>;
  accountHasOpening: boolean;
  /** Los totales del archivo que no cuadran con sus filas. */
  wrongTotals: StatedTotal[];
  /** Cuántos totales traía el archivo. */
  statedTotals: number;
  /** El contenido, resumido: el mismo archivo da el mismo aunque cambie de nombre. */
  fingerprint: string;
  earlier: EarlierImport | null;
  resolved: { dateFormat: ResolvedDateFormat; amountLocale: string };
  /** Los impuestos de siempre: con ellos se recalculan los de una fila corregida. */
  taxDefaults: TaxDefaults;
}

export interface ImportResult {
  batchId: Id;
  imported: number;
  /** Filas con algo escrito que no entraron. */
  skipped: number;
  createdOptions: number;
  /** El movimiento de cada fila que entró. */
  rows: Array<{ index: number; transactionId: Id }>;
  /** null si no se pudo releer: la importación ya está guardada, solo falta la comprobación. */
  check: ImportCheck | null;
}

