// Captura por texto (PLAN-0.2 §4): formas de datos. Un borrador dice qué entendió, de qué trozo del texto lo sacó,
// con cuánta seguridad y qué falta. Nada de esto se guarda sin que la persona lo confirme.
import type { Account, Currency, Field, FieldValue, FieldValues, Id, IsoDate, Minor } from '../types';

/** Trozo del texto original (`QuickTextResult.text`): `[start, end)`. */
export interface Span {
  start: number;
  end: number;
}

/** `high`: dicho tal cual. `medium`: deducido con una regla clara. `low`: parecido o costumbre; conviene mirarlo. */
export type Confidence = 'high' | 'medium' | 'low';

/** `text`: sale de un trozo del texto. `history`: de lo anotado antes con ese concepto. */
export interface Understood<T> {
  value: T;
  source: 'text' | 'history';
  spans: Span[];
  confidence: Confidence;
}

export type QuickKind = 'income' | 'expense' | 'transfer';
export type QuickMissing = 'amount' | 'kind' | 'account' | 'to_account' | 'description';

/**
 * Por qué un dato quedó vacío a propósito. `several_amounts`: varios montos posibles. `unclear_amount`: el número
 * parece otra cosa (tarjeta, balance, factura, precio por unidad). `foreign_currency`: el monto está en otra moneda.
 */
export type QuickDoubt = 'several_amounts' | 'unclear_amount' | 'foreign_currency' | 'several_dates';

export interface AmountOption {
  minor: Minor;
  span: Span;
}

export interface QuickDraft {
  /** Trozo del texto que dio este borrador. */
  span: Span;
  kind: Understood<QuickKind> | null;
  amountMinor: Understood<Minor> | null;
  date: Understood<IsoDate> | null;
  /** Cuenta del movimiento; en una transferencia, la de salida. */
  accountId: Understood<Id> | null;
  /** Solo transferencias: la cuenta de llegada. */
  toAccountId: Understood<Id> | null;
  description: Understood<string> | null;
  values: Record<Id, Understood<FieldValue>>;
  missing: QuickMissing[];
  doubts: QuickDoubt[];
  /** Montos entre los que elegir cuando no quedó claro cuál es. */
  amountOptions: AmountOption[];
}

/** `noise`: separadores y encabezados. `total`: suma de una lista. `declined`: operación rechazada, no hubo movimiento. */
export type IgnoredReason = 'noise' | 'total' | 'declined';

/** Lo que un encabezado («Gastos del lunes:») dejó dicho para los renglones que siguen, y cuántos van ya. */
export interface QuickAbove {
  date: Understood<IsoDate> | null;
  kind: Understood<QuickKind> | null;
  drafts: number;
}

export interface QuickTextResult {
  /** El texto leído (NFC, recortado al máximo): los `Span` cuentan sobre él. */
  text: string;
  drafts: QuickDraft[];
  ignored: Array<{ span: Span; reason: IgnoredReason }>;
  /** El texto pasaba del máximo y no se leyó entero. */
  truncated: boolean;
  /** Para seguir leyendo el trozo que viene después (`QuickTextContext.above`). */
  above: QuickAbove;
}

/** Concepto ya usado en el libro (`transactions.suggestDescriptions`). */
export interface QuickSuggestion {
  description: string;
  uses: number;
  lastValues: FieldValues;
  kind: 'income' | 'expense';
  accountId: Id;
  last?: string;
  named?: string;
}

export interface QuickTextContext {
  today: IsoDate;
  currency: Currency;
  accounts: ReadonlyArray<Pick<Account, 'id' | 'name' | 'type' | 'archivedAt'>>;
  fields: readonly Field[];
  suggestions: readonly QuickSuggestion[];
  /** El texto sigue a otro ya leído: lo que aquel dejó dicho. */
  above?: QuickAbove;
}
