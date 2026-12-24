// Lo que se acaba de resolver se queda un instante en su sitio, ya hecho, y después se va. Sin eso, la fila desaparece
// bajo el dedo y no se sabe si se anotó o si la lista saltó.
import { useEffect, useState } from 'react';
import type { AttentionLine } from '../../../app/data/attention';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { withTransition } from '../../../ui';
import { inPlace, isAnswer, resolvedBetween } from '../logic/pending';

/** Lo que se tarda en ver la marca. Menos no se lee; más, estorba a quien sigue con la siguiente. */
const HOLD_MS = 900;

export interface Settling {
  lines: readonly AttentionLine[];
  /** Los que se están yendo. */
  done: ReadonlySet<string>;
}

/**
 * `data` indefinida mientras lee. Al cambiar de espacio se monta de nuevo: lo de uno no se da por hecho en otro. Que una
 * fila se vaya no basta para darla por hecha: tiene que haberse ido por una respuesta (`isAnswer`), no por omitirla,
 * cambiarle la fecha o perdonarla desde su ficha.
 */
export function useSettling(now: readonly AttentionLine[], later: readonly AttentionLine[]): Settling {
  const cuadra = useCuadra();
  // El aviso del cambio llega antes que la lista vuelta a leer.
  const [answered, setAnswered] = useState(false);
  useEffect(() => cuadra.subscribe((e) => setAnswered(isAnswer(e.reason))), [cuadra]);
  const [seen, setSeen] = useState(now);
  const [shown, setShown] = useState({ lines: now, done: [] as readonly AttentionLine[] });
  if (seen !== now) {
    // Durante el pintado, no en un efecto: si no, la lista se vería un instante sin la fila.
    setSeen(now);
    const gone = answered ? resolvedBetween(shown.lines, now, later) : [];
    setShown({ lines: inPlace(now, gone, shown.lines), done: gone });
  }
  useEffect(() => {
    if (shown.done.length === 0) return;
    const id = window.setTimeout(() => void withTransition(() => setShown({ lines: now, done: [] })), HOLD_MS);
    return () => window.clearTimeout(id);
  }, [shown, now]);
  return { lines: shown.lines, done: new Set(shown.done.map((l) => l.id)) };
}
