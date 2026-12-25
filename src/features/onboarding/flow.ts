// El recorrido de las preguntas: qué pasos hay, en qué orden y qué se crea al final. Puro: la pantalla solo lo pinta.
import type { BusinessAnswers, Currency, PersonalAnswers, Purpose, StartAnswers } from '../../core';

/** Van en la dirección (`?paso=`): Atrás del sistema y del navegador recorren las preguntas. */
export type Step = 'para' | 'ingresos' | 'gastos' | 'negocio' | 'tareas' | 'ambos' | 'excel' | 'cliente';
const STEPS: readonly Step[] = ['para', 'ingresos', 'gastos', 'negocio', 'tareas', 'ambos', 'excel', 'cliente'];

/** Las preguntas de cada uso. Quien lleva las dos cosas contesta lo del negocio en una sola pantalla. */
export function pathOf(purpose: Purpose | null): Step[] {
  switch (purpose) {
    case 'personal':
      return ['para', 'ingresos', 'gastos'];
    case 'business':
      return ['para', 'negocio', 'tareas'];
    case 'both':
      return ['para', 'ingresos', 'gastos', 'ambos'];
    default:
      return ['para'];
  }
}

/** El paso que pide la dirección, si se puede estar en él. Uno del que no se ha contestado nada antes vuelve al principio. */
export function stepOf(param: string | null, purpose: Purpose | null): Step {
  const step = STEPS.find((s) => s === param) ?? 'para';
  return step === 'excel' || step === 'cliente' || pathOf(purpose).includes(step) ? step : 'para';
}

export function nextOf(step: Step, purpose: Purpose | null): Step | null {
  const path = pathOf(purpose);
  return path[path.indexOf(step) + 1] ?? null;
}

export const NO_ANSWERS: { personal: PersonalAnswers; business: BusinessAnswers } = {
  personal: { income: null, payEvery: null, spending: null },
  business: { helpers: null, sells: null, does: null },
};

/** Pasar una pregunta sin marcar nada es no contestarla: no se sabe, así que no se recorta nada. */
export function answersAt(purpose: Purpose, a: Pick<StartAnswers, 'personal' | 'business'>): StartAnswers {
  const some = <T,>(xs: T[] | null) => (xs === null || xs.length === 0 ? null : xs);
  return {
    purpose,
    personal: { ...a.personal, income: some(a.personal.income), spending: some(a.personal.spending) },
    business: { ...a.business, does: some(a.business.does) },
  };
}

// ── Lo que no se pregunta ────────────────────────────────────────────────────────────────

const EURO = ['ES', 'IT', 'DE', 'FR', 'PT', 'IE', 'NL', 'BE', 'AT', 'GR', 'FI', 'LU'];
const BY_REGION: Record<string, Currency> = {
  US: { code: 'USD', minorDigits: 2, symbol: 'US$' },
  GB: { code: 'GBP', minorDigits: 2, symbol: '£' },
  CA: { code: 'CAD', minorDigits: 2, symbol: 'CA$' },
  MX: { code: 'MXN', minorDigits: 2, symbol: 'MX$' },
  CO: { code: 'COP', minorDigits: 2, symbol: 'COL$' },
  BR: { code: 'BRL', minorDigits: 2, symbol: 'R$' },
  ...Object.fromEntries(['PR', 'EC', 'SV', 'PA'].map((r) => [r, { code: 'USD', minorDigits: 2, symbol: 'US$' } as Currency])),
  ...Object.fromEntries(EURO.map((r) => [r, { code: 'EUR', minorDigits: 2, symbol: '€' } as Currency])),
};
const PESO: Currency = { code: 'DOP', minorDigits: 2, symbol: 'RD$' };
/** Donde es corriente llevar el equipo en inglés o en «Español (Estados Unidos)», la hora dice el país mejor que el idioma. */
const BY_ZONE: Record<string, string> = {
  'America/Santo_Domingo': 'DO',
  'America/Mexico_City': 'MX',
  'America/Monterrey': 'MX',
  'America/Bogota': 'CO',
  'America/Sao_Paulo': 'BR',
  'America/Puerto_Rico': 'PR',
  'America/Guayaquil': 'EC',
  'America/El_Salvador': 'SV',
  'America/Panama': 'PA',
};
/** La moneda según la hora y, si no dice nada, el idioma del equipo. Se cambia en Ajustes mientras no haya movimientos. */
export function currencyFor(languages: readonly string[], zone = Intl.DateTimeFormat().resolvedOptions().timeZone): Currency {
  for (const region of [BY_ZONE[zone], ...languages.map((tag) => /-([A-Z]{2})\b/.exec(tag)?.[1])]) {
    if (region !== undefined && BY_REGION[region] !== undefined) return BY_REGION[region];
    if (region === 'DO') break;
  }
  return PESO;
}

/** «Negocio», o «Negocio 2» si ya hay uno. */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLocaleLowerCase('es')));
  let free = name;
  for (let n = 2; used.has(free.toLocaleLowerCase('es')); n += 1) free = `${name} ${n}`;
  return free;
}
