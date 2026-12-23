// Qué periodo enseña el panel: anterior, siguiente, hoy, y de qué tamaño.
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useT } from '../../../i18n';
import { cx, IconButton, Segmented } from '../../../ui';
import type { PayCadence } from '../../../core';
import { periodKinds, type PeriodKind, type PeriodSel } from '../logic/period';

export function PeriodBar({ sel, unit, label, onChange }: { sel: PeriodSel; unit: PayCadence; label: string; onChange: (s: PeriodSel) => void }) {
  const t = useT();
  return (
    <div className="home-bar">
      <div className="home-bar__step">
        <IconButton icon={ChevronLeft} label={t('home.period.prev')} variant="ghost" onClick={() => onChange({ ...sel, offset: sel.offset - 1 })} />
        <p className="home-bar__label" aria-live="polite">
          <span className="home-bar__period">{label}</span>
        </p>
        <IconButton
          icon={ChevronRight}
          label={t('home.period.next')}
          variant="ghost"
          disabled={sel.offset >= 0}
          onClick={() => onChange({ ...sel, offset: Math.min(0, sel.offset + 1) })}
        />
        {/* Siempre en el DOM (oculto en el periodo actual) para que la barra no cambie de alto al navegar. */}
        <button type="button" className={cx('home-link home-bar__today', sel.offset >= 0 && 'is-hidden')} disabled={sel.offset >= 0} onClick={() => onChange({ ...sel, offset: 0 })}>
          {t('home.period.today')}
        </button>
      </div>
      <Segmented<PeriodKind>
        label={t('home.period.group')}
        value={sel.kind}
        onChange={(kind) => onChange({ kind, offset: 0 })}
        options={periodKinds(unit).map((k) => ({ value: k, label: t(`home.period.${k}`) }))}
      />
    </div>
  );
}
