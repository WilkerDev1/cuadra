// Los fijos en tabla: cada uno con cuándo cae, de qué cuenta y lo que supone al mes y al año. Se ordena y se exporta.
import { useState } from 'react';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useAccounts, useCurrency, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { onceOn, type Minor, type ScheduleView, type Sheet } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, sortRows, Table, tap, type TableColumn, type TableSort } from '../../../ui';
import { groupIdOf, resting } from '../logic/fixed';
import { useTrouble } from './trouble';
import { useWords } from './words';

export interface FixedTableProps {
  list: readonly ScheduleView[];
  title: string;
}

function useAccountName(): (s: ScheduleView) => string {
  const accounts = useAccounts({ includeArchived: true }).data;
  const name = (id: string | null) => accounts?.find((a) => a.id === id)?.name ?? '';
  return (s) => (s.kind === 'transfer' ? `${name(s.accountId)} → ${name(s.toAccountId)}` : name(s.accountId));
}

export function FixedExport({ list, title }: FixedTableProps) {
  const t = useT();
  const today = useToday();
  const words = useWords();
  const currency = useCurrency();
  const account = useAccountName();
  const { data: workspace } = useWorkspace();
  const col = (key: string, header: string, type: 'text' | 'money' | 'date', width: number) => ({ key, header: t(`upcoming.col.${header}`), type, width });
  const sheet: Sheet = {
    name: title,
    currency,
    columns: [
      col('name', 'name', 'text', 32), col('kind', 'state', 'text', 14), col('rule', 'rule', 'text', 24), col('next', 'next', 'date', 12), col('account', 'account', 'text', 28),
      col('amount', 'amount', 'money', 16), col('month', 'month', 'money', 16), col('year', 'year', 'money', 16),
    ],
    rows: list.map((s) => [s.description, t(`upcoming.group.${groupIdOf(s)}`), words.rule(s.rule), resting(s) ? null : (s.next?.date ?? null), account(s), s.amountMinor, onceOn(s.rule) === null ? s.monthlyMinor : null, onceOn(s.rule) === null ? s.yearlyMinor : null]),
  };
  const source: ExportSource = { name: `${title} ${workspace?.name ?? ''} ${today}`, sheets: () => Promise.resolve([sheet]) };
  return <ExportButton source={source} disabled={list.length === 0} />;
}

export function FixedTable({ list, title, selected }: FixedTableProps & { /** La ruta de la ficha abierta. */ selected: string | null }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const account = useAccountName();
  const troubleOf = useTrouble();
  const [sort, setSort] = useState<TableSort | null>(null);
  const to = (s: ScheduleView) => hrefFor({ type: 'schedule', id: s.id }, ws);
  // Lo que se suma es lo que sale: lo que entra o pasa de una cuenta a otra no es un gasto.
  const out = list.filter((s) => groupIdOf(s) === 'expense');
  const sum = (key: 'monthlyMinor' | 'yearlyMinor') => <AmountText minor={out.reduce((n, s) => n + s[key], 0)} currency={currency} size="table" neutral symbol={false} />;
  const each = (s: ScheduleView, minor: Minor) => (onceOn(s.rule) === null ? <AmountText minor={minor} currency={currency} size="table" symbol={false} {...(s.kind === 'transfer' || resting(s) ? { neutral: true } : { kind: s.kind })} /> : '');
  const columns: TableColumn<ScheduleView>[] = [
    {
      key: 'name', header: t('upcoming.col.name'), grow: true, sortBy: (s) => s.description,
      render: (s) => {
        const trouble = troubleOf(s);
        return (
          <span className="up-cell">
            <a className="up-link" href={hrefOf(to(s))} onClick={tap(() => go(to(s)))}>{s.description}</a>
            {trouble === null ? null : <span className="up-warn">{trouble}</span>}
          </span>
        );
      },
    },
    { key: 'kind', header: t('upcoming.col.state'), sortBy: (s) => t(`upcoming.group.${groupIdOf(s)}`), render: (s) => t(`upcoming.group.${groupIdOf(s)}`) },
    { key: 'rule', header: t('upcoming.col.rule'), sortBy: (s) => words.rule(s.rule), render: (s) => words.rule(s.rule) },
    { key: 'next', header: t('upcoming.col.next'), sortBy: (s) => (resting(s) ? null : (s.next?.date ?? null)), render: (s) => (resting(s) || s.next === null ? '' : <span className="nowrap">{words.short(s.next.date)}</span>) },
    { key: 'account', header: t('upcoming.col.account'), sortBy: account, render: account },
    { key: 'amount', header: t('upcoming.col.amount'), align: 'end', numeric: true, sortBy: (s) => s.amountMinor, render: (s) => <FixedAmount minor={s.amountMinor} kind={s.kind} estimate={s.amountIsEstimate} size="table" plain /> },
    { key: 'month', header: t('upcoming.col.month'), align: 'end', numeric: true, sortBy: (s) => s.monthlyMinor, footer: sum('monthlyMinor'), render: (s) => each(s, s.monthlyMinor) },
    { key: 'year', header: t('upcoming.col.year'), align: 'end', numeric: true, sortBy: (s) => s.yearlyMinor, footer: sum('yearlyMinor'), render: (s) => each(s, s.yearlyMinor) },
  ];
  return (
    <Table
      className="up-table" variant="summary" caption={title} columns={columns} rows={sortRows(list, columns, sort)} rowKey={(s) => s.id} selectedKey={list.find((s) => to(s) === selected)?.id ?? null}
      sort={sort} onSort={setSort} footer onRowClick={(s) => go(to(s))}
    />
  );
}
