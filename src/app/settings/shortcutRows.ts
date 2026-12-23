// Los atajos que de verdad hay, sacados del registro: los pintan la hoja «?» y la pantalla de Ajustes.
import type { NavEntry, QuickAction } from '../registry/types';

/** Cada fila es una combinación y su etiqueta (clave i18n). */
export interface ShortcutHelpRow {
  keys: string[];
  labelKey: string;
}

export function buildShortcutHelp(ctx: { quickActions: readonly QuickAction[]; goEntries: readonly NavEntry[] }): ShortcutHelpRow[] {
  const rows: ShortcutHelpRow[] = [
    { keys: ['Ctrl', 'K'], labelKey: 'common.shortcuts.palette' },
    { keys: ['/'], labelKey: 'common.shortcuts.search' },
    { keys: ['N'], labelKey: 'common.shortcuts.new' },
  ];
  for (const action of ctx.quickActions) {
    if (action.shortcut !== undefined) rows.push({ keys: [action.shortcut.toUpperCase()], labelKey: action.labelKey });
  }
  for (const entry of ctx.goEntries) {
    if (entry.goKey !== undefined) rows.push({ keys: ['G', entry.goKey.toUpperCase()], labelKey: entry.labelKey });
  }
  rows.push({ keys: ['?'], labelKey: 'common.shortcuts.help' });
  return rows;
}
