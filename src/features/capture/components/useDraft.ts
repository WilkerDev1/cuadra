// Un lote a medio anotar no se pierde: se guarda solo mientras se escribe y, al volver, sigue donde estaba.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import type { CaptureDrafts, Id } from '../../../core';

export interface DraftBox {
  /** Lo que había al abrir. */
  found: CaptureDrafts;
  /** Lo que hay ahora en una de las dos formas; `undefined`: nada, el lote se guardó o se descartó. */
  keep: <K extends keyof CaptureDrafts>(slot: K, draft: CaptureDrafts[K] | undefined) => void;
  /** Escribe ya lo último: antes de guardar, para que lo que se quite del borrador sea lo que se manda. */
  flush: () => Promise<void>;
}

const WAIT = 400;

/** `null` mientras se lee. Se lee una vez: lo que se escriba después manda sobre lo guardado. */
export function useDrafts(ws: Id): DraftBox | null {
  const { settings } = useCuadra();
  const [found, setFound] = useState<CaptureDrafts | null>(null);
  const now = useRef<CaptureDrafts>({});
  const written = useRef('{}');
  const timer = useRef<number | undefined>(undefined);
  const writing = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let live = true;
    const start = (drafts: CaptureDrafts) => {
      if (!live) return;
      now.current = drafts;
      written.current = JSON.stringify(drafts);
      setFound(drafts);
    };
    settings.getWs(ws, 'capture.draft').then(start, () => start({}));
    return () => {
      live = false;
    };
  }, [settings, ws]);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const text = JSON.stringify(now.current);
    if (text === written.current) return writing.current;
    written.current = text;
    // No poder guardar el borrador no estorba a quien está anotando: el lote sigue en pantalla.
    writing.current = settings.setWs(ws, 'capture.draft', now.current).then(
      () => undefined,
      () => undefined,
    );
    return writing.current;
  }, [settings, ws]);

  // Salir de la pantalla, cambiar de app o apagar el teléfono: lo último escrito ya está guardado.
  useEffect(() => {
    const away = () => void (document.visibilityState === 'hidden' && flush());
    document.addEventListener('visibilitychange', away);
    return () => {
      document.removeEventListener('visibilitychange', away);
      void flush();
    };
  }, [flush]);

  const keep = useCallback<DraftBox['keep']>(
    (slot, draft) => {
      const next = { ...now.current };
      if (draft === undefined) delete next[slot];
      else next[slot] = draft;
      now.current = next;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), WAIT);
    },
    [flush],
  );

  return found === null ? null : { found, keep, flush };
}
