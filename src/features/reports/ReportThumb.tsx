// La primera hoja del informe que toca, de verdad y con las cifras de ahora, a escala del sitio que tenga. Es una
// estampa: ni se lee con el teclado ni se toca; el nombre y el enlace van al lado.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { ReportDocument } from '../../core';
import { PAPER_WIDTH_REM, ReportPaper } from './ReportPaper';

export function FirstSheet({ doc, title }: { doc: ReportDocument | undefined; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    const observer = new ResizeObserver(() => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setZoom(el.clientWidth / rem / PAPER_WIDTH_REM);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={box} className="rep-first" aria-hidden="true" inert style={zoom === null ? undefined : ({ '--rep-zoom': zoom } as CSSProperties)}>
      {doc === undefined ? <div className="rep-paper" data-fit="" /> : <ReportPaper doc={doc} title={title} zoom={zoom} />}
    </div>
  );
}
