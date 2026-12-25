// El presupuesto en tabla: tope, gastado, por salir, lo que queda, al día y en qué acabaría. El tope se cambia en su celda.
import { useState } from 'react';
import { CategoryIcon } from '../../../app/data/categories';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useCurrency, useWorkspace } from '../../../app/data/hooks';
import type { BudgetMonth, BudgetRow, Minor, Sheet } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, sortRows, Table, type TableColumn, type TableSort } from '../../../ui';
import { Cap } from './budget';

export function BudgetExport({ b, rows }: { b: BudgetMonth; rows: readonly BudgetRow[] }) {
  const t = useT();
  const currency = useCurrency();
  const { data: workspace } = useWorkspace();
  const money = (key: string, header: string) => ({ key, header: t(header), type: 'money' as const, width: 16 });
  const sheet: Sheet = {
    name: t('upcoming.budget'),
    currency,
    columns: [
      { key: 'name', header: b.field?.label ?? '', type: 'text', width: 32 }, money('cap', 'upcoming.budget.col.cap'), money('used', 'upcoming.budget.col.used'), money('committed', 'upcoming.budget.col.committed'),
      money('left', 'upcoming.budget.col.left'), money('day', 'upcoming.budget.col.day'), money('end', 'upcoming.budget.col.end'),
    ],
    rows: rows.map((r) => [r.label, r.amountMinor, r.usedMinor, r.committedMinor || null, r.remainingMinor, r.perDayMinor, r.projectedMinor]),
  };
  const source: ExportSource = { name: `${t('upcoming.budget')} ${workspace?.name ?? ''} ${b.month}`, sheets: () => Promise.resolve([sheet]) };
  return <ExportButton source={source} disabled={rows.length === 0} />;
}

export function BudgetTable({ b, rows, open }: { b: BudgetMonth; rows: readonly BudgetRow[]; open: (optionId: string) => { href: string; onOpen: () => void } }) {
  const t = useT();
  const currency = useCurrency();
  const [sort, setSort] = useState<TableSort | null>(null);
  const money = (minor: Minor | null) => (minor === null ? '' : <AmountText minor={minor} currency={currency} size="table" neutral symbol={false} />);
  // Una meta de ingreso no se suma con lo que se gasta.
  const out = rows.filter((r) => r.direction === 'out');
  const sum = (key: 'amountMinor' | 'usedMinor' | 'committedMinor' | 'remainingMinor') => money(out.reduce((n, r) => n + r[key], 0));
  const columns: TableColumn<BudgetRow>[] = [
    { key: 'name', header: b.field?.label ?? '', grow: true, sortBy: (r) => r.label, render: (r) => <span className="up-cat"><CategoryIcon id={r.optionId} size="sm" /><a className="up-link" href={open(r.optionId).href}>{r.label}</a></span> },
    { key: 'cap', header: t('upcoming.budget.col.cap'), align: 'end', numeric: true, sortBy: (r) => r.amountMinor, footer: sum('amountMinor'), render: (r) => <span className="up-cap"><Cap month={b.month} optionId={r.optionId} name={r.label} minor={r.amountMinor} direction={r.direction} size="table" align="end" /></span> },
    { key: 'used', header: t('upcoming.budget.col.used'), align: 'end', numeric: true, sortBy: (r) => r.usedMinor, footer: sum('usedMinor'), render: (r) => money(r.usedMinor) },
    // Sin nada por salir, una columna de ceros no dice nada.
    ...(rows.every((r) => r.committedMinor === 0) ? [] : [{ key: 'committed', header: t('upcoming.budget.col.committed'), align: 'end', numeric: true, sortBy: (r) => r.committedMinor || null, footer: sum('committedMinor'), render: (r) => money(r.committedMinor || null) } satisfies TableColumn<BudgetRow>]),
    { key: 'left', header: t('upcoming.budget.col.left'), align: 'end', numeric: true, sortBy: (r) => r.remainingMinor, footer: sum('remainingMinor'), render: (r) => money(r.remainingMinor) },
    { key: 'day', header: t('upcoming.budget.col.day'), align: 'end', numeric: true, sortBy: (r) => r.perDayMinor, render: (r) => money(r.perDayMinor) },
    { key: 'end', header: t('upcoming.budget.col.end'), align: 'end', numeric: true, sortBy: (r) => r.projectedMinor, render: (r) => money(r.projectedMinor) },
  ];
  return <section data-editables=""><Table className="up-table" variant="summary" caption={t('upcoming.budget')} columns={columns} rows={sortRows(rows, columns, sort)} rowKey={(r) => `${r.direction}${r.optionId}`} sort={sort} onSort={setSort} footer /></section>;
}
