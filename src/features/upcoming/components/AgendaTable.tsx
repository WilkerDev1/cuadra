// La agenda en tabla, para quien lleva la contabilidad: cada cosa con lo que entra, lo que sale y el saldo con que acaba su
// día. Se ordena por cualquier columna y se exporta como se ve.
import { useState } from 'react';
import { itemPath } from '../../../app/data/agendaPath';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useCurrency, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { ForecastItem, Minor, Sheet } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, sortRows, Table, tap, type TableColumn, type TableSort } from '../../../ui';
import type { AgendaDay } from '../logic/days';
import { tableRows, type AgendaLine } from '../logic/table';
import { useFrom } from './AgendaRow';

function useLines(items: readonly ForecastItem[], days: readonly AgendaDay[]): AgendaLine[] {
  const from = useFrom();
  return tableRows(items, days, (i) => from(i) ?? '');
}

export function AgendaExport({ items, days }: { items: readonly ForecastItem[]; days: readonly AgendaDay[] }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { data: workspace } = useWorkspace();
  const lines = useLines(items, days);
  const col = (key: string, header: string, type: 'text' | 'money' | 'date', width: number) => ({ key, header, type, width });
  const sheet: Sheet = {
    name: t('upcoming.agenda'),
    currency,
    columns: [
      col('date', t('upcoming.col.date'), 'date', 12), col('what', t('upcoming.col.what'), 'text', 36), col('from', t('upcoming.col.from'), 'text', 24),
      col('in', t('upcoming.col.in'), 'money', 16), col('out', t('upcoming.col.out'), 'money', 16), col('left', t('upcoming.col.left'), 'money', 16), col('state', t('upcoming.col.state'), 'text', 12),
    ],
    rows: lines.map((l) => [l.date, l.what, l.from, l.inMinor || null, l.outMinor || null, l.leftMinor, [l.late ? t('upcoming.group.overdue') : '', l.about ? t('upcoming.about') : ''].filter(Boolean).join(', ')]),
  };
  const source: ExportSource = { name: `${t('upcoming.table.file', { space: workspace?.name ?? '' })} ${today}`, sheets: () => Promise.resolve([sheet]) };
  return <ExportButton source={source} disabled={items.length === 0} />;
}

export function AgendaTable({ items, days, selected }: { items: readonly ForecastItem[]; days: readonly AgendaDay[]; selected: string | null }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const [sort, setSort] = useState<TableSort | null>(null);
  const lines = useLines(items, days);
  const money = (minor: Minor | null, about = false) =>
    minor === null || minor === 0 ? '' : <span className="nowrap">{about ? <span className="t-meta">{t('upcoming.about')} </span> : null}<AmountText minor={minor} currency={currency} size="table" neutral symbol={false} /></span>;
  const sum = (key: 'inMinor' | 'outMinor') => <AmountText minor={lines.reduce((n, l) => n + l[key], 0)} currency={currency} size="table" neutral symbol={false} />;
  const columns: TableColumn<AgendaLine>[] = [
    { key: 'date', header: t('upcoming.col.date'), sortBy: (l) => l.date, render: (l) => <span className="nowrap" data-late={l.late || undefined}>{formatShortDate(l.date, today)}</span> },
    {
      key: 'what', header: t('upcoming.col.what'), grow: true, sortBy: (l) => l.what,
      render: (l) => {
        const path = itemPath(l.item, ws);
        return path === null ? <span className="truncate">{l.what}</span> : <a className="up-link truncate" href={hrefOf(path)} onClick={tap(() => go(path))}>{l.what}</a>;
      },
    },
    { key: 'from', header: t('upcoming.col.from'), sortBy: (l) => l.from || null, render: (l) => l.from },
    { key: 'in', header: t('upcoming.col.in'), align: 'end', numeric: true, sortBy: (l) => l.inMinor || null, footer: sum('inMinor'), render: (l) => money(l.inMinor, l.about) },
    { key: 'out', header: t('upcoming.col.out'), align: 'end', numeric: true, sortBy: (l) => l.outMinor || null, footer: sum('outMinor'), render: (l) => money(l.outMinor, l.about) },
    { key: 'left', header: t('upcoming.col.left'), align: 'end', numeric: true, sortBy: (l) => l.leftMinor, render: (l) => money(l.leftMinor) },
  ];
  return (
    <Table
      className="up-table"
      variant="summary"
      caption={t('upcoming.agenda')}
      columns={columns}
      rows={sortRows(lines, columns, sort)}
      rowKey={(l) => l.item.key}
      selectedKey={selected}
      sort={sort}
      onSort={setSort}
      footer
      onRowClick={(l) => {
        const path = itemPath(l.item, ws);
        if (path !== null) go(path);
      }}
    />
  );
}
