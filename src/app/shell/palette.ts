// Lo de la app que se encuentra en Buscar (DESIGN §5): acciones, pantallas, ajustes, espacios, tema, bloquear y atajos.
// Lógica pura: sale del registro, del índice de Ajustes y de los espacios, y se encuentra como en el buscador de Ajustes.
// Lo del libro no pasa por aquí: lo trae `useSearch`, y `searchView` los junta.
import { House, Keyboard, LayoutGrid, Lock, Monitor, Moon, Plus, Sun, type LucideIcon } from 'lucide-react';
import type { Currency, Id, Minor, WorkspaceSummary } from '../../core';
import { normalizeSearch } from '../../core/text';
import { matchReason, matchScore, type Reason } from '../registry/match';
import type { ModuleId } from '../registry/modules';
import type { NavEntry, QuickAction } from '../registry/types';
import type { SettingsHit } from '../settings/index-model';
import type { ThemeChoice } from '../state/uiStore';
import { resolveTo } from '../registry/links';

export type PaletteSection = 'actions' | 'go' | 'settings' | 'workspaces' | 'app';

/** Qué hacer al elegirla. Datos, no funciones: así se prueba y no retiene cierres. */
export type PaletteRun =
  /** `setting`: el ajuste que se señala al llegar. */
  | { type: 'navigate'; to: string; setting?: string }
  | { type: 'theme'; value: ThemeChoice }
  | { type: 'module'; id: ModuleId; on: boolean }
  | { type: 'lock' }
  | { type: 'help' };

export interface PaletteItem {
  id: string;
  section: PaletteSection;
  /** Ya traducido. */
  label: string;
  /** Dónde está o qué hace falta: «La app», «Activar Facturas». */
  where?: string;
  /** La tecla que hace lo mismo: solo se enseña a quien tiene teclado. */
  keys?: string;
  /** El saldo de un espacio. */
  amount?: { minor: Minor; currency: Currency };
  /** Otras maneras de decirlo (ya traducidas o fijas). */
  keywords?: string[];
  icon: LucideIcon;
  /** Un espacio lleva su distintivo en lugar de icono. */
  space?: Pick<WorkspaceSummary, 'id' | 'name' | 'color'>;
  tone?: QuickAction['tone'];
  run: PaletteRun;
}

export const SECTION_ORDER: readonly PaletteSection[] = ['actions', 'go', 'settings', 'workspaces', 'app'];

export interface PaletteSources {
  t: (key: string, params?: Record<string, string | number>) => string;
  wsId: Id | undefined;
  quickActions: readonly QuickAction[];
  /** Las secciones de los destinos del espacio actual. */
  nav: readonly NavEntry[];
  /** El índice de Ajustes, el mismo de su buscador: pantallas, ajustes sueltos y módulos. */
  settings?: readonly SettingsHit[];
  /** Los módulos puestos: los demás se activan desde aquí. */
  on?: readonly ModuleId[];
  workspaces: readonly WorkspaceSummary[];
  authEnabled: boolean;
  theme: ThemeChoice;
}

const THEME_ICON: Record<ThemeChoice, LucideIcon> = { system: Monitor, light: Sun, dark: Moon };

export function buildPaletteItems(src: PaletteSources): PaletteItem[] {
  const { t, wsId } = src;
  const items: PaletteItem[] = [];

  if (wsId !== undefined) {
    for (const action of src.quickActions) {
      items.push({
        id: `quick:${action.id}`,
        section: 'actions',
        label: t(action.labelKey),
        where: t('common.fab.label'),
        ...(action.shortcut === undefined ? {} : { keys: action.shortcut.toUpperCase() }),
        icon: action.icon,
        tone: action.tone,
        run: { type: 'navigate', to: resolveTo('workspace', action.to, wsId) },
      });
    }
  }

  const seen = new Set<string>();
  for (const entry of wsId === undefined ? [] : src.nav) {
    const to = resolveTo('workspace', entry.to, wsId);
    if (seen.has(to)) continue;
    seen.add(to);
    items.push({
      id: `go:${entry.id}`,
      section: 'go',
      label: t(entry.labelKey),
      ...(entry.goKey === undefined ? {} : { keys: `G ${entry.goKey.toUpperCase()}` }),
      keywords: [t('common.palette.go')],
      icon: entry.icon,
      run: { type: 'navigate', to },
    });
  }

  for (const hit of src.settings ?? []) {
    if (hit.kind === 'module') {
      const on = src.on?.includes(hit.module.id) === true;
      items.push({
        id: `module:${hit.module.id}`,
        section: 'settings',
        label: t(on ? 'common.module.turnOff' : 'common.module.turnOn', { name: hit.label }),
        where: hit.path,
        keywords: [hit.words],
        icon: hit.icon,
        run: { type: 'module', id: hit.module.id, on: !on },
      });
      continue;
    }
    // Lo que pide un módulo apagado se encuentra, y elegirlo lo enciende.
    if (hit.missing !== null) {
      items.push({
        id: hit.key,
        section: 'settings',
        label: hit.label,
        where: t('common.module.turnOn', { name: t(`common.module.${hit.missing}`) }),
        keywords: [hit.words],
        icon: hit.icon,
        run: { type: 'module', id: hit.missing, on: true },
      });
      continue;
    }
    const to = resolveTo(hit.section.scope, hit.section.to, wsId);
    if (hit.kind === 'section' && seen.has(to)) continue;
    items.push({
      id: hit.key,
      section: 'settings',
      label: hit.label,
      where: hit.path,
      keywords: [hit.words],
      icon: hit.icon,
      run: { type: 'navigate', to, ...(hit.kind === 'setting' ? { setting: hit.def.id } : {}) },
    });
  }

  for (const ws of src.workspaces) {
    if (ws.archivedAt !== null) continue;
    items.push({
      id: `ws:${ws.id}`,
      section: 'workspaces',
      label: ws.name,
      ...(ws.ownerName === '' || ws.ownerName === ws.name ? {} : { where: ws.ownerName }),
      icon: House,
      space: { id: ws.id, name: ws.name, color: ws.color },
      amount: { minor: ws.balanceMinor, currency: ws.currency },
      keywords: [t('common.palette.space')],
      run: { type: 'navigate', to: `/e/${ws.id}` },
    });
  }

  items.push(
    { id: 'app:new-space', section: 'app', label: t('common.palette.newSpace'), icon: Plus, keywords: [t('common.palette.space')], run: { type: 'navigate', to: '/bienvenida' } },
    { id: 'app:all-spaces', section: 'app', label: t('common.palette.allSpaces'), icon: LayoutGrid, keywords: [t('common.palette.space')], run: { type: 'navigate', to: '/' } },
  );
  for (const value of ['system', 'light', 'dark'] as const) {
    if (value === src.theme) continue;
    items.push({
      id: `theme:${value}`,
      section: 'app',
      label: t('common.palette.theme', { name: t(`common.theme.${value}`) }),
      icon: THEME_ICON[value],
      keywords: ['tema', t(`common.palette.themeWords.${value}`)],
      run: { type: 'theme', value },
    });
  }
  items.push({ id: 'app:help', section: 'app', label: t('common.palette.shortcuts'), icon: Keyboard, keys: '?', run: { type: 'help' } });
  if (src.authEnabled) {
    items.push({ id: 'app:lock', section: 'app', label: t('common.palette.lock'), icon: Lock, keywords: ['contraseña', 'salir'], run: { type: 'lock' } });
  }
  return items;
}

const matchable = (item: PaletteItem) => ({ label: item.label, words: (item.keywords ?? []).join(', '), path: item.where });

export interface AppHit extends Reason {
  item: PaletteItem;
  /** Se llama exactamente así: va por delante de lo del libro. */
  whole: boolean;
}

/** Con dos o tres letras, otra manera de decirlo cuenta si es la palabra entera: «iva» sí; «pan» no trae lo de «pantalla». */
const SHORT = 3;
const isWord = (said: string, phrase: string) => normalizeSearch(phrase).split(/[^\p{L}\p{N}]+/u).includes(said);

/**
 * Lo de la app que coincide. Primero lo que se llama como lo escrito, luego lo que lo dice en su nombre o en su sitio y,
 * al final, lo que solo coincide por otra manera de decirlo, que lleva cuál (`via`).
 */
export function findInApp(items: readonly PaletteItem[], query: string, limit = Infinity): AppHit[] {
  const said = normalizeSearch(query);
  if (said === '') return [];
  const weight = (h: AppHit) => (h.whole ? 0 : h.named ? 1 : h.via === null ? 2 : 3);
  const order = (h: AppHit) => SECTION_ORDER.indexOf(h.item.section);
  return items
    .map((item) => ({ item, score: matchScore(matchable(item), query) }))
    .filter((x) => x.score > 0)
    .map(({ item, score }) => ({ score, hit: { item, whole: normalizeSearch(item.label) === said, ...matchReason(matchable(item), query) } satisfies AppHit }))
    .filter(({ hit }) => hit.via === null || said.length > SHORT || isWord(said, hit.via))
    .sort((a, b) => weight(a.hit) - weight(b.hit) || b.score - a.score || order(a.hit) - order(b.hit))
    .slice(0, limit)
    .map((x) => x.hit);
}
