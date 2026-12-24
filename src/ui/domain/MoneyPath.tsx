// De dónde salió el dinero y a dónde fue: una cuenta, una persona u otra cuenta. Cada punta lleva a su ficha. Si solo se
// sabe una, va sola.
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';

export interface PathEnd {
  /** Qué punta es, para quien no ve la flecha: «Desde», «Hacia», «Cuenta». */
  label: string;
  name: string;
  /** `PersonMark` o `AccountMark`. */
  mark: ReactNode;
  href?: string;
}

/** Con un nombre más largo, a media ficha serían seis renglones: van una punta sobre la otra. */
const LONG = 30;

export function MoneyPath({ ends }: { ends: readonly [PathEnd] | readonly [from: PathEnd, to: PathEnd] }) {
  return (
    <dl className="ui-path" data-ends={ends.length} data-stacked={(ends.length > 1 && ends.some((e) => e.name.length > LONG)) || undefined}>
      {ends.map((end, i) => (
        <div key={i} className="ui-path__end">
          <dt className="visually-hidden">{end.label}</dt>
          <dd>
            {end.mark}
            {end.href === undefined ? <span>{end.name}</span> : <a href={end.href}>{end.name}</a>}
          </dd>
          {i === 0 ? null : <ArrowRight aria-hidden="true" className="ui-path__way" />}
        </div>
      ))}
    </dl>
  );
}
