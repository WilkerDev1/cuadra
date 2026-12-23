import { textWidth } from './metrics';
import { INK, PAGE, type Mark, type Paper } from './paper';
import './paper.css';

function Drawn({ mark }: { mark: Mark }) {
  switch (mark.type) {
    case 'text':
      return (
        // El ancho va dicho: con otra letra parecida, cada cosa sigue en su sitio.
        <text x={mark.x} y={mark.y} fontSize={mark.size} fontWeight={mark.bold ? 700 : 400} textAnchor={mark.align} fill={INK[mark.ink]} {...(mark.text.length > 1 ? { textLength: textWidth(mark.text, mark.size, mark.bold), lengthAdjust: 'spacingAndGlyphs' } : {})}>
          {mark.text}
        </text>
      );
    case 'rule':
      return <line x1={mark.x1} x2={mark.x2} y1={mark.y} y2={mark.y} stroke={INK[mark.ink]} strokeWidth={mark.weight} />;
    case 'box':
      return <rect x={mark.x} y={mark.y} width={mark.width} height={mark.height} fill={INK[mark.ink]} />;
    case 'image':
      return <image href={mark.src} x={mark.x} y={mark.y} width={mark.width} height={mark.height} preserveAspectRatio="xMidYMid meet" />;
  }
}

export interface Strip {
  marks: readonly Mark[];
  /** Qué trozo de la hoja se ve, en puntos. */
  y: number;
  height: number;
}

/** Trozos de una hoja recortados del papel de verdad: el membrete, el pie. En estrecho se ve su lado izquierdo, legible. */
export function PaperStrips({ strips, label }: { strips: readonly Strip[]; label: string }) {
  return (
    <div className="paper-strips" role="img" aria-label={label}>
      {strips.map(({ marks, y, height }, i) => (
        <div key={i} className="paper-strip">
          <svg className="paper__page" viewBox={`24 ${y} ${PAGE.width - 48} ${height}`} style={{ aspectRatio: `${PAGE.width - 48} / ${height}` }} aria-hidden="true">
            {marks.map((m, j) => (
              <Drawn key={j} mark={m} />
            ))}
          </svg>
        </div>
      ))}
    </div>
  );
}

/** Las hojas, una debajo de otra. `label` dice qué es para quien no la ve; los datos están también en la pantalla. */
export function PaperView({ paper, label }: { paper: Paper; label: string }) {
  return (
    <div className="paper" role="img" aria-label={label}>
      {paper.pages.map((marks, i) => (
        <svg key={i} className="paper__page" viewBox={`0 0 ${PAGE.width} ${PAGE.height}`} aria-hidden="true">
          {marks.map((m, j) => (
            <Drawn key={j} mark={m} />
          ))}
        </svg>
      ))}
    </div>
  );
}
