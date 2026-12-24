// Los cierres para quien lleva las cuentas: de cuándo a cuándo, en cuánto quedó y con qué código. Los reabiertos, con su porqué.
import { formatCode, type PeriodClosing } from '../../../core';
import { ExportButton } from '../../../app/data/ExportButton';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useOpenDetail } from '../../../app/registry/inspector';
import { hrefFor } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Table } from '../../../ui';
import { closingSheets } from '../paper';
import { useClosingName } from '../names';

export function ClosingTable({ closings }: { closings: readonly PeriodClosing[] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const nameOf = useClosingName();
  const opened = useOpenDetail()?.split('/cierres/')[1]?.split('?')[0];
  const open = (c: PeriodClosing) => go(hrefFor({ type: 'closing', id: c.id }, ws));
  return (
    <Table
      caption={t('closing.title')}
      rows={closings}
      rowKey={(c) => c.id}
      selectedKey={opened ?? null}
      onRowClick={open}
      columns={[
        { key: 'name', header: t('closing.col.name'), grow: true, render: (c) => <span className="cls-name">{nameOf(c.throughDate)}</span> },
        { key: 'from', header: t('closing.col.from'), render: (c) => (c.fromDate === null ? '' : formatDate(c.fromDate)), hideStacked: true },
        { key: 'to', header: t('closing.col.to'), render: (c) => formatDate(c.throughDate), sortBy: (c) => c.throughDate },
        { key: 'balance', header: t('closing.col.balance'), align: 'end', numeric: true, render: (c) => <AmountText minor={c.run.balanceMinor} currency={currency} size="table" neutral />, sortBy: (c) => c.run.balanceMinor },
        { key: 'at', header: t('closing.col.at'), render: (c) => formatDate(c.closedAt.slice(0, 10)), hideStacked: true },
        { key: 'code', header: t('closing.col.code'), numeric: true, render: (c) => (c.code === null ? '' : formatCode(c.code)) },
        { key: 'state', header: t('closing.col.state'), render: (c) => (c.reopenedAt === null ? t('closing.state.closed') : t('closing.reopenedMeta', { reason: c.reopenReason ?? '' })) },
      ]}
    />
  );
}

export function ClosingExport({ closings }: { closings: readonly PeriodClosing[] }) {
  const t = useT();
  const currency = useCurrency();
  return <ExportButton source={{ name: t('closing.title'), sheets: async () => closingSheets(closings, currency, t) }} />;
}
