// Los atajos que de verdad hay, sacados del registro: los pintan la hoja «?» y la pantalla de Ajustes.
import type { NavEntry, QuickAction } from '../registry/types';
import type { ShownList } from '../state/listKeys';

/** Cada fila es una combinación y su etiqueta (clave i18n). */
export interface ShortcutHelpRow {
  keys: string[];
  labelKey: string;
  /** Una u otra: no se pulsan seguidas. */
  either?: boolean;
}

export function buildShortcutHelp(ctx: { quickActions: readonly QuickAction[]; goEntries: readonly NavEntry[]; list?: ShownList | null }): ShortcutHelpRow[] {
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
  if (ctx.list != null) {
    rows.push({ keys: ['J'], labelKey: 'common.shortcuts.rowDown' }, { keys: ['K'], labelKey: 'common.shortcuts.rowUp' });
    if (ctx.list.accepts) rows.push({ keys: ['↓', '↑'], either: true, labelKey: 'common.shortcuts.arrows' }, { keys: ['Enter'], labelKey: 'common.shortcuts.accept' });
    if (ctx.list.marks) rows.push({ keys: ['X'], labelKey: 'common.shortcuts.mark' }, { keys: ['Ctrl', 'A'], labelKey: 'common.shortcuts.markAll' });
    for (const key of ctx.list.actions) rows.push({ keys: [key.toUpperCase()], labelKey: `common.shortcuts.row.${key}` });
  }
  rows.push({ keys: ['?'], labelKey: 'common.shortcuts.help' });
  return rows;
}
