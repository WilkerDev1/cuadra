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
 * En ancho, `x` va de 0 (final del titular) a 1 (libreta); en negativo, hacia atrás sobre el titular. En estrecho son
 * fracciones del hueco entre los botones y la libreta.
 */
export const SPOTS: Readonly<Record<'wide' | 'tall', Readonly<Record<string, Spot>>>> = {
  wide: {
    ticket: [0.5, 0.2, -7], luz: [0.86, 0.47, 6], chat: [-1.05, 0.06, -3], cuaderno: [0.42, 0.66, 5],
    nota: [-0.2, 0.88, -9], factura: [0.68, 0.9, -4], moneda: [-0.3, 0.07, 14],
  },
  tall: {
    ticket: [0.18, 0.28, -7], nota: [0.5, 0.27, 6], luz: [0.82, 0.3, 5], cuaderno: [0.24, 0.8, -4],
    moneda: [0.545, 0.76, 12], factura: [0.81, 0.78, -5], chat: [0.4, 0.55, 3],
  },
};

/** Cuánto se tuerce cada letra del titular: desplazamiento en em y giro en grados. */
export const CROOKED: readonly Spot[] = [
  [-0.05, 0.05, -9], [0.02, -0.07, 7], [0, 0.09, -5], [0.05, -0.03, 12], [-0.03, 0.08, -11],
  [0.03, -0.05, 6], [0, 0.07, -8], [-0.05, -0.04, 9], [0.03, 0.09, -6], [0, -0.06, 10],
  [0.04, 0.05, -12], [-0.02, -0.08, 8], [0.03, 0.05, -7], [0.09, -0.1, 20],
];
