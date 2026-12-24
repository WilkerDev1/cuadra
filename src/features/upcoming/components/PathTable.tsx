// El camino del saldo en números: los días en que cambia, con lo que entra, lo que sale y cómo acaba cada uno.
import { useState } from 'react';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useCurrency, useWorkspace } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import type { ForecastView, Minor, Sheet } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, sortRows, Table, type TableColumn, type TableSort } from '../../../ui';
import { pathLines, type PathLine } from '../logic/table';

export interface PathTableProps {
  view: ForecastView;
  /** Sin el cambio que se prueba. */
  before?: ForecastView | undefined;
}

export function PathExport({ view, before }: PathTableProps) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { data: workspace } = useWorkspace();
  const money = (key: string, header: string) => ({ key, header, type: 'money' as const, width: 16 });
  const sheet: Sheet = {
    name: t('upcoming.projection'),
    currency,
    columns: [
      { key: 'date', header: t('upcoming.col.date'), type: 'date', width: 12 }, money('in', t('upcoming.col.in')), money('out', t('upcoming.col.out')), money('left', t('upcoming.col.left')),
      ...(before === undefined ? [] : [money('was', t('upcoming.col.was'))]),
    ],
    rows: pathLines(view, before).map((l) => [l.date, l.inMinor || null, l.outMinor || null, l.balanceMinor, ...(before === undefined ? [] : [l.wasMinor])]),
  };
  const source: ExportSource = { name: `${t('upcoming.projection.file', { space: workspace?.name ?? '' })} ${today}`, sheets: () => Promise.resolve([sheet]) };
  return <ExportButton source={source} />;
}

export function PathTable({ view, before }: PathTableProps) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const [sort, setSort] = useState<TableSort | null>(null);
  const lines = pathLines(view, before);
  const money = (minor: Minor | null) => (minor === null ? '' : <AmountText minor={minor} currency={currency} size="table" neutral symbol={false} />);
  const sum = (key: 'inMinor' | 'outMinor') => money(lines.reduce((n, l) => n + l[key], 0));
  const columns: TableColumn<PathLine>[] = [
    {
      key: 'date', header: t('upcoming.col.date'), grow: true, sortBy: (l) => l.date,
      render: (l) => <span className="nowrap">{l.date === today ? t('ui.date.today') : formatShortDate(l.date, today)}{l.lowest ? <span className="t-meta"> · {t('upcoming.col.lowest')}</span> : null}</span>,
    },
    { key: 'in', header: t('upcoming.col.in'), align: 'end', numeric: true, sortBy: (l) => l.inMinor || null, footer: sum('inMinor'), render: (l) => money(l.inMinor || null) },
    { key: 'out', header: t('upcoming.col.out'), align: 'end', numeric: true, sortBy: (l) => l.outMinor || null, footer: sum('outMinor'), render: (l) => money(l.outMinor || null) },
    { key: 'left', header: t('upcoming.col.left'), align: 'end', numeric: true, sortBy: (l) => l.balanceMinor, render: (l) => money(l.balanceMinor) },
    ...(before === undefined ? [] : [{ key: 'was', header: t('upcoming.col.was'), align: 'end', numeric: true, sortBy: (l: PathLine) => l.wasMinor, render: (l: PathLine) => money(l.wasMinor) } satisfies TableColumn<PathLine>]),
  ];
  return <Table className="up-table" variant="summary" caption={t('upcoming.projection')} columns={columns} rows={sortRows(lines, columns, sort)} rowKey={(l) => l.date} sort={sort} onSort={setSort} footer />;
}
