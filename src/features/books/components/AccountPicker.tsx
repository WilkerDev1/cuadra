import { useMemo } from 'react';
import type { Catalog, CatalogAccount, Id } from '../../../core';
import { Combobox } from '../../../ui';
import { codeName } from '../model';

/** Elegir una cuenta del catálogo escribiendo su código o su nombre. */
export function AccountPicker({ id, accounts, value, onChange, onCreate, placeholder, invalid }: {
  id?: string;
  accounts: readonly CatalogAccount[];
  value: Id | null;
  onChange: (id: Id) => void;
  onCreate?: (name: string) => void;
  placeholder?: string;
  invalid?: boolean;
}) {
  const options = useMemo(() => accounts.map((a) => ({ value: a.id, label: codeName(a) })), [accounts]);
  return (
    <Combobox
      options={options}
      value={value}
      onChange={onChange}
      {...(id === undefined ? {} : { id })}
      {...(onCreate === undefined ? {} : { onCreate })}
      {...(placeholder === undefined ? {} : { placeholder })}
      {...(invalid === undefined ? {} : { invalid })}
    />
  );
}

/** Cuentas que admiten un asiento a mano. */
export const postable = (catalog: Catalog | undefined): CatalogAccount[] => (catalog?.accounts ?? []).filter((a) => a.postable);
