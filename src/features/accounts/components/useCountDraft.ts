// Lo que se lleva contado sobrevive a abrir un movimiento de los que pueden explicar la diferencia, y a una recarga.
// Se queda en este aparato, en la pestaña, hasta guardar o hasta el día siguiente.
import { useCallback, useState } from 'react';
import type { Denomination, Id, IsoDate } from '../../../core';
import { emptyDraft, type CountDraft } from '../logic/count';

const keyOf = (accountId: Id) => `cuadra.count.${accountId}`;
const memory = new Map<Id, CountDraft>();

function load(accountId: Id): CountDraft | null {
  const kept = memory.get(accountId);
  if (kept !== undefined) return kept;
  try {
    return JSON.parse(window.sessionStorage.getItem(keyOf(accountId)) ?? 'null') as CountDraft | null;
  } catch {
    return null; // sin almacenamiento: queda la copia en memoria
  }
}
function save(accountId: Id, draft: CountDraft | null): void {
  if (draft === null) memory.delete(accountId);
  else memory.set(accountId, draft);
  try {
    if (draft === null) window.sessionStorage.removeItem(keyOf(accountId));
    else window.sessionStorage.setItem(keyOf(accountId), JSON.stringify(draft));
  } catch {
    /* igual que arriba */
  }
}

/** `sent`: lo contado que llega ya escrito, por encima de lo que hubiera a medias. */
export function useCountDraft(accountId: Id, today: IsoDate, denominations: readonly Denomination[] | null, sent: Partial<CountDraft> | null = null) {
  const [draft, setDraft] = useState<CountDraft>(() => {
    if (sent !== null) return { ...emptyDraft(today, denominations), ...sent };
    const kept = load(accountId);
    return kept !== null && kept.date === today ? { ...emptyDraft(today, denominations), ...kept } : emptyDraft(today, denominations);
  });
  const patch = useCallback(
    (part: Partial<CountDraft>) =>
      setDraft((now) => {
        const next = { ...now, ...part };
        save(accountId, next);
        return next;
      }),
    [accountId],
  );
  const clear = useCallback(() => save(accountId, null), [accountId]);
  return { draft, patch, clear };
}
