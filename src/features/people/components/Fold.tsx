import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

/** Un trozo de la lista recogido en una fila: qué es, cuántas y cuánto suman. Se abre ahí mismo. */
export function Fold({ title, count, total, open = false, children }: { title: string; count: number; total?: ReactNode; open?: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(open);
  return (
    <details className="ppl-fold" open={open} onToggle={(e) => e.currentTarget.open && setOpened(true)}>
      <summary className="ui-state">
        <span className="ppl-fold__count num" aria-hidden="true">{count}</span>
        <h2>{title}</h2>
        {total}
        <ChevronDown aria-hidden="true" />
      </summary>
      {opened ? <div className="ppl-fold__in">{children}</div> : null}
    </details>
  );
}
