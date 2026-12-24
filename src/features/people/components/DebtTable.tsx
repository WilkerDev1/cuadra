// La tabla de quien lleva la contabilidad: todas, también las cerradas, con lo que eran, lo abonado y lo que queda. Lo que se
// debe y lo que deben no se suman juntos: cada lado, su tabla y sus totales.
import { useState } from 'react';
import { useCurrency, useWorkspace } from '../../../app/data/hooks';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useToday } from '../../../app/state/day';
import type { DebtOutlook, DebtPlan, DebtSide, DebtStatus, IsoDate, Minor, Sheet } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import type { TFunction } from '../../../i18n';
import { formatPeriod, formatShortDate } from '../../../i18n/format';
import { AmountText, cx, sortRows, Table, type TableColumn, type TableSort } from '../../../ui';
import { countText } from '../logic/debts';
import { debtStanding } from '../logic/people';
import { linkIn, sideWord, usePlace } from '../use';

const left = (d: DebtStatus): Minor => (d.settledAt === null ? Math.max(d.balanceMinor, 0) : 0);
/** Con una cuota atrasada está vencida, aunque la deuda entera no tenga fecha. */
const standingOf = (d: DebtStatus, plan: DebtPlan | undefined) => ((plan?.late ?? 0) > 0 ? 'overdue' : debtStanding(d));
const stateText = (d: DebtStatus, plan: DebtPlan | undefined, t: TFunction): string => {
  const standing = standingOf(d, plan);
  return standing === 'closed' ? t(`debts.as.${d.settledAs ?? 'paid'}`) : standing === 'clear' ? t('debts.zero') : t(`contacts.group.${standing}`);
};
/** Cuándo se paga lo próximo: la cuota que toca o el vencimiento. */
const dueOf = (d: DebtStatus, plan: DebtPlan | undefined): IsoDate | null => plan?.next ?? d.nextDueDate;

export function debtSheet(debts: readonly DebtStatus[], plans: readonly DebtPlan[], currency: Sheet['currency']): Sheet {
  const t = tGlobal;
  const col = (key: string, header: string, type: 'text' | 'money' | 'date', width: number) => ({ key, header, type, width });
  const planOf = new Map(plans.map((p) => [p.debtId, p]));
  return {
    name: t('debts.title'),
    ...(currency === undefined ? {} : { currency }),
    columns: [
      col('name', t('debts.one'), 'text', 36), col('side', t('debts.side'), 'text', 14), col('charged', t('debts.col.charged'), 'money', 16), col('paid', t('debts.col.paid'), 'money', 16), col('left', t('debts.col.left'), 'money', 16),
      col('due', t('contacts.col.due'), 'date', 12), col('count', t('debts.col.count'), 'text', 18), col('end', t('debts.col.end'), 'date', 12), col('state', t('invoices.col.state'), 'text', 14),
    ],
    rows: debts.map((d) => {
      const p = planOf.get(d.id);
      return [d.name, sideWord(d.side), d.chargedMinor, d.paidMinor, left(d), dueOf(d, p), p === undefined ? '' : countText(p, t), p?.end ?? null, stateText(d, p, t)];
    }),
  };
}

export function DebtExport({ debts, plans }: { debts: readonly DebtStatus[]; plans: readonly DebtPlan[] }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { data: workspace } = useWorkspace();
  const source: ExportSource = { name: `${t('debts.table.file', { space: workspace?.name ?? '' })} ${today}`, sheets: () => Promise.resolve([debtSheet(debts, plans, currency)]) };
  return <ExportButton source={source} disabled={debts.length === 0} />;
}

export function DebtTable({ side, debts, outlook, selected }: { side: DebtSide; debts: readonly DebtStatus[]; outlook: DebtOutlook; selected: string | null }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { go, open } = usePlace();
  const [sort, setSort] = useState<TableSort | null>(null);
  const planOf = new Map(outlook.plans.map((p) => [p.debtId, p]));
  const totals = outlook[side];
  const money = (minor: Minor) => (minor === 0 ? '' : <AmountText minor={minor} currency={currency} size="table" neutral symbol={false} />);
  const columns: TableColumn<DebtStatus>[] = [
    { key: 'name', header: t('debts.one'), grow: true, footer: t('contacts.table.total'), sortBy: (d) => d.name, render: (d) => <a className="ppl-link truncate" {...linkIn(open(`deudas/${d.id}`))}>{d.name}</a> },
    { key: 'charged', header: t('debts.col.charged'), align: 'end', numeric: true, sortBy: (d) => d.chargedMinor, render: (d) => money(d.chargedMinor), footer: money(totals.chargedMinor) },
    { key: 'paid', header: t('debts.col.paid'), align: 'end', numeric: true, sortBy: (d) => d.paidMinor, render: (d) => money(d.paidMinor), footer: money(totals.paidMinor) },
    { key: 'left', header: t('debts.col.left'), align: 'end', numeric: true, sortBy: left, render: (d) => money(left(d)), footer: money(totals.pendingMinor) },
    { key: 'due', header: t('contacts.col.due'), sortBy: (d) => dueOf(d, planOf.get(d.id)), render: (d) => { const due = dueOf(d, planOf.get(d.id)); return due === null ? '' : <span className={cx(due < today && 'ppl-late')}>{formatShortDate(due, today)}</span>; } },
    ...(outlook.plans.some((p) => p.side === side)
      ? [{ key: 'end', header: t('debts.col.end'), sortBy: (d: DebtStatus) => planOf.get(d.id)?.end ?? null, render: (d: DebtStatus) => { const end = planOf.get(d.id)?.end; return end == null ? '' : formatPeriod(end, 'month'); } }]
      : []),
    { key: 'state', header: t('invoices.col.state'), sortBy: (d) => stateText(d, planOf.get(d.id), t), render: (d) => <span className={cx(standingOf(d, planOf.get(d.id)) === 'overdue' && 'ppl-late')}>{stateText(d, planOf.get(d.id), t)}</span> },
  ];
  return <Table className="ppl-table" variant="summary" caption={sideWord(side, true)} columns={columns} rows={sortRows(debts, columns, sort)} rowKey={(d) => d.id} selectedKey={selected} sort={sort} onSort={setSort} footer onRowClick={(d) => go(`deudas/${d.id}`)} />;
}
