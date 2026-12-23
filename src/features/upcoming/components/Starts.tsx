// Vacío: lo que casi todo el mundo pone, en filas que se tocan. Cada una abre el formulario con su nombre escrito.
import { useId, type ReactNode } from 'react';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { List, ListItem } from '../../../ui';

export interface StartItem {
  key: string;
  name: string;
  to: string;
  lead?: ReactNode;
}

export function Starts({ ask, items }: { ask: string; items: readonly StartItem[] }) {
  const go = useGo();
  const id = useId();
  return (
    <section className="up-part up-starts" aria-labelledby={id}>
      <h2 id={id} className="t-title-lg">{ask}</h2>
      <List label={ask}>
        {items.map((i) => (
          <ListItem key={i.key} title={i.name} {...(i.lead === undefined ? {} : { lead: i.lead })} href={hrefOf(i.to)} onOpen={() => go(i.to)} chevron />
        ))}
      </List>
    </section>
  );
}
