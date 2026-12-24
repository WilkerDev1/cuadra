// Nada que enseñar. Antes de decir «aquí van tus movimientos» se mira si los hay en otras fechas: con el mes en curso
// vacío (día 1, o recién importado un extracto del mes pasado) el libro parecía haber perdido los datos. El libro entero sin
// estrenar no pasa por aquí: es `StartLedger`.
import type { TxFilter } from '../../../core';
import { useTotals } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { Button, EmptyState, Skeleton } from '../../../ui';
import { isDateLimited } from '../logic/filterChips';

export interface EmptyLedgerProps {
  filter: TxFilter;
  filtered: boolean;
  message: string;
  onClearFilters?: () => void;
  onAllDates?: () => void;
}

export function EmptyLedger({ filter, filtered, message, onClearFilters, onAllDates }: EmptyLedgerProps) {
  const t = useT();
  const everywhere = useTotals({ ...filter, period: { preset: 'all' } });
  const elsewhere = onAllDates !== undefined && isDateLimited(filter) ? everywhere : null;

  if (elsewhere !== null && elsewhere.isPending) return <Skeleton rows={3} />;
  const others = elsewhere?.data?.count ?? 0;
  if (others > 0 && onAllDates !== undefined)
    return <EmptyState message={t('ledger.empty.otherDates', { n: others })} action={<Button onClick={onAllDates}>{t('ledger.empty.allDates')}</Button>} />;
  if (filtered)
    return (
      <EmptyState
        message={t('ledger.empty.filtered')}
        {...(onClearFilters === undefined ? {} : { action: <Button onClick={onClearFilters}>{t('ledger.filter.clear')}</Button> })}
      />
    );
  return <EmptyState message={message} />;
}
