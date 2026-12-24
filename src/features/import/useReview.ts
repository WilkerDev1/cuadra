// Leer y revisar: cada lectura se puede cancelar, y las decisiones se guardan como lista para poder deshacer una o
// repetirlas si hay que volver a leer (al decir qué cuenta es «Popular», por ejemplo).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useCuadra } from '../../app/data/CuadraProvider';
import { wasCancelled, type ColumnMapping, type Decision, type Field, type Id, type Progress } from '../../core';
import { decided, readingOf, undone, type Reading } from './logic';
import { previewOf, type Source } from './source';

export interface UseReview {
  reading: Reading | null;
  /** Leyendo o guardando; con cuánto va si se sabe. */
  busy: { what: 'read' | 'save'; progress: Progress | null } | null;
  /** Si se cancela o falla, sigue lo que ya había. */
  read(source: Source, mapping: ColumnMapping | null, accountId: Id): Promise<'done' | 'cancelled' | 'failed'>;
  decide(...ds: Decision[]): void;
  undo(ds: readonly Decision[]): void;
  /** Vuelve a una lectura que se había dejado. */
  restore(reading: Reading): void;
  /** Algo largo que informa de su avance y se puede cancelar. */
  run<T>(what: 'read' | 'save', job: (pace: { onProgress: (p: Progress) => void; signal: AbortSignal }) => Promise<T>): Promise<T | null>;
  cancel(): void;
  clear(): void;
}

export function useReview(workspaceId: Id, fields: readonly Field[], onError: (error: unknown) => void): UseReview {
  const cuadra = useCuadra();
  const [reading, setReading] = useState<Reading | null>(null);
  const [busy, setBusy] = useState<UseReview['busy']>(null);
  const job = useRef<AbortController | null>(null);
  const cancel = useCallback(() => job.current?.abort(), []);
  useEffect(() => cancel, [cancel]);

  const run = async <T,>(what: 'read' | 'save', work: (pace: { onProgress: (p: Progress) => void; signal: AbortSignal }) => Promise<T>): Promise<T | null> => {
    job.current?.abort();
    const mine = new AbortController();
    job.current = mine;
    setBusy({ what, progress: null });
    try {
      const out = await work({ onProgress: (progress) => job.current === mine && setBusy({ what, progress }), signal: mine.signal });
      return mine.signal.aborted && what === 'read' ? null : out;
    } catch (error) {
      if (!wasCancelled(error)) onError(error);
      return null;
    } finally {
      if (job.current === mine) {
        job.current = null;
        setBusy(null);
      }
    }
  };

  return {
    reading,
    busy,
    run,
    cancel,
    clear: () => {
      cancel();
      setReading(null);
    },
    async read(source, mapping, accountId) {
      let failed = false;
      const base = await run('read', async (pace) => {
        try {
          return await previewOf(cuadra, workspaceId, accountId, source, mapping, pace);
        } catch (error) {
          failed = !wasCancelled(error);
          throw error;
        }
      });
      if (base === null) return failed ? 'failed' : 'cancelled';
      setReading((was) => readingOf(was, { source, mapping, accountId, base }, fields));
      return 'done';
    },
    decide: (...ds) => setReading((was) => was && decided(was, ds, fields)),
    undo: (ds) => setReading((was) => was && undone(was, ds, fields)),
    restore: (was) => {
      cancel();
      setReading(was);
    },
  };
}
