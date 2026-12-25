import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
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
  const prev = useRef<HTMLButtonElement>(null);
  const went = useRef(false);
  // Al llegar al último mes, «siguiente» se apaga con el foco encima y este se perdería: pasa a «anterior».
  useEffect(() => {
    if (nextDisabled && went.current) prev.current?.focus();
    went.current = false;
  }, [label, nextDisabled]);
  const next = () => {
    went.current = true;
    onStep(1);
  };
  return (
    <span className="ui-month" data-year={/\d/.test(label) || undefined}>
      <IconButton ref={prev} icon={ChevronLeft} label={t('ui.month.prev')} onClick={() => onStep(-1)} />
      <span aria-live="polite">{label}</span>
      <IconButton icon={ChevronRight} label={t('ui.month.next')} disabled={nextDisabled} onClick={next} />
    </span>
  );
}
