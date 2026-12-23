// Nada que enseñar. Antes de decir «aquí van tus movimientos» se mira si los hay en otras fechas: con el mes en curso
// vacío (día 1, o recién importado un extracto del mes pasado) el libro parecía haber perdido los datos. Sin ninguno, el
// primero se escribe aquí mismo.
import { useState, type FormEvent } from 'react';
import type { TxFilter } from '../../../core';
import { useTotals, useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { Button, EmptyState, Field, Input, Skeleton } from '../../../ui';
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
    return <EmptyState variant="no-results" message={t('ledger.empty.otherDates', { n: others })} action={<Button onClick={onAllDates}>{t('ledger.empty.allDates')}</Button>} />;
  if (filtered)
    return (
      <EmptyState
        variant="no-results"
        message={t('ledger.empty.filtered')}
        {...(onClearFilters === undefined ? {} : { action: <Button onClick={onClearFilters}>{t('ledger.filter.clear')}</Button> })}
      />
    );
  return <EmptyState message={message} action={<FirstOne />} />;
}

/** «350 gasolina» y se abre Anotar con eso leído. */
function FirstOne() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    go(`/e/${ws}/nuevo?${new URLSearchParams(text.trim() === '' ? {} : { modo: 'texto', texto: text.trim() }).toString()}`);
  };
  return (
    <form className="lg-first" onSubmit={submit}>
      <Field label={t('ledger.empty.firstLabel')}>
        <Input value={text} placeholder={t('ledger.empty.firstExample')} enterKeyHint="go" autoComplete="off" onChange={(e) => setText(e.currentTarget.value)} />
      </Field>
      <Button type="submit" variant="filled">
        {t('ledger.empty.firstAction')}
      </Button>
    </form>
  );
}
