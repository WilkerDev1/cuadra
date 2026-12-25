import type { ReactNode } from 'react';
import { useCurrency, useFields, useWorkspaceId } from '../../../app/data/hooks';
import { useFormerNames } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useToday } from '../../../app/state/day';
import type { ContactSummary, DebtSide, Id } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Combobox, PersonMark, type ComboOption } from '../../../ui';
import { lastText, positionOf, type Position } from '../logic/people';

export interface PersonPickProps {
  value: Id | null;
  onChange: (id: Id) => void;
  onClear?: () => void;
  /** Qué falta enseñar a la derecha: lo que debe (`owed`) o lo que se le debe. */
  side: DebtSide;
  /** Solo quien tiene algo de ese lado (cobrar, pagar). Sin él, todas, y se puede crear al escribir. */
  onlyPending?: boolean;
  layout?: 'popover' | 'inline';
  /** Segunda línea de cada quien, en lugar de la última vez: cuándo vence lo suyo. */
  hint?: (id: Id) => string | null;
  /** Más filas: deudas sin persona. */
  extra?: readonly ComboOption[];
  id?: string;
  label?: string;
  /** Es por donde se empieza. Con el dedo no toma el foco: primero se elige y el teclado taparía la lista. */
  autoFocus?: boolean;
}

/** Quién va antes que con quien más se trata: a quien se le pasó la fecha, quien ya tiene cuenta abierta y, después, la clientela (o los proveedores, del otro lado). */
const weight = (c: ContactSummary, p: Position | null, side: DebtSide): number =>
  (p?.overdue === true ? 1_000_000 : 0) + (p === null ? 0 : 500_000) + (c.kind === (side === 'owed' ? 'customer' : 'supplier') || c.kind === 'both' ? 100_000 : 0);

/** Cuántas personas salen en grande: las de todos los días, donde llega el pulgar. */
const FEATURED = 4;

/** Elegir a quién por su cara, con lo que falta al lado. Escribir un nombre nuevo lo crea ahí mismo. */
export function PersonPick({ value, onChange, onClear, side, onlyPending = false, layout = 'popover', hint, extra = [], id, label, autoFocus = false }: PersonPickProps): ReactNode {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const q = useCuadraQuery(queryDefs.contacts(ws, onlyPending ? { side } : {}));
  const formerNames = useFormerNames(useFields().data?.find((f) => f.role === 'contact'));
  const create = useCuadraMutation((c, name: string) => c.contacts.create({ workspaceId: ws, name }), {
    successToast: (c) => ({ key: 'common.picker.optionCreated', params: { name: c.name } }),
  });
  const options: ComboOption[] = (q.data?.items ?? []).map((c) => {
    const p = positionOf(c, side);
    const line = (hint === undefined ? null : hint(c.id)) ?? lastText(c.lastDate, today);
    // Lo que ya hay con cada quien se ve aunque sea del otro lado; para el orden solo cuenta el de este formulario.
    const has = p ?? (onlyPending ? null : positionOf(c));
    return {
      value: c.id,
      label: c.name,
      mark: <PersonMark id={c.id} name={c.name} />,
      aliases: formerNames(c.id) ?? [],
      inactive: !c.active,
      uses: c.movementCount + weight(c, p, side),
      ...(line === null ? {} : { hint: line }),
      ...(has === null
        ? {}
        : {
            detail: (
              <span className="ppl-owes">
                {onlyPending ? null : t(has.side === 'owed' ? 'contacts.pick.owed' : 'contacts.pick.owe')} <AmountText minor={has.minor} currency={currency} neutral />
              </span>
            ),
          }),
    };
  });
  return (
    <Combobox
      options={[...options, ...extra]}
      value={value}
      onChange={onChange}
      layout={layout}
      featured={FEATURED}
      label={label ?? t('contacts.who')}
      placeholder={t(onlyPending ? 'contacts.search' : 'contacts.who.placeholder')}
      {...(id === undefined ? {} : { id })}
      autoFocus={autoFocus && window.matchMedia('(hover: hover)').matches}
      {...(onClear === undefined ? {} : { onClear })}
      // Sin la lista delante no se sabe si ya está: un Enter rápido crearía a otra «Carmen».
      {...(onlyPending || q.data === undefined ? {} : { onCreate: async (name: string) => onChange((await create.mutateAsync(name)).value.id) })}
    />
  );
}
