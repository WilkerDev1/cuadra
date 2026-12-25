// Qué impuestos lleva un movimiento, y cuánto es cada uno dentro de su monto. Lo usa el formulario al anotar y al editar.
import { useMemo, type ReactNode } from 'react';
import { computeTaxes, electronicExempts, isOfferedWith, type Id, type IsoDate, type Minor, type Tax, type TaxAmount } from '../../core';
import { useT } from '../../i18n';
import { Chip } from '../../ui';
import { useMoneyFormat, useWorkspaceId } from '../data/hooks';
import { queryDefs } from '../data/queryDefs';
import { useCuadraQuery } from '../data/useCuadraQuery';
import './record.css';

export interface TaxChipsProps {
  kind: 'income' | 'expense';
  date: IsoDate;
  amountMinor: Minor | null;
  taxIds: readonly Id[];
  onChange: (taxIds: Id[]) => void;
  /** Las cuentas ya guardadas, mientras no cambien el monto ni los impuestos. */
  saved?: readonly TaxAmount[];
  /** Por qué están puestos, si no los eligió la persona. */
  help?: string;
  /** Junto al rótulo, como el de un campo. */
  aside?: ReactNode;
  /** El comprobante escrito: hay retenciones que solo van con algunos. */
  voucher?: string;
  /** El monto se está escribiendo ahora: «Esconder montos» no lo tapa. */
  reveal?: boolean;
  /** Para la fila de una tabla: solo estos botones, con el rótulo sin verse y sin las cuentas. */
  only?: readonly Id[];
}

/** Los que hoy se pueden poner en ese movimiento, más los que ya lleva. */
export function offered(taxes: readonly Tax[], kind: 'income' | 'expense', date: IsoDate, chosen: readonly Id[]): Tax[] {
  const side = kind === 'income' ? 'in' : 'out';
  return taxes.filter((x) => chosen.includes(x.id) || (x.active && (x.appliesTo === 'both' || x.appliesTo === side) && (x.from === null || date >= x.from) && (x.to === null || date <= x.to)));
}

export function TaxChips({ kind, date, amountMinor, taxIds, onChange, saved, help, aside, voucher = '', reveal = false, only }: TaxChipsProps) {
  const t = useT('common');
  const money = useMoneyFormat({ reveal });
  const all = useCuadraQuery(queryDefs.allTaxes(useWorkspaceId())).data;
  const lines = useMemo((): readonly TaxAmount[] | null => {
    if (saved !== undefined) return saved;
    if (all === undefined || amountMinor === null || taxIds.length === 0) return [];
    try {
      return computeTaxes('total', amountMinor, taxIds.map((taxId) => ({ taxId })), new Map(all.map((x) => [x.id, x]))).lines;
    } catch {
      return null;
    }
  }, [all, amountMinor, saved, taxIds]);
  const number = voucher.trim().toUpperCase();
  const shown = offered(all ?? [], kind, date, only ?? taxIds).filter((x) => (only === undefined ? taxIds.includes(x.id) || isOfferedWith(x.key, number) : only.includes(x.id)));
  if (shown.length === 0) return null;
  // Se avisa y no se frena: quien retuvo de verdad tiene que poder anotarlo.
  const exempt = kind === 'expense' && electronicExempts(number, date) && shown.some((x) => x.key === 'ret_itbis_30' && taxIds.includes(x.id));
  return (
    <fieldset className="rec-taxes">
      <legend className={only === undefined ? undefined : 'visually-hidden'}>
        {t('tax.label')} {aside}
      </legend>
      <div className="rec-taxes__chips">
        {shown.map((x) => (
          <Chip key={x.id} selected={taxIds.includes(x.id)} onClick={() => onChange(taxIds.includes(x.id) ? taxIds.filter((id) => id !== x.id) : [...taxIds, x.id])}>
            {x.name}
          </Chip>
        ))}
      </div>
      {help === undefined ? null : <p className="rec-taxes__note">{help}</p>}
      <p className="rec-taxes__note" role="status" data-warn={lines === null || undefined}>
        {lines === null ? t('tax.tooMuch') : only !== undefined ? null : lines.map((l) => t('tax.line', { name: shown.find((x) => x.id === l.taxId)?.name ?? '', amount: money(l.amountMinor) })).join(' · ')}
      </p>
      {exempt ? (
        <p className="rec-taxes__note" role="status" data-warn>
          {t('tax.electronic')}
        </p>
      ) : null}
    </fieldset>
  );
}
