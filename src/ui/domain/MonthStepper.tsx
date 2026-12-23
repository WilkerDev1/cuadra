import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useT } from '../../i18n';
import { IconButton } from '../primitives/Button';

export interface MonthStepperProps {
  /** El mes que se está viendo, ya escrito. */
  label: string;
  onStep: (by: -1 | 1) => void;
  nextDisabled?: boolean;
}

/** ‹ Noviembre 2026 ›. Para lo que va mes a mes; un periodo cualquiera es `PeriodPicker`. */
export function MonthStepper({ label, onStep, nextDisabled = false }: MonthStepperProps) {
  const t = useT();
  return (
    <span className="ui-month" data-year={/\d/.test(label) || undefined}>
      <IconButton icon={ChevronLeft} label={t('ui.month.prev')} onClick={() => onStep(-1)} />
      <span aria-live="polite">{label}</span>
      <IconButton icon={ChevronRight} label={t('ui.month.next')} disabled={nextDisabled} onClick={() => onStep(1)} />
    </span>
  );
}
