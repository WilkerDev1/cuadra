// Elegir o crear cuenta, persona, categoría o cualquier lista sin salir de donde se está. Todos son el mismo
// `Combobox`; aquí se les da lo que saben los datos: lo más usado, el saldo y cómo se crea lo que falta.
import { useMemo } from 'react';
import type { AccountWithBalance, Field, FieldOption, GroupBy, Id, TxFilter } from '../../core';
import { isOpenAccount } from '../../core';
import { useT } from '../../i18n';
import { ACCOUNT_ICON, AmountText, Combobox, type ComboboxProps, type ComboOption, PersonMark } from '../../ui';
import { accountTypeFromName } from './accountType';
import { optionMark } from './categories';
import { useAuth, useCurrency, useWorkspaceId } from './hooks';
import { queryDefs } from './queryDefs';
import { useCuadraMutation } from './useCuadraMutation';
import { useCuadraQuery } from './useCuadraQuery';

/** Cuántos movimientos usan cada cuenta u opción en los últimos doce meses. Vacío mientras carga. */
export function useUses(groupBy: GroupBy, kinds?: TxFilter['kinds']): ReadonlyMap<string, number> {
  const ws = useWorkspaceId();
  const { data } = useCuadraQuery(queryDefs.summary(ws, { filter: { period: { preset: 'last_12_months' }, ...(kinds === undefined ? {} : { kinds }) }, groupBy }));
  return useMemo(() => new Map((data?.groups ?? []).flatMap((g) => (g.key === null ? [] : [[g.key, g.count] as const]))), [data]);
}

/** Crea una cuenta solo con su nombre: saldo 0 y el tipo que diga el nombre. Lo demás se completa en su ficha. */
export function useCreateAccount(): (name: string) => Promise<Id> {
  const ws = useWorkspaceId();
  const add = useCuadraMutation((c, name: string) => c.accounts.create({ workspaceId: ws, name, type: accountTypeFromName(name) }), {
    successToast: (a) => ({ key: 'common.picker.accountCreated', params: { name: a.name } }),
  });
  return async (name) => (await add.mutateAsync(name)).value.id;
}

/** Crea una opción de una lista (una persona, una categoría) solo con su nombre. */
export function useCreateOption(fieldId: Id): (label: string) => Promise<Id> {
  const add = useCuadraMutation((c, label: string) => c.fields.addOption(fieldId, { label }), {
    successToast: (o) => ({ key: 'common.picker.optionCreated', params: { name: o.label } }),
  });
  return async (label) => (await add.mutateAsync(label)).value.id;
}

type Shared = Pick<ComboboxProps, 'label' | 'layout' | 'placeholder' | 'disabled' | 'autoFocus' | 'invalid' | 'id' | 'className'>;

export interface AccountPickerProps extends Shared {
  accounts: readonly AccountWithBalance[];
  value: Id | null;
  onChange: (id: Id) => void;
  onClear?: () => void;
  /** Ofrecer crear la que falte. Quítalo donde una cuenta recién nacida no sirva (un filtro, un informe). */
  create?: boolean;
}

/** Cuenta, con su saldo. Dentro de un `Field`, o con `label`. */
export function AccountPicker({ accounts, value, onChange, onClear, create = true, ...rest }: AccountPickerProps) {
  const currency = useCurrency();
  const uses = useUses({ by: 'account' });
  const add = useCreateAccount();
  // Prestado no se crea nada: lo nuevo no es cosa de quien tiene el aparato.
  const lent = useAuth().lent !== null;
  const options: ComboOption[] = accounts.map((a) => ({
    value: a.id,
    label: a.name,
    icon: ACCOUNT_ICON[a.type],
    inactive: !isOpenAccount(a),
    uses: uses.get(a.id) ?? 0,
    detail: <AmountText minor={a.balanceMinor} size="row" currency={currency} />,
  }));
  return (
    <Combobox
      {...rest}
      options={options}
      value={value}
      onChange={onChange}
      {...(onClear === undefined ? {} : { onClear })}
      {...(create && !lent ? { onCreate: async (name: string) => onChange(await add(name)) } : {})}
    />
  );
}

export interface OptionPickerProps extends Shared {
  /** Campo de tipo lista, con sus opciones. */
  field: Field & { options: readonly FieldOption[] };
  value: Id | null;
  onChange: (optionId: Id) => void;
  onClear?: () => void;
  create?: boolean;
  /** Contar solo lo usado en entradas o en salidas: al anotar un gasto, las categorías de gasto van primero. */
  kinds?: TxFilter['kinds'];
}

/** A quien se le juntó otra ficha se le sigue encontrando por el nombre de aquella, y la fila dice por cuál salió. */
export function useFormerNames(field: (Field & { options: readonly FieldOption[] }) | undefined): (id: Id) => ComboOption['aliases'] {
  const t = useT();
  return (id) => field?.options.filter((o) => o.mergedIntoId === id).map((o) => ({ text: o.label, hint: t('contacts.formerly', { name: o.label }) }));
}

/** Persona, categoría o cualquier lista. Dentro de un `Field`, o con `label`. */
export function OptionPicker({ field, value, onChange, onClear, create = true, kinds, ...rest }: OptionPickerProps) {
  const t = useT('common');
  const say = useT();
  const person = field.role === 'contact';
  const uses = useUses({ by: 'field', fieldId: field.id }, kinds);
  const add = useCreateOption(field.id);
  const lent = useAuth().lent !== null;
  const formerNames = useFormerNames(person ? field : undefined);
  const options: ComboOption[] = field.options
    .filter((o) => o.mergedIntoId === null || o.id === value)
    .map((o) => ({ value: o.id, label: o.active ? o.label : t('picker.inactive', { name: o.label }), inactive: !o.active, uses: uses.get(o.id) ?? 0, mark: person ? <PersonMark id={o.id} name={o.label} /> : optionMark(field, o, 'sm'), aliases: formerNames(o.id) ?? [] }));
  return (
    <Combobox
      // A una persona se la busca con las mismas palabras en todas partes.
      {...(person && create && !lent ? { placeholder: say('contacts.who.placeholder') } : {})}
      {...rest}
      options={options}
      value={value}
      onChange={onChange}
      {...(onClear === undefined ? {} : { onClear })}
      {...(create && !lent ? { onCreate: async (name: string) => onChange(await add(name)) } : {})}
    />
  );
}
