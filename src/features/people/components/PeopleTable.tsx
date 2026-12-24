// La tabla de quien lleva la contabilidad: todos, con su documento, lo que falta de cada lado y lo vencido. Se ordena por
// cualquier columna y se exporta entera, con lo que hay escrito en el buscador o sin nada.
import { useState } from 'react';
import { useCurrency, useWorkspace } from '../../../app/data/hooks';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useToday } from '../../../app/state/day';
import { formatTaxId, type ContactBalance, type ContactList, type IsoDate, type Minor, type Sheet } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, sortRows, Table, type TableColumn, type TableSort } from '../../../ui';
import { linkIn, usePlace } from '../use';

interface Row {
  id: string;
  path: string;
  name: string;
  formerName?: string | undefined;
  taxId: string;
  phone: string;
  owed: Minor;
  owedLate: Minor;
  owe: Minor;
  oweLate: Minor;
  due: IsoDate | null;
  last: IsoDate | null;
}
const LOOSE = 'loose';
const balance = (b: ContactBalance) => ({ owed: b.owedMinor, owedLate: b.owedOverdueMinor, owe: b.oweMinor, oweLate: b.oweOverdueMinor, due: b.nextDueDate });

/** Todos y, si hay deudas de nadie, su renglón: sin él la tabla no suma lo que dice su pie. */
export function peopleRows({ items, unnamed }: Pick<ContactList, 'items' | 'unnamed'>, whole: boolean): Row[] {
  const rows = items.map((c): Row => ({ id: c.id, path: `personas/${c.id}`, name: c.name, formerName: c.formerName, taxId: c.taxId === null ? '' : formatTaxId(c.taxId), phone: c.phone, ...balance(c), last: c.lastDate }));
  const loose = whole && unnamed.owedMinor + unnamed.oweMinor > 0;
  return loose ? [...rows, { id: LOOSE, path: `deudas?lado=${unnamed.oweMinor > 0 ? 'owe' : 'owed'}`, name: tGlobal('contacts.unnamed'), taxId: '', phone: '', ...balance(unnamed), last: null }] : rows;
}

export function peopleSheet(list: Pick<ContactList, 'items' | 'unnamed'>, currency: Sheet['currency']): Sheet {
  const t = tGlobal;
  const col = (key: string, header: string, type: 'text' | 'money' | 'date', width: number) => ({ key, header, type, width });
  return {
    name: t('contacts.title'),
    ...(currency === undefined ? {} : { currency }),
    columns: [
      col('name', t('contacts.col.name'), 'text', 32), col('taxId', t('contacts.col.taxId'), 'text', 16), col('phone', t('contacts.phone'), 'text', 16),
      col('owed', t('contacts.side.owed'), 'money', 16), col('owedLate', t('contacts.col.owedLate'), 'money', 16),
      col('owe', t('contacts.side.owe'), 'money', 16), col('oweLate', t('contacts.col.oweLate'), 'money', 16),
      col('due', t('contacts.col.due'), 'date', 12), col('last', t('contacts.col.last'), 'date', 12),
    ],
    rows: peopleRows(list, true).map((r) => [r.name, r.taxId, r.phone, r.owed, r.owedLate, r.owe, r.oweLate, r.due, r.last]),
  };
}

export function PeopleExport({ list }: { list: ContactList }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { data: workspace } = useWorkspace();
  const source: ExportSource = { name: `${t('contacts.table.file', { space: workspace?.name ?? '' })} ${today}`, sheets: () => Promise.resolve([peopleSheet(list, currency)]) };
  return <ExportButton source={source} disabled={list.items.length === 0} />;
}

export function PeopleTable({ list, whole, selected }: { list: ContactList; whole: boolean; selected: string | null }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { go, open } = usePlace();
  const [sort, setSort] = useState<TableSort | null>(null);
  const money = (minor: Minor) => (minor === 0 ? '' : <AmountText minor={minor} currency={currency} size="table" neutral symbol={false} />);
  const total = (minor: Minor) => (whole ? <AmountText minor={minor} currency={currency} size="table" neutral symbol={false} /> : null);
  const day = (iso: IsoDate | null) => (iso === null ? '' : formatShortDate(iso, today));
  const sum = (key: 'owed' | 'owedLate' | 'owe' | 'oweLate', header: string, footer: Minor): TableColumn<Row> => ({
    key, header, align: 'end', numeric: true, footer: total(footer), sortBy: (r) => (r[key] === 0 ? null : r[key]),
    render: (r) => (key.endsWith('Late') && r[key] > 0 ? <span className="ppl-late">{money(r[key])}</span> : money(r[key])),
  });
  const { totals } = list;
  const columns: TableColumn<Row>[] = [
    { key: 'name', header: t('contacts.col.name'), grow: true, footer: t('contacts.table.total'), sortBy: (r) => r.name, render: (r) => (
      <a className={r.formerName === undefined ? 'ppl-link truncate' : 'ppl-link'} {...linkIn(open(r.path))}>
        {r.name}{r.formerName === undefined ? null : <span className="ppl-was">{t('contacts.formerly', { name: r.formerName })}</span>}
      </a>
    ) },
    { key: 'taxId', header: t('contacts.col.taxId'), numeric: true, align: 'start', sortBy: (r) => r.taxId || null, render: (r) => r.taxId },
    { key: 'phone', header: t('contacts.phone'), sortBy: (r) => r.phone || null, render: (r) => r.phone },
    sum('owed', t('contacts.side.owed'), totals.owedMinor),
    sum('owedLate', t('contacts.when.overdue'), totals.owedOverdueMinor),
    sum('owe', t('contacts.side.owe'), totals.oweMinor),
    sum('oweLate', t('contacts.when.overdue'), totals.oweOverdueMinor),
    { key: 'due', header: t('contacts.col.due'), sortBy: (r) => r.due, render: (r) => day(r.due) },
    { key: 'last', header: t('contacts.col.last'), sortBy: (r) => r.last, render: (r) => day(r.last) },
  ];
  return <Table className="ppl-table" variant="summary" caption={t('contacts.title')} columns={columns} rows={sortRows(peopleRows(list, whole), columns, sort)} rowKey={(r) => r.id} selectedKey={selected} sort={sort} onSort={setSort} footer={whole} onRowClick={(r) => go(r.path)} />;
}
