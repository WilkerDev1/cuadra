// El día de ejemplo de la portada: los papelitos, lo que vale cada uno y dónde cae.

export interface DayPaper {
  id: string;
  /** Lo que queda escrito en la libreta. */
  text: string;
  cents: number;
  /** Color con el que se ilumina su renglón al entrar. */
  tint: string;
  /** Contenido del papel. Solo HTML fijo de este archivo; lo que escribe la persona va por `textContent`. */
  html: string;
}

export const DAY: readonly DayPaper[] = [
  { id: 'ticket', text: 'Venta del día', cents: 845_000, tint: '#e4eae2', html: 'Venta del día<b>8,450.00</b><em></em>' },
  {
    id: 'luz', text: 'Luz', cents: -150_000, tint: '#ffd35c',
    html: '<i><svg viewBox="0 0 24 24"><path d="M13.5 2 4.5 13.5h6L9 22l10-12.5h-6.300z"/></svg>Luz</i><b>1,500.00</b>',
  },
  { id: 'chat', text: 'Pago de Ramón', cents: 200_000, tint: '#c9f5d2', html: 'Te pasé los 2,000' },
  { id: 'cuaderno', text: 'Pan y leche', cents: -48_000, tint: '#d3e4f5', html: 'pan y leche<br>480' },
  { id: 'nota', text: 'Pasaje', cents: -20_000, tint: '#ffe98a', html: 'pasaje<br>200' },
  { id: 'factura', text: 'Suplidor', cents: -567_000, tint: '#dbe7ff', html: 'Suplidor<u></u><b>5,670.00</b>' },
  { id: 'moneda', text: 'Moneda suelta', cents: 2_500, tint: '#e9d9a2', html: '25' },
];

export const OPENING = 800_000;
export const CLOSING = DAY.reduce((sum, paper) => sum + paper.cents, OPENING);

/** Fracción horizontal, fracción vertical y giro de reposo en grados. */
type Spot = readonly [x: number, y: number, turn: number];

/**
 * Los papeles descansan en la mesa libre: en ancho, debajo de los botones y hasta la libreta; en estrecho, entre los
 * botones y la libreta. Son fracciones de ese hueco, así que en reposo nunca tapan texto ni controles.
 */
export const SPOTS: Readonly<Record<'wide' | 'tall', Readonly<Record<string, Spot>>>> = {
  wide: {
    ticket: [0.1, 0.5, -7], chat: [0.31, 0.2, -3], nota: [0.3, 0.66, 8], cuaderno: [0.53, 0.76, -4],
    moneda: [0.53, 0.24, 14], luz: [0.73, 0.32, 5], factura: [0.88, 0.7, -5],
  },
  tall: {
    ticket: [0.1, 0.18, -6], nota: [0.5, 0.2, 6], luz: [0.95, 0.16, 4], cuaderno: [0.06, 0.92, -4],
    moneda: [0.52, 0.94, 12], factura: [0.98, 0.9, -4], chat: [0.42, 0.55, 3],
  },
};

/** Cuánto se tuerce cada letra del titular: desplazamiento en em y giro en grados. */
export const CROOKED: readonly Spot[] = [
  [-0.05, 0.05, -9], [0.02, -0.07, 7], [0, 0.09, -5], [0.05, -0.03, 12], [-0.03, 0.08, -11],
  [0.03, -0.05, 6], [0, 0.07, -8], [-0.05, -0.04, 9], [0.03, 0.09, -6], [0, -0.06, 10],
  [0.04, 0.05, -12], [-0.02, -0.08, 8], [0.03, 0.05, -7], [0.09, -0.1, 20],
];
