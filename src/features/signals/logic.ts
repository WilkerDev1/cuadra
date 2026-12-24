// Lo que la pantalla y la ficha hacen con las señales antes de pintarlas. Sin React: se prueba en logic.test.ts.
import type { Id, Signal, SignalRule } from '../../core';
import { parseSignalKey } from '../../core/signals';

/** Las de cada regla, en el orden en que la primera de cada una aparece: las importantes van delante. */
export function ruleCounts(signals: readonly Signal[]): { rule: SignalRule; n: number }[] {
  const counts = new Map<SignalRule, number>();
  for (const s of signals) counts.set(s.rule, (counts.get(s.rule) ?? 0) + 1);
  return [...counts].map(([rule, n]) => ({ rule, n }));
}

/** El conteo del que habla: el de la señal de caja, o el que iba en la clave de la que cambió después de contar. */
export function countIdOf(s: Pick<Signal, 'key' | 'rule' | 'cashCountId'>): Id | null {
  if (s.cashCountId !== null) return s.cashCountId;
  return s.rule === 'changed_after_count' && parseSignalKey(s.key) !== null ? (s.key.split(':')[2] ?? null) : null;
}

/** El largo de cada barra sobre la mayor de las dos; la pequeña no desaparece. */
export function barWidths(a: number, b: number): [number, number] {
  const most = Math.max(Math.abs(a), Math.abs(b), 1);
  const width = (n: number) => (n === 0 ? 0 : Math.max(0.02, Math.abs(n) / most));
  return [width(a), width(b)];
}

// Donde el dibujo son dos fechas no enseña cuánto: la cifra se pone aparte. En los demás ya la dibuja.
export const isDated = (rule: Signal['rule']): boolean => rule === 'late_void' || rule === 'backdated' || rule === 'changed_after_count';

/** Dos iguales con los dos delante: el dibujo ya dice cuál es el otro y de cuándo, y no se repite en palabras. */
export const drawnTwice = (s: Pick<Signal, 'rule' | 'facts'>): boolean => s.rule === 'duplicate' && s.facts['batchCount'] === undefined;
