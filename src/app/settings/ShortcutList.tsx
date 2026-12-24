import { useT } from '../../i18n';
import { normalizeSearch } from '../../core/text';
import { useNav, useQuickActions } from '../registry/hooks';
import type { ShownList } from '../state/listKeys';
import { buildShortcutHelp } from './shortcutRows';

/** Los atajos de teclado, con lo que lleva el espacio y la lista que haya detrás. `query` deja solo los que coinciden. */
export function ShortcutList({ wsId, query = '', list = null }: { wsId: string | undefined; query?: string; list?: ShownList | null }) {
  const t = useT();
  const quickActions = useQuickActions(wsId);
  const nav = useNav(wsId);
  const q = normalizeSearch(query);
  const rows = buildShortcutHelp({ list, quickActions: wsId === undefined ? [] : quickActions, goEntries: wsId === undefined ? [] : nav }).filter(
    (r) => q === '' || normalizeSearch(`${t(r.labelKey)} ${r.keys.join(' ')}`).includes(q),
  );
  if (rows.length === 0) return <p className="ajhits__none">{t('common.settings.none', { query: query.trim() })}</p>;
  return (
    <dl className="shortcut-list">
      {rows.map((row) => (
        <div key={row.keys.join('+') + row.labelKey} className="shortcut-list__row">
          <dt>{t(row.labelKey)}</dt>
          <dd>
            {row.keys.map((key, i) => (
              <span key={i}>
                {i === 0 ? null : row.either === true ? ' ' : <span className="shortcut-list__then"> {t('common.shortcuts.then')} </span>}
                <kbd>{key}</kbd>
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}
