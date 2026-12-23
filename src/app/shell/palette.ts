// Paleta de comandos (Ctrl/⌘+K, DESIGN §5). Lógica pura: construye las entradas a partir del registro, del índice de
// Ajustes y de los espacios, y las encuentra igual que el buscador de Ajustes. El componente solo pinta y ejecuta `run`.
import type { LucideIcon } from 'lucide-react';
import type { Currency, Id, Minor, WorkspaceSummary } from '../../core';
import { normalizeSearch } from '../../core/text';
import { matchScore, rank } from '../registry/match';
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
  /** Texto a la derecha: tecla de atajo, saldo… */
  hint?: string;
  /** Palabras extra que también encuentran la entrada (ya traducidas o fijas). */
  keywords?: string[];
  icon?: LucideIcon;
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
  formatMoney: (minor: Minor, currency: Currency) => string;
  authEnabled: boolean;
  theme: ThemeChoice;
}

export function buildPaletteItems(src: PaletteSources): PaletteItem[] {
  const { t, wsId } = src;
  const items: PaletteItem[] = [];

  if (wsId !== undefined) {
    for (const action of src.quickActions) {
      items.push({
        id: `quick:${action.id}`,
        section: 'actions',
        label: t(action.labelKey),
        ...(action.shortcut === undefined ? {} : { hint: action.shortcut.toUpperCase() }),
        keywords: [t('common.fab.label')],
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
      ...(entry.goKey === undefined ? {} : { hint: `G ${entry.goKey.toUpperCase()}` }),
      keywords: [t('common.palette.section.go')],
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
        hint: t('common.module.turnOn', { name: t(`common.module.${hit.missing}`) }),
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
      hint: hit.path,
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
      space: { id: ws.id, name: ws.name, color: ws.color },
      hint: src.formatMoney(ws.balanceMinor, ws.currency),
      keywords: [ws.ownerName, t('common.palette.space')],
      run: { type: 'navigate', to: `/e/${ws.id}` },
    });
  }

  items.push(
    { id: 'app:new-space', section: 'app', label: t('common.palette.newSpace'), keywords: [t('common.palette.space')], run: { type: 'navigate', to: '/bienvenida' } },
    { id: 'app:all-spaces', section: 'app', label: t('common.palette.allSpaces'), keywords: [t('common.palette.space')], run: { type: 'navigate', to: '/' } },
  );
  for (const value of ['system', 'light', 'dark'] as const) {
    if (value === src.theme) continue;
    items.push({
      id: `theme:${value}`,
      section: 'app',
      label: t('common.palette.theme', { name: t(`common.theme.${value}`) }),
      keywords: [t('common.theme.label'), 'tema', 'apariencia'],
      run: { type: 'theme', value },
    });
  }
  items.push({ id: 'app:help', section: 'app', label: t('common.palette.shortcuts'), hint: '?', keywords: ['atajos', 'teclado'], run: { type: 'help' } });
  if (src.authEnabled) {
    items.push({ id: 'app:lock', section: 'app', label: t('common.palette.lock'), keywords: ['bloquear', 'contraseña', 'salir'], run: { type: 'lock' } });
  }
  return items;
}

const matchable = (item: PaletteItem) => ({ label: item.label, words: (item.keywords ?? []).join(', '), ...(item.section === 'settings' ? { path: item.hint } : {}) });
/** Puntuación: más alta = mejor. 0 = no coincide. */
export const scoreItem = (item: PaletteItem, query: string): number => matchScore(matchable(item), query);

export const MAX_RESULTS = 12;
/** Espacios que se ven en la paleta sin búsqueda. */
export const MAX_IDLE_WORKSPACES = 5;

/** Sin búsqueda: todo agrupado por sección. Con búsqueda: mejor puntuación primero, y a igualdad el orden de sección. */
export function filterPalette(items: readonly PaletteItem[], query: string, limit = MAX_RESULTS): PaletteItem[] {
  const sectionRank = (s: PaletteSection) => SECTION_ORDER.indexOf(s);
  const q = normalizeSearch(query);
  if (q === '') {
    const sorted = [...items].sort((a, b) => sectionRank(a.section) - sectionRank(b.section));
    // Sin búsqueda se muestran todas las acciones y pantallas y pocos espacios; los ajustes y lo demás salen al buscar.
    let spaces = 0;
    return sorted.filter((i) => {
      if (i.section === 'workspaces') return ++spaces <= MAX_IDLE_WORKSPACES;
      if (i.section === 'settings') return false;
      return i.section !== 'app' || i.id === 'app:new-space' || i.id === 'app:help';
    });
  }
  const inOrder = [...items].sort((a, b) => sectionRank(a.section) - sectionRank(b.section));
  return rank(inOrder, query, matchable, limit);
}

/** Secuencia visible de secciones, para pintar encabezados: agrupa consecutivos de la misma sección. */
export function groupBySection(items: readonly PaletteItem[]): Array<{ section: PaletteSection; items: PaletteItem[] }> {
  const groups: Array<{ section: PaletteSection; items: PaletteItem[] }> = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last !== undefined && last.section === item.section) last.items.push(item);
    else groups.push({ section: item.section, items: [item] });
  }
  return groups;
}
