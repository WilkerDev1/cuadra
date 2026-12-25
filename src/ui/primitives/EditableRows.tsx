// Una lista que se escribe: cada fila con su asa y su ×, y lo que se quita se puede deshacer en el mismo sitio. El
// renglón en blanco del final (`blank`) se vuelve fila en cuanto se escribe en él. Para textos sueltos, `TextList`.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useT } from '../../i18n';
import { cx } from '../lib';
import { SortGrip, useSortable, type SortItem } from './Sortable';

export interface EditableRowsProps<T extends SortItem> {
  /** Qué lista es: «Opciones». Nombre accesible. */
  label: string;
  /** `name`: cómo se llama la fila en «Quitar…», «Mover…» y «Quitaste…». */
  rows: readonly T[];
  onChange: (rows: T[]) => void;
  children: (row: T, index: number) => ReactNode;
  /** El renglón en blanco del final: se ve como una fila, sin asa ni ×. Al escribir en él, añádelo a `rows` con su mismo id. */
  blank?: T;
  sortable?: boolean;
  /** Con estas filas o menos no se quita ninguna. */
  min?: number;
  /** La que no se quita nunca (en un reparto, la que se queda con lo que falta). */
  keep?: (row: T) => boolean;
  className?: string;
}

/** Lo que se tarda en darse cuenta de que no era esa. */
const UNDO_MS = 10_000;

export function EditableRows<T extends SortItem>({ label, rows, onChange, children, blank, sortable = true, min = 0, keep, className }: EditableRowsProps<T>) {
  const t = useT();
  const undo = useRef<HTMLButtonElement>(null);
  const [gone, setGone] = useState<{ row: T; at: number } | null>(null);
  const sort = useSortable({
    items: rows,
    onOrder: (ids) => {
      onChange(ids.flatMap((id) => rows.find((r) => r.id === id) ?? []));
      return Promise.resolve(true);
    },
  });
  useEffect(() => {
    if (gone === null) return;
    undo.current?.focus({ preventScroll: true });
    const timer = window.setTimeout(() => setGone(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [gone]);

  const remove = (row: T) => {
    setGone({ row, at: rows.indexOf(row) });
    onChange(rows.filter((r) => r !== row));
  };
  const back = () => {
    if (gone === null) return;
    onChange(rows.toSpliced(gone.at, 0, gone.row));
    setGone(null);
  };
  const movable = sortable && rows.length > 1;
  const line = (row: T, index: number, real: boolean) => (
    <div key={row.id} role="listitem" className="ui-rowedit" data-blank={real ? undefined : ''} {...(real ? sort.itemProps(row.id) : {})}>
      {real && movable ? <SortGrip bind={sort.grip(row.id)} className="ui-rowedit__grip" /> : <span className="ui-rowedit__grip" data-off="" />}
      <div className="ui-rowedit__body">{children(row, index)}</div>
      {real && rows.length > min && keep?.(row) !== true ? (
        <button type="button" className="ui-iconbtn ui-iconbtn--ghost ui-rowedit__x" aria-label={t('ui.remove', { name: row.name })} onClick={() => remove(row)}>
          <X aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
  const lines = sort.items.map((row, i) => line(row, i, true));
  if (blank !== undefined) lines.push(line(blank, rows.length, false));
  if (gone !== null) {
    lines.splice(
      Math.min(gone.at, lines.length),
      0,
      <div key="gone" role="listitem" className="ui-rowedit ui-rowedit--gone">
        <p role="status">{t('ui.rows.removed', { name: gone.row.name })}</p>
        <button ref={undo} type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={back}>
          {t('ui.undo')}
        </button>
      </div>,
    );
  }
  return (
    <div className={cx('ui-rowsedit', !movable && 'ui-rowsedit--still', className)}>
      <div role="list" aria-label={label} className="ui-rowsedit__list">
        {lines}
      </div>
      {sort.status}
    </div>
  );
}
