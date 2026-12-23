// La hoja de un informe en pequeño: el documento de verdad, con las cifras de ahora, a escala. Se arma solo cuando
// asoma en la pantalla. Es una estampa: ni se lee ni se toca; el nombre y el enlace van debajo.
import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useWorkspaceId } from '../../app/data/hooks';
import type { ReportDocument } from '../../core';
import type { ReportRecipe } from './model';
import { ReportPaper } from './ReportPaper';
import { useReportDoc } from './useReport';

/** Lo que cabe en lo que se ve de la hoja. El resto no se pinta. */
const ROWS = 24;
/** Ancho de una hoja carta y lo que se le deja de mesa a los lados, en rem. */
const SHEET = 46;
const DESK = 2;

/** Los informes en fila. Mide el ancho de una pieza y dice a qué escala va su hoja. */
export function ReportShelf({ label, children }: { label: string; children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = list.current;
    if (el === null) return;
    const observer = new ResizeObserver(() => {
      const tile = el.firstElementChild;
      if (tile !== null) setWidth(tile.clientWidth / (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <ul ref={list} className="rep-shelf" aria-label={label} style={width === null ? undefined : ({ '--thumb-w': `${width}rem`, '--thumb-zoom': Math.max(0.05, (width - DESK) / SHEET) } as CSSProperties)}>
      {children}
    </ul>
  );
}

const without = (doc: ReportDocument, keep: 'movements' | 'rest'): ReportDocument => ({
  ...doc,
  movements: keep === 'movements' ? (doc.movements ?? []).slice(0, ROWS) : null,
  voided: null,
  byField: keep === 'movements' ? [] : doc.byField,
  recipe: { ...doc.recipe, sections: doc.recipe.sections.filter((s) => (s === 'movements') === (keep === 'movements')) },
});

export const ReportThumb = memo(function ReportThumb({ recipe, name }: { recipe: ReportRecipe; name: string }) {
  const ws = useWorkspaceId();
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        setSeen(true);
        observer.disconnect();
      },
      { rootMargin: '200px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const doc = useDeferredValue(useReportDoc(ws, seen ? recipe : null).data);
  const pages = useMemo(() => {
    if (doc === undefined) return [];
    const first = { part: 'rest', doc: without(doc, 'rest') };
    return doc.movements === null || doc.movements.length === 0 ? [first] : [first, { part: 'movements', doc: without(doc, 'movements') }];
  }, [doc]);
  return (
    <div ref={box} className="rep-thumb" aria-hidden="true" inert data-pages={pages.length > 1 || undefined}>
      {pages.length === 0 ? (
        <div className="rep-thumb__sheet">
          <div className="rep-paper" />
        </div>
      ) : (
        pages.map((p) => (
          <div key={p.part} className="rep-thumb__sheet" data-part={p.part}>
            <ReportPaper doc={p.doc} title={name} />
          </div>
        ))
      )}
    </div>
  );
});
