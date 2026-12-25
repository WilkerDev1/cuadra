import { Bot, Plus, SquareTerminal } from 'lucide-react';
import type { CSSProperties } from 'react';
import { GLYPHS } from './glyphs';
import { TERMINAL } from './who';
import './proposals.css';


/** La ficha de la fila que añade otro. */
export const ADD = 'add';

export interface ProgramMarkProps {
  program: string;
  /** `waiting`: se le espera. `on`: ya llamó. Sin nada, no está conectado. */
  state?: 'waiting' | 'on' | undefined;
  /** Lado (CSS). Por defecto 2.5rem. */
  size?: string;
}

/** El icono de un programa sobre su ficha, que cambia de forma al conectarse. Decorativo: el nombre y el estado van al lado. */
export function ProgramMark({ program, state, size }: ProgramMarkProps) {
  const glyph = GLYPHS[program];
  const Icon = program === TERMINAL ? SquareTerminal : program === ADD ? Plus : Bot;
  return (
    <span className="cx-mark" data-state={state} aria-hidden="true" style={size === undefined ? undefined : ({ '--size': size } as CSSProperties)}>
      {glyph === undefined ? (
        <Icon />
      ) : (
        <svg viewBox={glyph.viewBox} fill="currentColor" fillRule="evenodd">
          <path d={glyph.d} />
        </svg>
      )}
    </span>
  );
}
