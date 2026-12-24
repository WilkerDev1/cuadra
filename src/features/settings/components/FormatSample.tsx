// Lo que cambia, visto en lo propio: los últimos movimientos del espacio, escritos como se acaba de elegir.
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { SettingGroup, useInstallSetting, useSettingsSpace } from '../../../app/settings';
import { useUiStore } from '../../../app/state/uiStore';
import type { WorkspaceSummary } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, List, ListItem } from '../../../ui';

export function FormatSample() {
  const ws = useSettingsSpace();
  return ws === undefined ? null : <Sample ws={ws} />;
}

function Sample({ ws }: { ws: WorkspaceSummary }) {
  const t = useT();
  // Cómo se escribe no está en las filas: se mira para volver a escribirlas al cambiarlo.
  useInstallSetting('locale');
  useUiStore((s) => s.prefs.dateStyle);
  const rows = useCuadraQuery(queryDefs.transactions(ws.id, { period: { preset: 'all' }, kinds: ['income', 'expense'] }, { limit: 3, sort: { by: 'date', dir: 'desc' } })).data?.items;
  if (rows === undefined || rows.length === 0) return null;
  return (
    <SettingGroup title={t('settings.formats.sample')}>
      <List label={t('settings.formats.sample')}>
        {rows.map((r) => (
          <ListItem key={r.id} wrap title={r.description} meta={formatDate(r.date)} trailing={<AmountText minor={r.amountMinor} kind={r.kind} currency={ws.currency} />} />
        ))}
      </List>
    </SettingGroup>
  );
}
