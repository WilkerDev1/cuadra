// Los apartados en tabla: cuánto hay, cuánto falta, a qué paso y cuándo se llega. Se ordena por cualquier columna y se exporta.
import { useState } from 'react';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useCurrency, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { GoalView, Minor, Sheet } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, sortRows, Table, tap, type TableColumn, type TableSort } from '../../../ui';
import { useWords } from './words';

export function GoalExport({ goals }: { goals: readonly GoalView[] }) {
  const t = useT();
  const today = useToday();
  const words = useWords();
  const currency = useCurrency();
  const { data: workspace } = useWorkspace();
  const money = (key: string, header: string) => ({ key, header, type: 'money' as const, width: 16 });
  const sheet: Sheet = {
    name: t('upcoming.goals'),
    currency,
    columns: [
      { key: 'name', header: t('upcoming.col.name'), type: 'text', width: 32 }, money('saved', t('upcoming.goal.saved')), money('target', t('upcoming.goal.target')), money('left', t('upcoming.goal.col.left')),
      money('pace', t('upcoming.col.month')), { key: 'arrives', header: t('upcoming.goal.col.arrives'), type: 'text', width: 16 }, { key: 'by', header: t('upcoming.goal.by'), type: 'date', width: 12 },
    ],
    rows: goals.map((g) => [g.name, g.savedMinor, g.targetMinor, g.remainingMinor, g.paceMinor, g.arrivesIn === null ? null : words.month(g.arrivesIn, true), g.targetDate]),
  };
  const source: ExportSource = { name: `${t('upcoming.goal.file', { space: workspace?.name ?? '' })} ${today}`, sheets: () => Promise.resolve([sheet]) };
  return <ExportButton source={source} disabled={goals.length === 0} />;
}

export function GoalTable({ goals, selected }: { goals: readonly GoalView[]; /** La ruta de la ficha abierta. */ selected: string | null }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const [sort, setSort] = useState<TableSort | null>(null);
  const money = (minor: Minor | null) => (minor === null ? '' : <AmountText minor={minor} currency={currency} size="table" neutral symbol={false} />);
  const to = (g: GoalView) => hrefFor({ type: 'goal', id: g.id }, ws);
  const columns: TableColumn<GoalView>[] = [
    { key: 'name', header: t('upcoming.col.name'), grow: true, sortBy: (g) => g.name, render: (g) => <a className="up-link truncate" href={hrefOf(to(g))} onClick={tap(() => go(to(g)))}>{g.name}</a> },
    { key: 'saved', header: t('upcoming.goal.saved'), align: 'end', numeric: true, sortBy: (g) => g.savedMinor, footer: money(goals.reduce((n, g) => n + g.savedMinor, 0)), render: (g) => money(g.savedMinor) },
    { key: 'target', header: t('upcoming.goal.target'), align: 'end', numeric: true, sortBy: (g) => g.targetMinor, render: (g) => money(g.targetMinor) },
    { key: 'left', header: t('upcoming.goal.col.left'), align: 'end', numeric: true, sortBy: (g) => g.remainingMinor, render: (g) => money(g.remainingMinor) },
    { key: 'pace', header: t('upcoming.col.month'), align: 'end', numeric: true, sortBy: (g) => g.paceMinor, render: (g) => money(g.paceMinor) },
    { key: 'arrives', header: t('upcoming.goal.col.arrives'), sortBy: (g) => g.arrivesIn, render: (g) => (g.arrivesIn === null ? '' : <span className="nowrap">{words.month(g.arrivesIn, true)}</span>) },
    { key: 'by', header: t('upcoming.goal.by'), sortBy: (g) => g.targetDate, render: (g) => (g.targetDate === null ? '' : <span className="nowrap" data-late={g.state === 'overdue' || undefined}>{words.short(g.targetDate)}</span>) },
  ];
  return (
    <Table
      className="up-table" variant="summary" caption={t('upcoming.goals')} columns={columns} rows={sortRows(goals, columns, sort)} rowKey={(g) => g.id}
      selectedKey={goals.find((g) => to(g) === selected)?.id ?? null} sort={sort} onSort={setSort} footer onRowClick={(g) => go(to(g))}
    />
  );
}
