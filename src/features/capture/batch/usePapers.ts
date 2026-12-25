// Los papeles de la hoja: qué hay, cuál se mira, por dónde iba cada uno y si están a la vista. Esconderlos no los suelta.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { START_VIEW, type PaperView } from '../logic/view';
import { findPaper, keepPaper, prunePapers } from './paperStore';
import type { ManySheet, SheetPaper } from './useManySheet';

const SHOWN = 'cuadra.papel';
const liked = (): boolean => {
  try {
    return localStorage.getItem(SHOWN) !== 'no';
  } catch {
    return true;
  }
};

export function usePapers(sheet: ManySheet) {
  const { ws, change } = sheet;
  const { papers, rows } = sheet.data;
  /** `null`: se buscó y ya no está en este aparato. */
  const [files, setFiles] = useState<ReadonlyMap<string, File | null>>(new Map());
  const [open, setOpen] = useState(liked);
  const [at, setAt] = useState(0);
  const views = useRef(new Map<string, PaperView>());
  const index = Math.min(at, Math.max(0, papers.length - 1));

  const wanted = useMemo(() => [...papers.filter((p) => p.text === undefined).map((p) => p.id), ...rows.flatMap((r) => (r.photo === undefined ? [] : [r.photo]))].join(' '), [papers, rows]);
  useEffect(() => {
    let live = true;
    for (const id of wanted.split(' ').filter((i) => i !== '' && !files.has(i)))
      void findPaper(ws, id).then((file) => {
        if (live) setFiles((m) => new Map(m).set(id, file));
      });
    return () => {
      live = false;
    };
  }, [ws, wanted]);

  const show = useCallback((next: boolean) => {
    setOpen(next);
    try {
      localStorage.setItem(SHOWN, next ? 'sí' : 'no');
    } catch {
      // Sin almacén, la preferencia dura lo que la pantalla.
    }
  }, []);

  /** Guarda una foto en este aparato y devuelve cómo nombrarla. */
  const keep = useCallback(
    (file: File): string => {
      const id = crypto.randomUUID();
      setFiles((m) => new Map(m).set(id, file));
      void keepPaper(ws, id, file);
      return id;
    },
    [ws],
  );

  const put = useCallback(
    (added: readonly SheetPaper[], instead?: string) => {
      if (added.length === 0) return;
      const from = instead === undefined ? papers.length : papers.findIndex((p) => p.id === instead);
      change((d) => ({ ...d, papers: instead === undefined ? [...d.papers, ...added] : d.papers.flatMap((p) => (p.id === instead ? added : [p])) }));
      setAt(from);
      // Recién puesto se enseña, pero eso no dice que se prefiera siempre a la vista.
      setOpen(true);
    },
    [change, papers],
  );
  const addPhotos = useCallback(
    (list: readonly File[], instead?: string) => put(list.map((file) => ({ id: keep(file), name: file.name })), instead),
    [keep, put],
  );

  return {
    papers, files, index, wanted: open, look: () => setOpen(true), views: views.current,
    current: papers[index],
    show, keep, put, addPhotos, go: setAt,
    viewOf: (id: string): PaperView => views.current.get(id) ?? START_VIEW,
    remove: (id: string) => {
      change((d) => ({ ...d, papers: d.papers.filter((p) => p.id !== id) }));
      setAt((i) => Math.max(0, i - 1));
    },
    /** La hoja se guardó o se vació: lo que ya no usa nadie deja de ocupar sitio. */
    prune: (keepIds: readonly string[] = []) => void prunePapers(ws, new Set(keepIds)),
  };
}
export type Papers = ReturnType<typeof usePapers>;
