// Formas de un estado de cuenta leído (ARCHITECTURE.md 3.12). Puro: sin base de datos, sin red.
import type { ResolvedDateFormat } from '../tabular/cells';
import type { Currency, IsoDate, Minor } from '../types';

export type StatementFormat = 'csv' | 'xlsx' | 'ofx' | 'qif' | 'camt' | 'mt940' | 'text';

export interface ParsedLine {
  date: IsoDate;
  /** Con signo: + entra, − sale. Nunca cero. */
  amountMinor: Minor;
  description: string;
  reference: string;
  /** Identificador propio del banco (FITID, referencia del asiento). Si se repite, es la misma línea. */
  bankId: string | null;
  /** Saldo después de la línea, si el banco lo dice. */
  balanceMinor: Minor | null;
  /** En qué página del papel estaba. Solo de un PDF. */
  page?: number;
}

export type SkipReason = 'no_date' | 'no_amount' | 'invalid_amount' | 'both_amounts' | 'pending';
/** Una fila que no se pudo usar, para enseñarla. */
export interface SkippedRow {
  /** Fila del archivo, desde 1. */
  row: number;
  text: string;
  reason: SkipReason;
  page?: number;
}

/** Lo que conviene decir antes de empezar. No impide nada. */
export type StatementNote =
  | { code: 'repeated_dropped'; count: number } // la misma línea venía dos veces: se quitó
  | { code: 'repeated_kept'; count: number } // iguales y sin nada que las distinga: pueden ser dos compras
  | { code: 'rows_skipped'; count: number } // detalle en `skipped`
  | { code: 'signs_guessed'; count: number } // entrada o salida deducida por las palabras
  | { code: 'balance_mismatch'; differenceMinor: Minor } // saldo inicial + líneas no da el saldo final
  | { code: 'columns_unknown'; missing: Array<'date' | 'amount'> }; // hay que señalar las columnas en `table`

/**
 * De dónde sale el signo de cada monto.
 *   as_is       el del archivo, o el de su columna de débito o crédito
 *   inverted    al revés (tarjetas que ponen las compras en positivo)
 *   by_balance  de cómo se mueve el saldo de una línea a otra
 *   by_words    de las palabras de la descripción
 */
export type SignSource = 'as_is' | 'inverted' | 'by_balance' | 'by_words';

/** Cómo se leyó una tabla. Todo se puede cambiar y volver a leer; es lo que se recuerda de cada cuenta. */
export interface StatementLayout {
  /** Solo CSV y texto en columnas: el separador. */
  delimiter: string | null;
  /** Fila de las cabeceras (0 = la primera), o null si el archivo no trae. */
  headerRow: number | null;
  date: { column: number; format: ResolvedDateFormat } | null;
  amount:
    | { mode: 'signed'; column: number }
    | { mode: 'split'; inColumn: number; outColumn: number }
    | { mode: 'with_type'; column: number; typeColumn: number; inValues: string[] }
    | null;
  /** 'es-DO' (1,234.56) o 'es-ES' (1.234,56). */
  amountLocale: string;
  signs: SignSource;
  /** Se juntan en este orden. */
  description: number[];
  reference: number | null;
  balance: number | null;
}

/** La tabla de origen, para enseñarla y dejar corregir `layout`. */
export interface StatementTable {
  headers: string[];
  /** Primeras filas de datos, ya como texto. */
  sample: string[][];
  rowCount: number;
  layout: StatementLayout;
}

export interface ParsedStatement {
  format: StatementFormat;
  account: { number: string | null; name: string | null; currency: string | null };
  fromDate: IsoDate | null;
  throughDate: IsoDate | null;
  /** `throughDate` la dice el archivo. Si no, es la de su última línea, y el saldo puede ser de un día posterior. */
  throughDeclared: boolean;
  openingMinor: Minor | null;
  closingMinor: Minor | null;
  /** De la más vieja a la más nueva. */
  lines: ParsedLine[];
  /** Como mucho 50. */
  skipped: SkippedRow[];
  notes: StatementNote[];
  /** Solo de CSV, Excel, PDF y texto en columnas. */
  table: StatementTable | null;
  /** null: no es un PDF, o no trae dos saldos que comparar. */
  check: BalanceCheck | null;
}

/**
 * El papel, sumado: su saldo inicial más sus líneas contra su saldo final y contra el saldo de cada línea. Solo se hace con
 * un PDF, que se lee por el sitio de cada cifra en la hoja y podría leerse mal.
 */
export interface BalanceCheck {
  /** Lo que dice el papel menos lo que suman sus líneas. 0: cuadra. */
  differenceMinor: Minor;
  /** Dónde deja de cuadrar, si se puede saber: el papel trae saldo línea a línea, o tiene una sola página. */
  page: number | null;
  /** Cuántos saldos del papel no salen de sus líneas. Dos errores que se compensan dejan la diferencia en cero. */
  broken: number;
  /** La primera línea (su posición en `lines`) cuyo saldo no sale, si el papel trae saldo línea a línea. */
  at: number | null;
  /** Líneas que ningún saldo del papel comprueba. */
  unchecked: number;
}

/** Lo que entrega cada lector antes de ordenar, quitar repetidas y calcular saldos (finish.ts). */
export interface RawStatement {
  format: StatementFormat;
  account?: Partial<ParsedStatement['account']>;
  fromDate?: IsoDate | null;
  throughDate?: IsoDate | null;
  openingMinor?: Minor | null;
  closingMinor?: Minor | null;
  lines: ParsedLine[];
  skipped?: SkippedRow[];
  /** Filas ilegibles aunque no quepan en `skipped`. */
  skippedCount?: number;
  guessedSigns?: number;
  notes?: StatementNote[];
  table?: StatementTable | null;
  /** De un PDF: hay que comprobar que cuadre. */
  paper?: boolean;
}

export interface ReadContext {
  currency: Currency;
  today: IsoDate;
}
