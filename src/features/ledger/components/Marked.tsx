// Lo que se puede hacer con las filas marcadas de una lista de movimientos: cambiar su categoría, su persona u otra
// lista, y preguntar por ellas. Las mismas acciones con el teclado sobre la fila enfocada.
import { ListChecks, MessageCircleQuestion, Tag, UserRound } from 'lucide-react';
import type { Currency, Id, Totals, TransactionRow, TxFilter } from '../../../core';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import type { ListActionKey } from '../../../app/state/listKeys';
import type { Selection } from '../../../app/state/useSelection';
import { useT } from '../../../i18n';
import { SelectionBar, type MenuItem, type SelectionAction } from '../../../ui';
import { useLookups } from '../data';
import { bulkSearch } from '../logic/bulk';
import { useAsks } from './Follow';

export interface BulkActions {
  keys: Partial<Record<ListActionKey, (ids: readonly Id[]) => void>>;
  bar: SelectionAction[];
  more: MenuItem[];
}

export function useBulkActions(filter: TxFilter, selection: Selection): BulkActions {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const { fields } = useLookups();
  const asks = useAsks();
  const lists = fields.filter((f) => f.active && f.type === 'list');
  const category = lists.find((f) => f.role === 'category');
  const contact = lists.find((f) => f.role === 'contact');

  const change = (fieldId: Id, ids?: readonly Id[]) => go(`/e/${ws}/cambiar${bulkSearch(ids !== undefined && !selection.whole ? { ids } : selection.target(filter), fieldId)}`);
  const ask = (ids: readonly Id[]) => go(`/e/${ws}/preguntar?mov=${ids.join(',')}`);
  // Una pregunta va sobre unos movimientos concretos, no sobre un filtro.
  const canAsk = asks && !selection.whole;
  return {
    keys: {
      ...(category === undefined ? {} : { c: (ids) => change(category.id, ids) }),
      ...(contact === undefined ? {} : { p: (ids) => change(contact.id, ids) }),
      ...(canAsk ? { q: ask } : {}),
    },
    bar: [
      ...(category === undefined ? [] : [{ id: 'category', label: category.label, icon: Tag, onSelect: () => change(category.id) }]),
      ...(contact === undefined ? [] : [{ id: 'contact', label: t('ledger.marked.contact'), icon: UserRound, onSelect: () => change(contact.id) }]),
      ...(canAsk ? [{ id: 'ask', label: t('ledger.asked.ask'), icon: MessageCircleQuestion, onSelect: () => ask(selection.ids) }] : []),
    ],
    more: lists.filter((f) => f !== category && f !== contact).map((f) => ({ id: f.id, label: f.label, icon: ListChecks, onSelect: () => change(f.id) })),
  };
}

const net = (r: TransactionRow) => (r.status !== 'active' ? 0 : r.kind === 'income' ? r.amountMinor : r.kind === 'expense' ? -r.amountMinor : 0);

export function MarkedBar({ selection, rows, totals, currency, bulk }: { selection: Selection; rows: readonly TransactionRow[]; totals: Totals | null; currency: Currency; bulk: BulkActions }) {
  if (!selection.active) return null;
  // Con todo el filtro marcado, su total menos lo que se quitó, que siempre está cargado.
  const sum = selection.whole
    ? (totals?.netMinor ?? 0) - rows.reduce((n, r) => n + (selection.has(r.id) ? 0 : net(r)), 0)
    : rows.reduce((n, r) => n + (selection.has(r.id) ? net(r) : 0), 0);
  return (
    <SelectionBar
      count={selection.count}
      netMinor={sum}
      currency={currency}
      actions={bulk.bar}
      more={bulk.more}
      offer={selection.offer === null ? null : { count: selection.offer, onAccept: selection.markAll }}
      onClose={selection.clear}
    />
  );
}
