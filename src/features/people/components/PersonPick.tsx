import type { ReactNode } from 'react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import type { DebtSide, Id } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Combobox, type ComboOption } from '../../../ui';
import { positionOf } from '../logic/people';

export interface PersonPickProps {
  value: Id | null;
  onChange: (id: Id) => void;
  onClear?: () => void;
  /** Qué falta enseñar a la derecha: lo que debe (`owed`) o lo que se le debe. */
  side: DebtSide;
  /** Solo quien tiene algo de ese lado (cobrar, pagar). Sin él, todas, y se puede crear al escribir. */
  onlyPending?: boolean;
  layout?: 'popover' | 'inline';
  /** Más filas: deudas sin persona. */
  extra?: readonly ComboOption[];
  id?: string;
  label?: string;
}

/** Elegir a quién, con lo que falta al lado. Escribir un nombre nuevo lo crea ahí mismo. */
export function PersonPick({ value, onChange, onClear, side, onlyPending = false, layout = 'popover', extra = [], id, label }: PersonPickProps): ReactNode {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const q = useCuadraQuery(queryDefs.contacts(ws, onlyPending ? { side } : {}));
  const create = useCuadraMutation((c, name: string) => c.contacts.create({ workspaceId: ws, name }), {
    successToast: (c) => ({ key: 'common.picker.optionCreated', params: { name: c.name } }),
  });
  const options: ComboOption[] = (q.data?.items ?? []).map((c) => {
    const p = positionOf(c, side);
    return {
      value: c.id,
      label: c.name,
      inactive: !c.active,
      uses: p === null ? c.movementCount : c.movementCount + 100_000,
      ...(p === null ? {} : { detail: <AmountText minor={p.minor} currency={currency} neutral /> }),
    };
  });
  return (
    <Combobox
      options={[...options, ...extra]}
      value={value}
      onChange={onChange}
      layout={layout}
      label={label ?? t('contacts.who')}
      placeholder={t(onlyPending ? 'contacts.search' : 'contacts.who.placeholder')}
      {...(id === undefined ? {} : { id })}
      {...(onClear === undefined ? {} : { onClear })}
      {...(onlyPending ? {} : { onCreate: async (name: string) => onChange((await create.mutateAsync(name)).value.id) })}
    />
  );
}
