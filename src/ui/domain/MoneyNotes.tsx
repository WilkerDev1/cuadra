import type { Currency, Minor } from '../../core/types';
import { useT } from '../../i18n';
import { cx } from '../lib';
import { AmountText } from './AmountText';

export interface MoneyNotesProps {
  /** Lo que se ve en grande: lo que hay hoy. */
  todayMinor: Minor;
  /** Lo ya anotado con fecha posterior a hoy, con signo. */
  scheduledMinor?: Minor;
  /** Lo que queda en cuentas archivadas, que no está en el total. */
  archivedMinor?: Minor;
  currency?: Currency;
  /** Cuando no va pegada a su cifra (el pie de un estado en papel), qué es lo que queda así. */
  scheduledLabel?: string;
  /** `parens` en los informes: los negativos, como en sus tablas. */
  notation?: 'sign' | 'parens';
  onForest?: boolean;
  className?: string;
}

/**
 * Letra pequeña bajo un saldo. El saldo es siempre lo que hay hoy; aquí va, solo si difiere, en cuánto queda con lo
 * ya fechado y cuánto hay fuera, en cuentas archivadas. Sin nada que decir no pinta nada.
 */
export function MoneyNotes({ todayMinor, scheduledMinor = 0, archivedMinor = 0, currency, scheduledLabel, notation = 'sign', onForest, className }: MoneyNotesProps) {
  const t = useT();
  if (scheduledMinor === 0 && archivedMinor === 0) return null;
  const line = (label: string, minor: Minor) => (
    <span className="ui-money-notes__line">
      <span>{label}</span> <AmountText minor={minor} size="row" notation={notation} neutral {...(currency === undefined ? {} : { currency })} {...(onForest === true ? { onForest } : {})} />
    </span>
  );
  return (
    <span className={cx('ui-money-notes', onForest === true && 'ui-money-notes--forest', className)}>
      {scheduledMinor === 0 ? null : line(scheduledLabel ?? t('ui.money.scheduled'), todayMinor + scheduledMinor)}
      {archivedMinor === 0 ? null : line(t('ui.money.archived'), archivedMinor)}
    </span>
  );
}
