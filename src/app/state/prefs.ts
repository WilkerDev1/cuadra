// Preferencias de este aparato: cómo se ve y se siente la app, sea cual sea el espacio. Viven con el tema en
// `uiStore` (localStorage), porque valen antes de que abra la base y no viajan en el respaldo.
import { setDateStyle, type DateStyle } from '../../core/dates';
import { setHapticsOn } from '../../ui/haptics';

export type { DateStyle };
export type TextSize = 'normal' | 'large' | 'larger';
export type TableDensity = 'auto' | 'compact' | 'roomy';
/** `cuadra`: el verde de siempre. `space`: la app toma el color del espacio abierto. */
export type Accent = 'cuadra' | 'space';
/** Dónde va «Anotar» en el teléfono: en medio de la barra o al lado de una pastilla. */
export type PhoneBar = 'center' | 'pill';

export interface DevicePrefs {
  textSize: TextSize;
  tableDensity: TableDensity;
  accent: Accent;
  phoneBar: PhoneBar;
  /** Menos movimiento aunque el sistema no lo pida. */
  lessMotion: boolean;
  haptics: boolean;
  /** Las cifras de dinero salen tapadas hasta que se pide verlas (`uiStore.peeking`). */
  hideAmounts: boolean;
  dateStyle: DateStyle;
}

export const DEFAULT_PREFS: DevicePrefs = {
  textSize: 'normal',
  tableDensity: 'auto',
  accent: 'cuadra',
  phoneBar: 'center',
  lessMotion: false,
  haptics: true,
  hideAmounts: false,
  dateStyle: 'words',
};

const CHOICES: { [K in keyof DevicePrefs]: readonly DevicePrefs[K][] } = {
  textSize: ['normal', 'large', 'larger'],
  tableDensity: ['auto', 'compact', 'roomy'],
  accent: ['cuadra', 'space'],
  phoneBar: ['center', 'pill'],
  lessMotion: [true, false],
  haptics: [true, false],
  hideAmounts: [true, false],
  dateStyle: ['words', 'numbers', 'iso'],
};

/** Lo guardado puede ser de otra versión o estar tocado a mano: lo que no cumple vuelve a su valor de siempre. */
export function readPrefs(saved: unknown): DevicePrefs {
  const raw = (typeof saved === 'object' && saved !== null ? saved : {}) as Record<string, unknown>;
  return Object.fromEntries(
    (Object.keys(DEFAULT_PREFS) as (keyof DevicePrefs)[]).map((k) => [k, (CHOICES[k] as readonly unknown[]).includes(raw[k]) ? raw[k] : DEFAULT_PREFS[k]]),
  ) as unknown as DevicePrefs;
}

/** Pone en la página lo que las hojas de estilo leen (`tokens.css`) y avisa a las fechas y a la vibración. */
export function applyPrefs(prefs: DevicePrefs, doc: Document = document): void {
  const { dataset } = doc.documentElement;
  const mark = (key: 'text' | 'density' | 'accent' | 'motion', value: string | null) => {
    if (value === null) delete dataset[key];
    else dataset[key] = value;
  };
  mark('text', prefs.textSize === 'normal' ? null : prefs.textSize);
  mark('density', prefs.tableDensity === 'auto' ? null : prefs.tableDensity);
  mark('accent', prefs.accent === 'cuadra' ? null : prefs.accent);
  mark('motion', prefs.lessMotion ? 'less' : null);
  setHapticsOn(prefs.haptics);
  setDateStyle(prefs.dateStyle);
}

/** La tinta del espacio abierto, de la que sale el color de la app cuando se elige «Del espacio». */
export function applyAccentTint(tint: number, doc: Document = document): void {
  const n = Number.isInteger(tint) && tint >= 1 && tint <= 8 ? tint : 1;
  doc.documentElement.style.setProperty('--space-tint', `var(--tint-${n})`);
  doc.documentElement.style.setProperty('--space-tint-container', `var(--tint-${n}-container)`);
}
