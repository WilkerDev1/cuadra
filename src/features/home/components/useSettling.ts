// Lo que se acaba de resolver se queda un instante en su sitio, ya hecho, y después se va. Sin eso, la fila desaparece
// bajo el dedo y no se sabe si se anotó o si la lista saltó.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AttentionLine } from '../../../app/data/attention';
import { withTransition } from '../../../ui';
import { inPlace, resolvedBetween } from '../logic/pending';

/** Lo que se tarda en ver la marca. Menos no se lee; más, estorba a quien sigue con la siguiente. */
const HOLD_MS = 900;

export interface Settling {
  lines: readonly AttentionLine[];
  /** Los que se están yendo. */
  done: ReadonlySet<string>;
  /** «Esta vez no» también quita la fila, pero no es algo hecho: se va sin marca. */
  quiet: (id: string) => void;
}

/** `data` indefinida mientras lee. Al cambiar de espacio se monta de nuevo: lo de uno no se da por hecho en otro. */
export function useSettling(now: readonly AttentionLine[], later: readonly AttentionLine[]): Settling {
  const skipped = useRef(new Set<string>());
  const [seen, setSeen] = useState(now);
  const [shown, setShown] = useState({ lines: now, done: [] as readonly AttentionLine[] });
  if (seen !== now) {
    // Durante el pintado, no en un efecto: si no, la lista se vería un instante sin la fila.
    setSeen(now);
    const gone = resolvedBetween(shown.lines, now, later).filter((l) => !skipped.current.has(l.id));
    setShown({ lines: inPlace(now, gone, shown.lines), done: gone });
  }
  useEffect(() => {
    if (shown.done.length === 0) return;
    const id = window.setTimeout(() => void withTransition(() => setShown({ lines: now, done: [] })), HOLD_MS);
    return () => window.clearTimeout(id);
  }, [shown, now]);
  const quiet = useCallback((id: string) => void skipped.current.add(id), []);
  return { lines: shown.lines, done: new Set(shown.done.map((l) => l.id)), quiet };
}
