import { useId, type ReactNode } from 'react';
import { LongList, type ListItemProps } from '../../../ui';

/** Un trozo de la lista con su nombre arriba, que se queda a la vista al bajar. `tiles`: con sitio, varios por renglón. */
export function Group<T extends { id: string }>({ title, total, tiles = false, items, render }: { title: string; total?: ReactNode; tiles?: boolean; items: readonly T[]; render: (item: T, place?: ListItemProps['place']) => ReactNode }) {
  const id = useId();
  return (
    <section className="ui-listgroup ppl-group" data-tiles={tiles || undefined} aria-labelledby={id}>
      <div className="ui-listgroup__head">
        <h2 id={id}>{title}</h2>
        {total === undefined ? null : <span className="ui-listgroup__total">{total}</span>}
      </div>
      <LongList items={items} keyOf={(x) => x.id} label={title} estimate={76}>{render}</LongList>
    </section>
  );
}
