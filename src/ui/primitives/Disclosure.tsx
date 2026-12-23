import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export interface DisclosureProps {
  /** Lo que guarda: «Más», «Historial». */
  label: ReactNode;
  /** Al lado del rótulo: cuántos, o lo que ya hay puesto dentro. */
  aside?: ReactNode;
  /** Abierto de entrada: lo de dentro ya tiene algo que mirar. */
  open?: boolean;
  children: ReactNode;
}

/** Lo que no hace falta casi nunca, plegado en el sitio. Su contenido no se monta hasta que se abre. */
export function Disclosure({ label, aside, open = false, children }: DisclosureProps) {
  const [opened, setOpened] = useState(open);
  return (
    <details className="ui-detail__history" open={open} onToggle={(e) => e.currentTarget.open && setOpened(true)}>
      <summary>
        <span>{label}</span>
        {aside === undefined ? null : <span className="ui-detail__count num">{aside}</span>}
        <ChevronDown aria-hidden="true" />
      </summary>
      <div className="ui-detail__historybody">{opened ? children : null}</div>
    </details>
  );
}
