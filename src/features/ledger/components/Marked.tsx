// Lo que se puede hacer con las filas marcadas de una lista de movimientos: cambiar cualquier dato, preguntar por ellas,
// exportarlas o anularlas. Las mismas acciones con el teclado sobre la fila enfocada. Todo cambio pasa por `/cambiar`.
import type { ReactNode } from 'react';
import { ArrowLeftRight, Ban, CalendarDays, FileDown, MessageCircleQuestion, Percent, Tag, UserRound } from 'lucide-react';
import type { Id, Minor, TxFilter } from '../../../core';
import { useExport } from '../../../app/data/ExportButton';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useModule } from '../../../app/registry/hooks';
import { useGo } from '../../../app/registry/navigation';
import type { ListActionKey } from '../../../app/state/listKeys';
import type { Selection } from '../../../app/state/useSelection';
import { useT } from '../../../i18n';
import { FIELD_TYPE_ICON, SelectionBar, type MenuItem, type SelectionAction } from '../../../ui';
import { useCurrency, useExportSource, useLookups } from '../data';
import { bulkSearch, type BulkWhat } from '../logic/bulk';
import type { LedgerItem } from '../logic/days';
import { netOf, rowItems, selectionOf } from '../logic/select';
import { useAsks } from '../../../app/data/useAsks';

export interface MarkedInput {
  filter: TxFilter;
  items: readonly LedgerItem[];
  selection: Selection;
  /** Neto del filtro entero, para cuando está marcado entero. */
  netMinor: Minor;
  /** Anular una sola, con sus avisos. */
  onVoid: (target: { id: Id; label: string }) => void;
}

export function useMarked({ filter, items, selection, netMinor, onVoid }: MarkedInput): { keys: Partial<Record<ListActionKey, (ids: readonly Id[]) => void>>; bar: ReactNode } {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const { fields } = useLookups();
  const asks = useAsks();
  const taxes = useModule('taxes');
  const source = useExportSource();
  const chosen = selectionOf(selection.target(filter), items);
  const file = useExport(source(t('ledger.marked.file'), 'ids' in chosen ? { filter: { period: { preset: 'all' }, status: 'all', ids: [...chosen.ids] } } : chosen));

  const active = fields.filter((f) => f.active);
  const category = active.find((f) => f.role === 'category');
  const contact = active.find((f) => f.role === 'contact');
  /** Lo marcado o, con el teclado y nada marcado, la fila enfocada. */
  const pick = (ids?: readonly Id[]) => (ids === undefined || selection.whole ? chosen : selectionOf({ ids: [...ids] }, items));
  const change = (what: BulkWhat, ids?: readonly Id[]) => go(`/e/${ws}/cambiar${bulkSearch(pick(ids), what)}`);
  const voidThem = (ids?: readonly Id[]) => {
    const rows = ids ?? selection.ids;
    const one = !selection.whole && rows.length === 1 ? rowItems(items).find((it) => it.row.id === rows[0]) : undefined;
    // Uno solo se anula al momento, como en su ficha. Una compra dividida va entera, por la hoja.
    if (one !== undefined && one.parts === undefined) onVoid({ id: one.row.id, label: one.row.description });
    else change('void', ids);
  };
  // Una pregunta va sobre unos movimientos concretos, no sobre un filtro.
  const canAsk = asks && !selection.whole;
  const ask = (ids?: readonly Id[]) => {
    const which = pick(ids);
    if ('ids' in which) go(`/e/${ws}/preguntar?mov=${which.ids.join(',')}`);
  };

  const actions: SelectionAction[] = [
    ...(category === undefined ? [] : [{ id: 'category', label: category.label, icon: Tag, onSelect: () => change({ fieldId: category.id }) }]),
    ...(contact === undefined ? [] : [{ id: 'contact', label: t('ledger.marked.contact'), icon: UserRound, onSelect: () => change({ fieldId: contact.id }) }]),
  ];
  const more: MenuItem[] = [
    { id: 'date', label: t('ledger.col.date'), icon: CalendarDays, onSelect: () => change('date') },
    { id: 'account', label: t('ledger.col.account'), icon: ArrowLeftRight, onSelect: () => change('account') },
    ...(taxes ? [{ id: 'taxes', label: t('ledger.marked.taxes'), icon: Percent, onSelect: () => change('taxes') }] : []),
    ...active.filter((f) => f !== category && f !== contact).map((f) => ({ id: f.id, label: f.label, icon: FIELD_TYPE_ICON[f.type], onSelect: () => change({ fieldId: f.id }) })),
    ...(canAsk ? [{ id: 'ask', label: t('ledger.asked.ask'), icon: MessageCircleQuestion, onSelect: () => ask() }] : []),
    { id: 'export', label: t('ledger.marked.export'), icon: FileDown, onSelect: () => void file.run(file.main) },
    { id: 'void', label: t('ledger.action.voidOne'), icon: Ban, tone: 'danger', onSelect: () => voidThem() },
  ];
  return {
    keys: {
      ...(category === undefined ? {} : { c: (ids) => change({ fieldId: category.id }, ids) }),
      ...(contact === undefined ? {} : { p: (ids) => change({ fieldId: contact.id }, ids) }),
      ...(canAsk ? { q: ask } : {}),
      a: voidThem,
      ...(selection.count > 1 ? {} : { d: (ids) => (ids.length === 1 ? go(`/e/${ws}/nuevo?desde=${ids[0]}`) : undefined) }),
    },
    bar: selection.active ? (
      <>
        <SelectionBar
          count={selection.count}
          netMinor={netOf(items, selection.has, selection.whole ? { netMinor } : null)}
          currency={currency}
          actions={actions}
          more={more}
          offer={selection.offer === null ? null : { count: selection.offer, onAccept: selection.markAll }}
          onClose={selection.clear}
        />
        {file.print}
      </>
    ) : null,
  };
}
