// Hoja del IR-17: retenciones de ISR que no son de salarios. Casillas y tasas, del formulario de la DGII: versión de junio
// de 2025 y versión de julio de 2026 en adelante.
import { rateOn, type RateKey } from '../rates';
import { applyRate, mulDiv } from '../rounding';
import type { IsoDate, Minor } from '../types';
import { range, SheetBuilder, type SheetBox } from './sheet';

export interface WithheldEntry {
  id: string;
  /** Casilla: la que da `withholdingFor`, o `ir17Box` con el código del 606. */
  box: number;
  /** Día del pago. */
  date: IsoDate;
  baseMinor: Minor;
  withheldMinor: Minor;
}

/** Tipo de retención del 606 → casilla del IR-17. */
const BOX_BY_606: Readonly<Record<string, number>> = { '01': 1, '02': 2, '03': 16, '04': 17, '05': 19, '06': 11, '07': 12, '08': 13, '09': 21 };
export const ir17Box = (code606: string): number | null => BOX_BY_606[code606] ?? null;

/** Tasa de cada casilla. Las demás existen en el formulario y Cuadra no tiene su tasa: se comprueba a mano. */
const RATE_BY_BOX: Readonly<Record<number, RateKey>> = {
  1: 'isr_rent',
  2: 'isr_fees',
  5: 'isr_dividends',
  6: 'isr_abroad_interest',
  8: 'isr_abroad_interest',
  10: 'isr_abroad',
  11: 'isr_interest_natural',
  12: 'isr_state',
  13: 'isr_phone_games',
  16: 'isr_other',
  17: 'isr_technical',
  19: 'isr_interest_company',
  21: 'isr_cattle',
  22: 'isr_abroad_royalties',
  23: 'isr_abroad_digital',
};
const COMPLEMENTARY_BP = 2700;

interface Layout {
  concepts: number;
  /** total, convenios, total con convenios, retribuciones, impuesto, compensable, a cuenta, saldo anterior, a pagar, nuevo saldo, recargo, interés, total. */
  first: number;
}
function layoutOf(period: string): Layout | null {
  if (period >= '2026-07') return { concepts: 24, first: 25 };
  // La versión de 2025 rige desde junio de ese año y no se miró ninguna anterior.
  return period >= '2025-06' ? { concepts: 21, first: 22 } : null;
}

export interface Ir17Input {
  period: string;
  entries: readonly WithheldEntry[];
  /** Lo que viene del anexo de convenios para evitar la doble tributación. */
  treatiesMinor?: Minor;
  /** Retribuciones complementarias a empleados: la base. */
  complementaryMinor?: Minor;
  compensableMinor?: Minor;
  paidOnAccountMinor?: Minor;
  previousCreditMinor?: Minor;
  surchargeMinor?: Minor;
  interestMinor?: Minor;
}

export interface Ir17Line {
  box: number;
  baseMinor: Minor;
  /** null: esa tasa no está en Cuadra. */
  rateBp: number | null;
  /** Lo que el formulario calcula: base por tasa. */
  taxMinor: Minor;
  /** Lo que de verdad se retuvo. */
  withheldMinor: Minor;
  ids: string[];
  confirmed: boolean;
}

export type Ir17Check =
  | { code: 'withheld_differs'; box: number; taxMinor: Minor; withheldMinor: Minor; ids: string[] }
  | { code: 'box_unknown'; box: number; ids: string[] }
  | { code: 'other_month'; ids: string[] };

export interface Ir17Sheet {
  period: string;
  lines: Ir17Line[];
  boxes: SheetBox[];
  toPayMinor: Minor;
  newCreditMinor: Minor;
  checks: Ir17Check[];
}

/** null: el formulario de ese mes no se conoce. */
export function ir17Sheet(input: Ir17Input): Ir17Sheet | null {
  const layout = layoutOf(input.period);
  if (layout === null) return null;
  const checks: Ir17Check[] = [];
  const lines = new Map<number, Ir17Line>();
  const outside = input.entries.filter((e) => !e.date.startsWith(input.period)).map((e) => e.id);
  if (outside.length > 0) checks.push({ code: 'other_month', ids: outside });
  for (const e of input.entries) {
    if (outside.includes(e.id)) continue;
    if (!Number.isInteger(e.box) || e.box < 1 || e.box > layout.concepts) {
      checks.push({ code: 'box_unknown', box: e.box, ids: [e.id] });
      continue;
    }
    const line = lines.get(e.box) ?? { box: e.box, baseMinor: 0, rateBp: null, taxMinor: 0, withheldMinor: 0, ids: [], confirmed: true };
    line.baseMinor += e.baseMinor;
    line.withheldMinor += e.withheldMinor;
    line.ids.push(e.id);
    lines.set(e.box, line);
  }
  const ordered = [...lines.values()].sort((a, b) => a.box - b.box);
  const s = new SheetBuilder();
  for (const line of ordered) {
    const key = RATE_BY_BOX[line.box];
    const rate = key === undefined ? null : rateOn(key, `${input.period}-01`);
    line.rateBp = rate?.value ?? null;
    line.confirmed = rate?.confirmed ?? false;
    line.taxMinor = rate === null ? line.withheldMinor : applyRate(line.baseMinor, rate.value);
    // Cada retención se redondea por su lado: medio centavo por pago no es una diferencia.
    if (Math.abs(line.taxMinor - line.withheldMinor) > line.ids.length) {
      checks.push({ code: 'withheld_differs', box: line.box, taxMinor: line.taxMinor, withheldMinor: line.withheldMinor, ids: line.ids });
    }
    s.entry(String(line.box), line.taxMinor);
    for (const id of line.ids) s.entry(String(line.box), 0, id);
  }
  const n = (offset: number) => String(layout.first + offset);
  s.formula(n(0), ordered.reduce((sum, l) => sum + l.taxMinor, 0), ordered.map((l) => String(l.box)));
  s.input(n(1), input.treatiesMinor ?? 0);
  s.sum(n(2), [n(0), n(1)]);
  s.formula(n(3), mulDiv(input.complementaryMinor ?? 0, COMPLEMENTARY_BP, 10_000), []);
  s.sum(n(4), [n(2), n(3)]);
  s.input(n(5), input.compensableMinor ?? 0);
  s.input(n(6), input.paidOnAccountMinor ?? 0);
  s.input(n(7), input.previousCreditMinor ?? 0);
  const balance = s.get(n(4)) - s.get(n(5)) - s.get(n(6)) - s.get(n(7));
  const liquidation = range(layout.first + 4, layout.first + 7);
  s.formula(n(8), Math.max(balance, 0), liquidation);
  const newCreditMinor = s.formula(n(9), Math.max(-balance, 0), liquidation);
  s.input(n(10), input.surchargeMinor ?? 0);
  s.input(n(11), input.interestMinor ?? 0);
  const toPayMinor = s.sum(n(12), [n(8), n(10), n(11)]);
  return { period: input.period, lines: ordered, boxes: s.boxes(), toPayMinor, newCreditMinor, checks };
}
