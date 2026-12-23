// Cuándo suena cada asunto (docs/ARCHITECTURE.md 3.17). Puro: sin textos ni plataforma. No hay una segunda lista: se
// pregunta al registro qué pediría cada día y aquí solo se dice en cuáles de esos días se avisa. Una vez, y como mucho
// otra. Lo que no está en `RINGS` se ve en Pendientes y no suena.
import { addDays } from '../dates';
import { isBusinessDay } from '../fiscal/do/holidays';
import type { AttentionItem, AttentionKind, EntityRef, Id, IsoDate } from '../types';

/** Hasta dónde se planea. Quien no abre la app en un mes largo deja de recibir avisos. */
export const PLAN_DAYS = 35;

/** Con cuántos días de adelanto aparece en la lista cada cosa que avisa antes de su fecha. */
export const LEAD_DAYS = { owe: 3, filing: 7, short: 7 } as const;

export interface Ring {
  /** La misma de AttentionItem. */
  key: string;
  kind: AttentionKind;
  /** null: el respaldo, que es de toda la instalación. */
  workspaceId: Id | null;
  /** El día que suena. */
  on: IsoDate;
  dueOn: IsoDate | null;
  /** Nombre, número, periodo. Nunca un monto: `FACTS` dice cuáles, y no hay ninguno. */
  facts: Record<string, string>;
  ref: EntityRef | null;
}

function businessDayBefore(date: IsoDate): IsoDate {
  let d = addDays(date, -1);
  while (!isBusinessDay(d)) d = addDays(d, -1);
  return d;
}

/** Los días en que suena, según la fecha del asunto. */
const RINGS: Partial<Record<AttentionKind, (date: IsoDate, it: AttentionItem) => IsoDate[]>> = {
  schedule_due: (d) => [d, addDays(d, 3)],
  debt_due: (d, it) => (it.facts['side'] === 'owe' ? [addDays(d, -LEAD_DAYS.owe), d] : [d, addDays(d, 7)]),
  card_due: (d) => [addDays(d, -LEAD_DAYS.owe), d], // es un pago que debo
  invoice_overdue: (d) => [addDays(d, 1), addDays(d, 15)],
  forecast_short: (d) => [addDays(d, -3)],
  // Desde la fecha de la regla, no desde la corrida por un feriado: avisar un día antes no cuesta nada, y uno después, un recargo.
  filing_due: (d, it) => {
    const nominal = String(it.facts['nominal'] ?? d);
    return [addDays(nominal, -5), businessDayBefore(nominal)];
  },
  period_open: (d) => [addDays(d, 4)],
  backup_overdue: (d) => [d],
};

const FACTS: Partial<Record<AttentionKind, readonly string[]>> = {
  schedule_due: ['description', 'kind'],
  debt_due: ['name', 'side'],
  card_due: ['name'],
  invoice_overdue: ['number', 'name'],
  filing_due: ['obligation', 'period', 'confirmed'],
  period_open: ['month'],
};

/** Los días en que suena este asunto. Vacío: se ve, pero no suena. */
export function ringDays(it: AttentionItem): IsoDate[] {
  return it.date === null ? [] : [...new Set(RINGS[it.kind]?.(it.date, it) ?? [])];
}

export interface RingSource {
  workspaceId: Id;
  /** Lo que pediría el registro ese día si nada cambia, ya sin lo pospuesto. */
  itemsOn(day: IsoDate): readonly AttentionItem[];
  /** Pospuesto hasta ese día: vuelve, y también suena, porque se pidió así. */
  snoozed: Readonly<Record<string, IsoDate>>;
}

/** Lo que suena entre dos fechas, los dos días incluidos, en orden. */
export function ringsBetween({ workspaceId, itemsOn, snoozed }: RingSource, from: IsoDate, to: IsoDate): Ring[] {
  const out: Ring[] = [];
  for (let on = from; on <= to; on = addDays(on, 1)) {
    for (const it of itemsOn(on)) {
      const days = ringDays(it);
      if (!days.includes(on) && !(days.length > 0 && snoozed[it.key] === on)) continue;
      const facts = Object.fromEntries((FACTS[it.kind] ?? []).flatMap((k) => (it.facts[k] === undefined ? [] : [[k, String(it.facts[k])]])));
      out.push({ key: it.key, kind: it.kind, workspaceId: it.kind === 'backup_overdue' ? null : workspaceId, on, dueOn: it.date, facts, ref: it.ref });
    }
  }
  return out;
}
