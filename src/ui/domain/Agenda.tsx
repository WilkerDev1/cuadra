import type { ReactNode } from 'react';
import { tap } from '../primitives/Empty';

export interface AgendaItem {
  id: string;
  /** El día, ya escrito: «9 ene». */
  day: string;
  date?: string;
  late?: boolean;
  title: ReactNode;
  meta?: ReactNode;
  amount?: ReactNode;
  href: string;
  onOpen: () => void;
}

/** Lo que viene, por su día: la fecha delante, como en un calendario de pared. Cada línea abre lo suyo. */
export function Agenda({ items, label }: { items: readonly AgendaItem[]; label?: string }) {
  return (
    <ol className="ui-agenda" aria-label={label}>
      {items.map((x) => {
        const [day, ...month] = x.day.split(' ');
        return (
          <li key={x.id}>
            <a className="ui-state" href={x.href} onClick={tap(x.onOpen)}>
              <time {...(x.date === undefined ? {} : { dateTime: x.date })} data-late={x.late || undefined}><strong>{day}</strong> {month.join(' ')}</time>
              <span className="ui-agenda__who">{x.title}{x.meta === undefined ? null : <small>{x.meta}</small>}</span>
              {x.amount}
            </a>
          </li>
        );
      })}
    </ol>
  );
}
