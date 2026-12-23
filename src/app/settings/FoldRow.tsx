// Una fila que se abre en el sitio y enseña lo suyo debajo. Lo que se toca sin abrirla (interruptor, asa) va a la derecha.
import { ChevronDown } from 'lucide-react';
import { useId, type ReactNode, type RefCallback } from 'react';

export interface FoldRowProps {
  /** Icono o distintivo. */
  lead: ReactNode;
  title: ReactNode;
  hint?: ReactNode;
  /** Encendido: el icono va en color. */
  on?: boolean;
  /** Ya no se usa: el nombre va atenuado. */
  muted?: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  control?: ReactNode;
  /** Lo que pone `useSortable` en la fila. */
  sort?: { ref: RefCallback<HTMLElement>; 'data-lifted'?: ''; 'data-drop'?: 'before' | 'after' };
  /** Solo se monta abierta. */
  children: ReactNode;
}

export function FoldRow({ lead, title, hint, on, muted, open, onOpen, control, sort, children }: FoldRowProps) {
  const body = useId();
  return (
    <div role="listitem" className="ajfold" data-on={on || undefined} data-muted={muted || undefined} data-open={open || undefined} {...sort}>
      <div className="ajfold__head">
        <button type="button" className="ajfold__main" aria-expanded={open} aria-controls={body} onClick={() => onOpen(!open)}>
          {lead}
          <span className="ajrow__text">
            <span className="ajrow__title">{title}</span>
            {hint === undefined ? null : <span className="ajrow__hint">{hint}</span>}
          </span>
          <ChevronDown aria-hidden="true" className="ajfold__go" />
        </button>
        {control}
      </div>
      <div id={body} className="ajfold__body" inert={!open}>
        <div className="ajfold__in">{open ? <div className="ajfold__detail">{children}</div> : null}</div>
      </div>
    </div>
  );
}
