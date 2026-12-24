import { flushSync } from 'react-dom';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Id } from '../../core';
import type { ExportFormat } from '../data/ExportButton';
import type { SpaceProfile } from '../data/spaceProfile';
import { applyLessMotion } from './lessMotion';
import { applyAccentTint, applyPrefs, DEFAULT_PREFS, readPrefs, type DevicePrefs } from './prefs';
import { applyTheme } from './theme';
import { setAmountsHidden } from '../../ui/domain/hidden';

export type ThemeChoice = 'system' | 'light' | 'dark';

export interface Toast {
  id: number;
  /** Clave i18n del mensaje. */
  message: string;
  /** Parámetros de interpolación del mensaje. */
  params?: Record<string, string | number>;
  /** De qué habla. El nuevo sustituye al que siga en pantalla sobre lo mismo: rellenar seis datos no apila seis avisos. */
  about?: string;
  /** `warn`: aviso que no exige acción (errores traducidos de una mutación). */
  tone?: 'info' | 'warn';
  undo?: () => void;
  /** Otra acción que no es deshacer. `label` es una clave i18n. */
  action?: { label: string; run: () => void };
}

/** Superficies que se abren desde atajos o botones de distintas partes del shell. */
export type Overlay = 'palette' | 'help' | 'fab';

export interface UiState {
  theme: ThemeChoice;
  lastWorkspaceId: Id | null;
  toasts: Toast[];
  overlay: Overlay | null;
  /** Hay una versión nueva del service worker lista para activarse. */
  updateReady: boolean;
  applyUpdate: (() => void) | null;
  /** Atajos de una sola tecla (n, e, s, t, /, ?, g + letra). Se pueden apagar (WCAG 2.1.4). */
  singleKeyShortcuts: boolean;
  setSingleKeyShortcuts(on: boolean): void;
  /** Riel abierto (con nombres al lado) o plegado. `null`: según el ancho, abierto desde 1280 px. */
  railOpen: boolean | null;
  setRailOpen(open: boolean): void;
  /** Perfil de cada espacio la última vez que se abrió: el marco se pinta sin esperar a la base. */
  profiles: Record<Id, SpaceProfile>;
  rememberProfile(id: Id, profile: SpaceProfile): void;
  /** Con qué se exportó la última vez: es lo que `ExportButton` deja a la vista. */
  exportAs: ExportFormat;
  setExportAs(format: ExportFormat): void;
  /** Movimientos a lo ancho: por días o en tabla. Es del aparato: quien lleva los libros la quiere siempre en tabla. */
  movementsAs: 'days' | 'table';
  setMovementsAs(as: 'days' | 'table'): void;
  setTheme(theme: ThemeChoice): void;
  /** Lo demás de Apariencia, Formatos y Seguridad que es de este aparato. */
  prefs: DevicePrefs;
  setPref<K extends keyof DevicePrefs>(key: K, value: DevicePrefs[K]): void;
  /** Con los montos escondidos, la persona pidió verlos. Dura lo que la app esté delante. */
  peeking: boolean;
  setPeeking(on: boolean): void;
  /** El aparato está prestado (lo dice `cuadra.auth`): los montos van tapados y no se pueden destapar. */
  lent: boolean;
  setLent(on: boolean): void;
  /** Tinta (1 a 8) del último espacio abierto, para pintar con ella desde el primer instante. */
  accentTint: number;
  setAccentTint(tint: number): void;
  setLastWorkspaceId(id: Id | null): void;
  pushToast(toast: Omit<Toast, 'id'>): number;
  dismissToast(id: number): void;
  setUpdateReady(apply: (() => void) | null): void;
  openOverlay(overlay: Overlay): void;
  closeOverlay(overlay?: Overlay): void;
}

let toastSeq = 0;

function safeStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      theme: 'system',
      lastWorkspaceId: null,
      toasts: [],
      overlay: null,
      updateReady: false,
      applyUpdate: null,
      singleKeyShortcuts: true,
      setSingleKeyShortcuts: (singleKeyShortcuts) => set({ singleKeyShortcuts }),
      railOpen: null,
      setRailOpen: (railOpen) => set({ railOpen }),
      profiles: {},
      rememberProfile: (id, profile) => set((s) => (JSON.stringify(s.profiles[id]) === JSON.stringify(profile) ? s : { profiles: { ...s.profiles, [id]: profile } })),
      exportAs: 'xlsx',
      setExportAs: (exportAs) => set({ exportAs }),
      movementsAs: 'days',
      setMovementsAs: (movementsAs) => set({ movementsAs }),
      setTheme: (theme) => set({ theme }),
      prefs: DEFAULT_PREFS,
      setPref: (key, value) => set((s) => ({ prefs: { ...s.prefs, [key]: value }, ...(key === 'hideAmounts' ? { peeking: false } : {}) })),
      peeking: false,
      setPeeking: (peeking) => set({ peeking }),
      lent: false,
      // Los avisos de quien lo presta llevan «Deshacer»: no se quedan para el siguiente.
      setLent: (lent) => set((s) => (s.lent === lent ? s : lent ? { lent, toasts: [], overlay: null } : { lent })),
      accentTint: 1,
      setAccentTint: (accentTint) => set((s) => (s.accentTint === accentTint ? s : { accentTint })),
      setLastWorkspaceId: (lastWorkspaceId) => set({ lastWorkspaceId }),
      pushToast: (toast) => {
        toastSeq += 1;
        const id = toastSeq;
        set((s) => ({ toasts: [...s.toasts.filter((x) => toast.about === undefined || x.about !== toast.about), { ...toast, id }] }));
        return id;
      },
      dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
      setUpdateReady: (applyUpdate) => set({ updateReady: applyUpdate !== null, applyUpdate }),
      openOverlay: (overlay) => set({ overlay }),
      closeOverlay: (overlay) => set((s) => (overlay === undefined || s.overlay === overlay ? { overlay: null } : s)),
    }),
    {
      name: 'cuadra-2.ui',
      version: 1,
      partialize: (s) => ({ theme: s.theme, lastWorkspaceId: s.lastWorkspaceId, singleKeyShortcuts: s.singleKeyShortcuts, railOpen: s.railOpen, profiles: s.profiles, exportAs: s.exportAs, movementsAs: s.movementsAs, prefs: s.prefs, accentTint: s.accentTint }),
      merge: (saved, current) => {
        const from = (saved ?? {}) as Partial<UiState>;
        return { ...current, ...from, prefs: readPrefs(from.prefs) };
      },
      storage: {
        getItem: (name) => {
          try {
            const raw = safeStorage()?.getItem(name);
            return raw === null || raw === undefined ? null : JSON.parse(raw);
          } catch {
            return null;
          }
        },
        setItem: (name, value) => {
          try {
            safeStorage()?.setItem(name, JSON.stringify(value));
          } catch {
            /* almacenamiento no disponible: la preferencia solo vive en esta sesión */
          }
        },
        removeItem: (name) => {
          try {
            safeStorage()?.removeItem(name);
          } catch {
            /* nada que hacer */
          }
        },
      },
    },
  ),
);

const hides = ({ lent, prefs, peeking }: UiState): boolean => lent || (prefs.hideAmounts && !peeking);

// El tema y las preferencias se aplican nada más cargar el módulo (antes de que la base abra) y con cada cambio: sin
// parpadeo de claro a oscuro ni letra que crece delante de ti.
if (typeof document !== 'undefined') {
  const { theme, prefs, accentTint } = useUiStore.getState();
  applyTheme(theme);
  applyAccentTint(accentTint);
  applyPrefs(prefs);
  if (prefs.lessMotion) applyLessMotion(true);
  setAmountsHidden(prefs.hideAmounts);
  useUiStore.subscribe((state, prev) => {
    if (state.theme !== prev.theme) applyTheme(state.theme);
    if (state.accentTint !== prev.accentTint) applyAccentTint(state.accentTint);
    if (state.prefs !== prev.prefs) applyPrefs(state.prefs);
    setAmountsHidden(hides(state));
    if (state.prefs.lessMotion !== prev.prefs.lessMotion) applyLessMotion(state.prefs.lessMotion);
  });
  // Al irse de la app vuelven a taparse: quien la abra después no se encuentra las cifras a la vista.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && useUiStore.getState().peeking) useUiStore.getState().setPeeking(false);
  });
  // Un informe impreso sin cifras no sirve: el papel sale entero.
  window.addEventListener('beforeprint', () => flushSync(() => setAmountsHidden(useUiStore.getState().lent)));
  window.addEventListener('afterprint', () => setAmountsHidden(hides(useUiStore.getState())));
}
