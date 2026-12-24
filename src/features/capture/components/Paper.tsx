// El papel de Anotar en el teléfono: el concepto y, en una sola fila, con qué se paga, cuándo, la foto y lo demás. Tocar un
// hueco cambia lo que ofrece el estante de debajo; el papel, el monto y las teclas no se mueven.
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import type { IsoDate } from '../../../core';
import { dayDiff, formatDayHeader, formatShortDate } from '../../../i18n/format';
import { cx } from '../../../ui';

/** `wide`: el hueco de en medio es un campo donde se escribe. */
export function Slots({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cx('cap-slots', wide && 'cap-slots--wide')} role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** Lo que cabe en su hueco: «Hoy», «Ayer» o «20 dic». */
export function formatSlotDay(iso: IsoDate, today: IsoDate): string {
  const back = dayDiff(today, iso);
  return back === 0 || back === 1 ? formatDayHeader(iso, today) : formatShortDate(iso, today);
}

export interface SlotProps {
  icon: LucideIcon;
  /** Lo que se ve; `name`, lo que se lee entero («Cuenta: Efectivo. Cambiar»). */
  children: ReactNode;
  name: string;
  onPress: () => void;
  /** Su estante o su panel está abierto. */
  open?: boolean;
  /** Dibujo encima y palabra debajo: lo que no tiene valor que enseñar. */
  small?: boolean;
  /** Ya lleva algo: la foto hecha, los datos puestos. */
  filled?: boolean;
  /** Hay que mirarlo: una fecha que no ha llegado, una cuenta sin elegir. */
  warn?: boolean;
  part?: string;
}

export function Slot({ icon: Icon, children, name, onPress, open, small = false, filled = false, warn = false, part }: SlotProps) {
  return (
    <button
      type="button"
      className={cx('cap-slot', 'ui-state', small && 'cap-slot--small', filled && 'is-filled', warn && 'is-warn')}
      aria-label={name}
      aria-expanded={open}
      data-part={part}
      onClick={onPress}
    >
      <Icon aria-hidden="true" />
      <span className="cap-slot__text">{children}</span>
    </button>
  );
}

/** Una lista larga o los datos que no caben en el papel, en el sitio de las teclas. El foco entra por su título. */
export function PanelIn({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current?.focus({ preventScroll: true }), []);
  return (
    <section className="cap-panel">
      <div className="cap-panel__head">
        <h2 className="cap-panel__title" ref={head} tabIndex={-1}>
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
