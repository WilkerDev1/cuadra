// Registro de features (ARCHITECTURE.md 5.2). Añadir una feature NO toca el shell: basta con exportar `feature`
// desde `src/features/<x>/index.ts`; `collect.ts` la descubre con `import.meta.glob`.
//
// ───────────────────────────── Cómo se registra una feature ─────────────────────────────
//
//   // src/features/capture/index.ts   (liviano: nada de importar pantallas; solo descriptores y `lazy`)
//   import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight, Rows3, BookOpen } from 'lucide-react';
//   import type { FeatureModule } from '../../app/registry/types';
//
//   export const feature: FeatureModule = {
//     id: 'capture',
//
//     // Rutas. `scope: 'workspace'` cuelga de /e/:wsId; `scope: 'root'` de /. `path: ''` = ruta índice del scope
//     // (la feature `home` reclama `''` en `workspace`; `workspaces` reclama `''` en `root`).
//     // `presentation: 'sheet'` → el SHELL pone el contenedor (hoja inferior en móvil, hoja lateral en
//     // tableta/escritorio, inspector fijo ≥ 1280 px), el botón Cerrar y el título (`titleKey`); el componente solo
//     // dibuja el cuerpo. Dentro puede usar `useSheet()` para cerrar o avisar de «cambios sin guardar».
//     routes: [
//       { path: 'nuevo', scope: 'workspace', presentation: 'sheet', titleKey: 'capture.new.title',
//         lazy: () => import('./routes/QuickEntry') },                // el módulo exporta `Component`
//       // `fab: false`: la pantalla ya tiene su acción principal y el botón flotante «Anotar» estorbaría (solo móvil).
//       { path: 'captura', scope: 'workspace', titleKey: 'capture.table.title', fab: false,
//         lazy: () => import('./routes/TableCapture') },
//     ],
//
//     // Navegación. La app tiene ocho destinos fijos (`destinations.ts`); una feature no crea destinos, registra
//     // SECCIONES dentro de uno. La sección de menor `order` es la pantalla a la que lleva el destino; si hay más de
//     // una, el shell pinta sus pestañas encima de la página. Un destino sin secciones no aparece.
//     // `tabKey` es el nombre corto de la pestaña; `goKey`, la `g` + letra del atajo.
//     nav: [
//       { id: 'capture', destination: 'movements', to: 'captura', labelKey: 'capture.nav', tabKey: 'common.section.capture',
//         icon: Rows3, order: 20 },
//     ],
//
//     // Botón «Anotar». `shortcut` es la tecla de una letra (solo fuera de campos).
//     quickActions: [
//       { id: 'in', labelKey: 'capture.in', icon: ArrowDownLeft, tone: 'in', to: 'nuevo?tipo=entrada', order: 1, shortcut: 'e' },
//       { id: 'out', labelKey: 'capture.out', icon: ArrowUpRight, tone: 'out', to: 'nuevo?tipo=salida', order: 2, shortcut: 's' },
//       { id: 'xfer', labelKey: 'capture.transfer', icon: ArrowLeftRight, tone: 'neutral', to: 'transferencia', order: 3, shortcut: 't' },
//     ],
//
//     // Tarjetas del inicio (las pinta la feature `home` en el orden de `home.cards`).
//     homeCards: [
//       { id: 'balance', titleKey: 'home.balance', order: 1, size: 'full', defaultVisible: true,
//         lazy: () => import('./cards/Balance') },                     // exporta `Component({ workspaceId })`
//     ],
//
//     // Secciones de Ajustes (índice de /e/:wsId/ajustes, página «Más» y búsqueda).
//     settingsSections: [
//       { id: 'fields', scope: 'workspace', labelKey: 'settings.fields', icon: BookOpen, to: 'ajustes/campos', order: 10 },
//     ],
//
//     // Pantalla de bloqueo a pantalla completa (solo UNA feature la define: `auth`). El shell la muestra cuando
//     // `cuadra.auth.status()` dice `enabled && locked`; mientras ninguna la registre, nunca se bloquea nada.
//     lockScreen: { lazy: () => import('./routes/LockScreen') },       // exporta `Component(props: LockScreenProps)`
//   };
//
// Contenido del inspector SIN ruta (por ejemplo, seleccionar una fila): usa `<InspectorPanel>` de
// `app/registry/inspector` (portal al inspector fijo ≥ 1280 px, hoja lateral o inferior en el resto).
//
// Reglas: ids únicos en todo el registro; `shortcut` y `goKey` únicos; las features no se importan entre sí.
import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { Id } from '../../core';

/** `workspace` → montado bajo `/e/:wsId`. */
export type Scope = 'root' | 'workspace';

export interface FeatureRoute {
  /** Relativo al scope: `cuentas/:accountId`. Cadena vacía = ruta índice. */
  path: string;
  scope: Scope;
  /** El módulo exporta `Component` (convención de React Router `lazy`). */
  lazy: () => Promise<{ Component: ComponentType }>;
  /**
   * `page` (por defecto): ocupa el área de contenido. `sheet`: hoja inferior en móvil, hoja lateral en tableta y
   * escritorio e inspector fijo en pantallas amplias; la página anterior queda detrás. Solo en `scope: 'workspace'`.
   */
  presentation?: 'page' | 'sheet';
  /** Altura de la hoja inferior en móvil (50 / 85 / 100dvh). Por defecto `tall`. Solo con `presentation: 'sheet'`. */
  sheetHeight?: 'half' | 'tall' | 'full';
  /** Clave i18n del título: encabezado de la hoja y título del documento. */
  titleKey?: string;
  /** `false`: sin el botón flotante «Anotar» en móvil, porque la pantalla ya tiene su acción principal. */
  fab?: false;
}

/** Los ocho destinos de Cuadra, siempre en este orden (`destinations.ts` pone el nombre y el icono). */
export type DestinationId = 'home' | 'movements' | 'upcoming' | 'accounts' | 'people' | 'analysis' | 'control' | 'settings';

/** Una pantalla dentro de un destino. Siempre pertenece a un espacio. */
export interface NavEntry {
  id: string;
  destination: DestinationId;
  /** Relativo al espacio (`''` = inicio). */
  to: string;
  /** Nombre de la pantalla: búsqueda, página «Más» y atajos. */
  labelKey: string;
  /** Nombre corto en las pestañas del destino. Por defecto, `labelKey`. */
  tabKey?: string;
  icon: LucideIcon;
  /** Orden dentro del destino. La primera es a la que lleva el destino. */
  order: number;
  /** Tecla tras `g` para ir aquí: `g` y luego `i`/`m`/`c`/`r`. */
  goKey?: string;
}

/** Lo que ofrece el botón «Anotar» (FAB). */
export interface QuickAction {
  id: string;
  labelKey: string;
  icon: LucideIcon;
  tone: 'in' | 'out' | 'neutral';
  /** Relativo al espacio: `nuevo?tipo=entrada`. */
  to: string;
  order: number;
  /** Una letra, fuera de campos de texto: `e` entrada, `s` salida, `t` transferencia, `r` ráfaga. */
  shortcut?: string;
}

export interface HomeCardDef {
  id: string;
  titleKey: string;
  order: number;
  size: 'full' | 'half';
  defaultVisible: boolean;
  lazy: () => Promise<{ Component: ComponentType<{ workspaceId: Id }> }>;
}

export interface SettingsSectionDef {
  id: string;
  scope: Scope;
  labelKey: string;
  icon: LucideIcon;
  to: string;
  order: number;
}

/** Lo que recibe la pantalla de bloqueo. Desbloquear/bloquear van por `useAuth()` de `app/data/hooks`. */
export interface LockScreenProps {
  /** `true` mientras el servicio de autenticación comprueba o resuelve un desbloqueo. */
  busy: boolean;
}

/** Punto de extensión de la Ola 3: la feature de autenticación aporta la pantalla de bloqueo a pantalla completa. */
export interface LockScreenDef {
  lazy: () => Promise<{ Component: ComponentType<LockScreenProps> }>;
}

export interface FeatureModule {
  id: string;
  routes?: FeatureRoute[];
  nav?: NavEntry[];
  quickActions?: QuickAction[];
  homeCards?: HomeCardDef[];
  settingsSections?: SettingsSectionDef[];
  /** Solo una feature debería registrarla; el shell usa la primera por orden de id. */
  lockScreen?: LockScreenDef;
  /** Feature desactivable por espacio en el futuro. */
  flag?: string;
}
