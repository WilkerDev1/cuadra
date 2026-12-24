// La cara de cada cosa de Por venir, la misma en la tira de días, la lista y el panel: la persona, el san, la categoría o la
// cuenta. Decora: su nombre va siempre escrito.
import { useCallback, useMemo, type ReactNode } from 'react';
import { useCategoryIn } from '../../../app/data/categories';
import { useAccounts, useFields } from '../../../app/data/hooks';
import { thingMark } from '../../../app/registry/marks';
import type { AgendaItem, FieldValues } from '../../../core';
import { ACCOUNT_ICON, CategoryMark, PersonMark, TintMark } from '../../../ui';

export type Faced = Pick<AgendaItem, 'description' | 'kind' | 'accountId' | 'toAccountId' | 'debtId' | 'contactId' | 'san'> & { values?: FieldValues };

export function useItemMark(): (item: Faced) => ReactNode {
  const fields = useFields({ includeInactive: true }).data;
  const accounts = useAccounts({ includeArchived: true }).data;
  const category = useCategoryIn();
  const people = useMemo(() => new Map((fields ?? []).filter((f) => f.role === 'contact').flatMap((f) => f.options.map((o) => [o.id, o.label] as const))), [fields]);
  return useCallback(
    (item) => {
      if (item.contactId !== undefined) return <PersonMark id={item.contactId} name={people.get(item.contactId) ?? item.description} />;
      const held = (id: string | null) => accounts?.find((a) => a.id === id)?.heldFor === 'san';
      if (item.san === true || held(item.toAccountId) || held(item.accountId)) return <TintMark soft {...thingMark('san')} />;
      if (item.kind === 'transfer') {
        const type = accounts?.find((a) => a.id === item.toAccountId)?.type;
        return <TintMark soft icon={type === undefined ? thingMark('account').icon : ACCOUNT_ICON[type]} tint={thingMark('account').tint} />;
      }
      const own = category(item.values ?? {});
      if (own === null && item.debtId !== null) return <TintMark soft {...thingMark('debt')} />;
      return <CategoryMark category={own ?? { label: item.description }} />;
    },
    [people, accounts, category],
  );
}
