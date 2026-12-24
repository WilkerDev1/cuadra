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
//     // dibuja el cuerpo. Dentro puede usar `useSheet()` para cerrar, volver un paso o avisar de «cambios sin guardar».
//     routes: [
//       { path: 'nuevo', scope: 'workspace', presentation: 'sheet', titleKey: 'capture.new.title',
//         lazy: () => import('./routes/QuickEntry') },                // el módulo exporta `Component`
//       { path: 'captura', scope: 'workspace', titleKey: 'capture.many.title',
//         lazy: () => import('./routes/Many') },
//     ],
//
//     // Navegación. La app tiene ocho destinos fijos (`destinations.ts`); una feature no crea destinos, registra
//     // SECCIONES dentro de uno. La sección de menor `order` es la pantalla a la que lleva el destino; si hay más de
//     // una, el shell pinta sus pestañas encima de la página. Un destino sin secciones no aparece.
//     // `tabKey` es el nombre corto de la pestaña; `goKey`, la `g` + letra del atajo.
//     nav: [
//       { id: 'capture', destination: 'movements', to: 'captura', labelKey: 'capture.nav', tab: false,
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
//     // Tarjetas de Inicio (las pinta `HomeCards`): las que diga el espacio, su plantilla o, si no, `defaultVisible`.
//     homeCards: [
//       { id: 'balance', titleKey: 'home.balance', order: 1, size: 'full', defaultVisible: true,
//         lazy: () => import('./cards/Balance') },                     // exporta `Component({ workspaceId })`
//     ],
//
//     // Módulo (`modules.ts`): con `flag` en la feature, o en una sola entrada de estas listas, lo suyo solo sale si el
//     // espacio lleva ese módulo. `uses: ['taxes']` si solo cambia algo por dentro; ahí se pregunta `useModule('taxes')`.
//     flag: 'invoices',
//
//     // Pantallas de Ajustes: salen en el índice, en su grupo, y las encuentran los dos buscadores. Cada una se pinta
//     // dentro de `<SettingsPage section="fields">` (app/settings). `useValue` es lo que hay puesto, a la derecha de la fila.
//     settingsSections: [
//       { id: 'fields', scope: 'workspace', group: 'space', labelKey: 'settings.sec.fields', wordsKey: 'settings.sec.fields.words',
//         icon: Tags, to: 'ajustes/campos', order: 60, useValue: useFieldCount },
//     ],
//     // Ajustes sueltos: se pintan con `<SettingRow id="appearance.theme" />` y se cambian también desde el buscador.
//     settings: [
//       { id: 'appearance.theme', section: 'appearance', labelKey: 'settings.theme', control: { kind: 'choice', options: […], use: useThemeSetting } },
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
import type { ComponentType, ReactNode } from 'react';
import type { Id } from '../../core';
import type { ModuleId } from './modules';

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
   * escritorio e inspector fijo en pantallas amplias; la página anterior queda detrás. `task`: una tarea con pasos, a
   * pantalla completa y sin el marco (`TaskFrame`); al cerrar se vuelve a la página de detrás. Las dos, solo en
   * `scope: 'workspace'`.
   */
  presentation?: 'page' | 'sheet' | 'task';
  /** Altura de la hoja inferior en móvil (50 / 85 / 100dvh). Por defecto `tall`. Solo con `presentation: 'sheet'`. */
  sheetHeight?: 'half' | 'tall' | 'full';
  /** Clave i18n del título: encabezado de la hoja y título del documento. */
  titleKey?: string;
  /**
   * Qué lista va detrás de una hoja abierta por enlace directo (`facturas`, relativo al espacio; `''` = inicio). Sin
   * decirlo es la página más cercana por arriba: `movimientos/:txId` → `movimientos`.
   */
  behind?: string;
  /** También se abre con el aparato prestado. No puede enseñar nada que no haya escrito quien lo tiene. */
  whileLent?: true;
  /**
   * Con algo escrito sin guardar, pedirle a la misma hoja otra cosa por la dirección (`?editar=`) pregunta antes. Sin esto
   * se cambia sin más: cobrarle a otro desde la lista de al lado.
   */
  keepsDraft?: true;
}

/** Lo que cada ruta lleva en `handle` (lo pone `router.tsx` a partir de `FeatureRoute`). */
export interface RouteHandle extends Pick<FeatureRoute, 'titleKey' | 'sheetHeight' | 'behind' | 'keepsDraft'> {
  presentation: 'page' | 'sheet' | 'task';
  /** La pantalla de una página, para pintarla también detrás de una hoja. */
  screen?: () => ComponentType;
  /** No hay pantalla en esa dirección: en la raíz lleva el marco del último espacio. */
  lost?: true;
}

/** Los ocho destinos de Cuadra, siempre en este orden (`destinations.ts` pone el nombre y el icono). */
export type DestinationId = 'home' | 'movements' | 'upcoming' | 'accounts' | 'people' | 'analysis' | 'control' | 'settings';

/** Una pantalla dentro de un destino. Siempre pertenece a un espacio. */
export interface NavEntry {
  id: string;
  destination: DestinationId;
  /** Relativo al espacio (`''` = inicio). */
  to: string;
  /** Otras rutas que son de esta pantalla aunque no cuelguen de `to`: el mayor y los asientos son de Libros. */
  covers?: readonly string[];
  /** Nombre de la pantalla: búsqueda, la puerta del espacio y atajos. */
  labelKey: string;
  /** Nombre corto en las pestañas del destino. Por defecto, `labelKey`. */
  tabKey?: string;
  /** `false`: no es pestaña. Se llega desde otro sitio (el ⋯ de la primera, Anotar) y desde la búsqueda. */
  tab?: false;
  icon: LucideIcon;
  /** Orden dentro del destino. La primera es a la que lleva el destino. */
  order: number;
  /** Tecla tras `g` para ir aquí: `g` y luego `i`/`m`/`c`/`r`. */
  goKey?: string;
  /** Solo con este módulo puesto. */
  flag?: ModuleId;
  /** Id de la sección que la contiene: se encuentra en la búsqueda y en la puerta del espacio, pero no lleva pestaña propia. */
  within?: string;
  /**
   * Solo se enseña cuando el libro tiene de esto: sin una sola pregunta, su pestaña estaría vacía. La dirección, la búsqueda,
   * los atajos y los enlaces la abren igual, y estando en ella la pestaña sale.
   */
  needs?: NavNeed;
}

export type NavNeed = 'questions';

/** Lo que ofrece el botón «Anotar» (FAB). */
export interface QuickAction {
  id: string;
  labelKey: string;
  icon: LucideIcon;
  tone: 'in' | 'out' | 'neutral';
  /** Relativo al espacio: `nuevo?tipo=entrada`. */
  to: string;
  order: number;
  /** Una letra, fuera de campos de texto: `e` entrada, `s` salida, `t` transferencia, `r` anotar varios. */
  shortcut?: string;
  /** Solo con este módulo puesto. */
  flag?: ModuleId;
}

/** `narrow`: una columna (móvil y su miniatura en Ajustes). `wide`: el panel de escritorio. */
export type HomeLayout = 'narrow' | 'wide';
export interface HomeCardProps {
  workspaceId: Id;
  layout: HomeLayout;
  /** El libro empieza: `blank`, sin un movimiento; `young`, con unos pocos. Solo le importa a lo que está de paso. */
  stage?: 'blank' | 'young';
}

export interface HomeCardDef {
  id: string;
  titleKey: string;
  order: number;
  /** En el panel de escritorio: `full` va en la columna ancha y `half` en la estrecha. */
  size: 'full' | 'half';
  /** Visible sin que el espacio ni su plantilla digan nada. */
  defaultVisible: boolean;
  /** Solo tiene sentido en los espacios de estas plantillas: en los demás ni sale ni se ofrece. */
  in?: readonly string[];
  /** Siempre la primera y no se quita: con ella Inicio nunca queda vacío. */
  pinned?: true;
  /** De paso: la pone la app mientras haga falta (lo que queda por poner), también en un libro en blanco. No se elige. */
  passing?: true;
  /** Necesita sitio: solo sale en el panel de escritorio. */
  wide?: true;
  /** Solo con este módulo puesto. */
  flag?: ModuleId;
  /** Si no tiene nada que decir, devuelve `null` y no ocupa sitio. */
  lazy: () => Promise<{ Component: ComponentType<HomeCardProps> }>;
}

/** Los tres grupos de Ajustes: lo de este espacio, traer y guardar, y la app en este aparato. */
export type SettingsGroupId = 'space' | 'carry' | 'app';

export interface SettingsSectionDef {
  id: string;
  scope: Scope;
  labelKey: string;
  icon: LucideIcon;
  to: string;
  order: number;
  /** Por defecto, `space` si es del espacio y `app` si no. */
  group?: SettingsGroupId;
  /** Cómo la buscaría la gente: palabras sueltas en una clave i18n. */
  wordsKey?: string;
  /** Es un hook: lo que hay puesto ahora, corto, para la derecha de su fila. `wsId` es el espacio del índice, si hay. */
  useValue?: (wsId: Id | undefined) => ReactNode;
  /** Se abre desde otra pantalla o buscándola; no sale en el índice. */
  unlisted?: true;
  /** `false` si en este aparato no serviría de nada (atajos sin teclado): ni en la lista ni buscándola. */
  available?: () => boolean;
  /** Solo con este módulo puesto; con varios, con cualquiera de ellos. */
  flag?: ModuleId | readonly ModuleId[];
}

/** Lo que se cambia en la propia fila, aquí y en el buscador. `use` es un hook: `[valor, guardar]`. */
export type SettingControl =
  | { kind: 'switch'; use: (wsId: Id | undefined) => readonly [boolean | undefined, (on: boolean) => void] }
  | {
      kind: 'choice';
      /** De 2 a 5 salen como `ButtonGroup`; más, como `Select`; con `picture` (un dibujo de lo que se elige), como piezas. */
      options: readonly { value: string; labelKey: string; icon?: LucideIcon; picture?: ComponentType }[];
      /** Nombre de un valor guardado que no está entre las opciones (`{n}`): sale como una más mientras siga puesto. */
      otherKey?: string;
      use: (wsId: Id | undefined) => readonly [string | undefined, (value: string) => void];
    };

/** Un ajuste suelto. Sin `control`, el buscador lleva a su pantalla. */
export interface SettingDef {
  id: string;
  /** Pantalla de Ajustes donde vive. */
  section: string;
  labelKey: string;
  /** Una consecuencia, en una línea. Solo si no se ve al cambiarlo. */
  hintKey?: string;
  wordsKey?: string;
  control?: SettingControl;
  /** `false` si en este aparato no serviría de nada (vibrar en un ordenador). */
  available?: () => boolean;
  flag?: ModuleId | readonly ModuleId[];
}

/** Lo que recibe la pantalla de bloqueo. Desbloquear/bloquear van por `useAuth()` de `app/data/hooks`. */
export interface LockScreenProps {
  /** `true` mientras el servicio de autenticación comprueba o resuelve un desbloqueo. */
  busy: boolean;
}

/** Punto de extensión de la Ola 3: la feature de autenticación aporta la pantalla de bloqueo a pantalla completa. */
export interface LockScreenDef {
  lazy: () => Promise<{ Component: ComponentType<LockScreenProps> }>;
  /** Lo único que se ve con el aparato prestado, además de las rutas `whileLent`. */
  lent?: () => Promise<{ Component: ComponentType }>;
}

/** Un campo que un módulo pone al anotar. */
export interface ModuleField {
  module: ModuleId;
  labelKey: string;
}

export interface FeatureModule {
  id: string;
  routes?: FeatureRoute[];
  nav?: NavEntry[];
  quickActions?: QuickAction[];
  homeCards?: HomeCardDef[];
  settingsSections?: SettingsSectionDef[];
  settings?: SettingDef[];
  /** Solo una feature debería registrarla; el shell usa la primera por orden de id. */
  lockScreen?: LockScreenDef;
  /** Toda la feature pertenece a este módulo: con él apagado no se enseña nada suyo. Sus rutas siguen abriendo. */
  flag?: ModuleId;
  /**
   * Módulos que solo cambian algo por dentro (campos de un formulario, una línea). Pregúntalos con `useModule(id)`. Con
   * `labelKey`, «Módulos» enseña qué campo es: `{ module: 'taxes', labelKey: 'capture.ncf' }`.
   */
  uses?: readonly (ModuleId | ModuleField)[];
}
