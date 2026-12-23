// Leer y revisar: cada lectura se puede cancelar, y las decisiones se guardan como lista para poder deshacer la última o
// repetirlas si hay que volver a leer (al decir qué cuenta es «Popular», por ejemplo).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useCuadra } from '../../app/data/CuadraProvider';
import { decide, startReview, wasCancelled, type ColumnMapping, type Decision, type Field, type Id, type ImportPreview, type Progress, type Review } from '../../core';
import type { Source } from './source';

interface Reading {
  base: ImportPreview;
  log: readonly Decision[];
  review: Review;
}

export interface UseReview {
  reading: Reading | null;
  /** Leyendo o guardando; con cuánto va si se sabe. */
  busy: { what: 'read' | 'save'; progress: Progress | null } | null;
  read(source: Source, mapping: ColumnMapping | null, accountId: Id, keep: boolean): Promise<'done' | 'cancelled' | 'failed'>;
  decide(...ds: Decision[]): void;
  /** Quita las últimas `n` decisiones. */
  undo(n: number): void;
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
    async read(source, mapping, accountId, keep) {
      let failed = false;
      const base = await run('read', async (pace) => {
        try {
          return source.kind === 'text'
            ? await cuadra.importCsv.previewText(workspaceId, accountId, source.text, pace)
            : mapping === null ? null : await cuadra.importCsv.preview(workspaceId, accountId, source.raw, mapping, pace);
        } catch (error) {
          failed = !wasCancelled(error);
          throw error;
        }
      });
      if (base === null) return failed ? 'failed' : 'cancelled';
      setReading((was) => {
        const log = keep ? (was?.log ?? []) : [];
        return { base, log, review: log.reduce((r, d) => decide(r, d, fields), startReview(base)) };
      });
      return 'done';
    },
    decide: (...ds) => setReading((was) => was && { ...was, log: [...was.log, ...ds], review: ds.reduce((r, d) => decide(r, d, fields), was.review) }),
    undo: (n) =>
      setReading((was) => {
        if (was === null) return was;
        const log = was.log.slice(0, Math.max(0, was.log.length - n));
        return { ...was, log, review: log.reduce((r, d) => decide(r, d, fields), startReview(was.base)) };
      }),
  };
}
