// Guardar la hoja: las filas terminadas, en un solo lote y de una vez. Las que no están se quedan. «Deshacer» anula el
// lote y devuelve las filas a la hoja.
import { useRef, useState } from 'react';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useAttach } from '../../../app/record/Receipts';
import type { CreateManyInput, Cuadra, Id, Minor } from '../../../core';
import { t as tGlobal } from '../../../i18n';
import { defaultBatchLabel } from '../components/useSaveBatch';
import { paperOfBatch } from '../logic/count';
import { isBlank, type SheetResult, type SheetRow } from '../logic/sheet';
import type { ManySheet, SheetData } from './useManySheet';
import type { Papers } from './usePapers';

export interface SavedSheet {
  batchId: Id;
  label: string;
  rows: ReadonlyArray<{ row: SheetRow; result: SheetResult }>;
  sumMinor: Minor;
  square: boolean;
}

type Batch = CreateManyInput['batch'];

export function useSaveSheet(sheet: ManySheet, papers: Papers) {
  const [saved, setSaved] = useState<SavedSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const before = useRef<SheetData | null>(null);
  const { attach } = useAttach();
  const write = (c: Cuadra, { batch, drafts }: { batch: Batch; drafts: CreateManyInput['drafts'] }) =>
    c.transactions.createMany({ workspaceId: sheet.ws, batch, drafts, audit: { action: 'batch_create', message: 'audit.batch.capture' } });
  const bringBack = () => {
    const was = before.current;
    if (was !== null) sheet.change(() => was);
    setSaved(null);
  };
  // Si se guarda todo, la hoja lo dice ella misma, con su «Deshacer»; si quedan filas, lo dice el aviso.
  const whole = useCuadraMutation(write, { errorToast: false });
  const some = useCuadraMutation(write, {
    successToast: (r) => ({ key: 'capture.toast.reviewed', params: { n: r.ids.length } }),
    undo: (c, r) => c.batches.void(r.batchId, tGlobal('capture.undoReason')).then(bringBack),
    errorToast: false,
  });
  const takeBack = useCuadraMutation((c, id: Id) => c.batches.void(id, tGlobal('capture.undoReason')));
  // Un guardado a la vez: el ref se marca en el mismo evento (`isPending` llega tras el render).
  const saving = useRef(false);
  const save = async (): Promise<boolean> => {
    if (saving.current) return false;
    const { data, paper } = sheet;
    const { results, gap, count } = sheet.live;
    const ready = results.flatMap((result, i) => (result.draft === null ? [] : [{ row: data.rows[i]!, result }]));
    if (ready.length === 0) return false;
    saving.current = true;
    setError(null);
    const label = data.label.trim() === '' ? defaultBatchLabel() : data.label.trim();
    try {
      const ids = new Set(ready.map(({ row }) => row.id));
      const left = data.rows.filter((row) => !ids.has(row.id) && !isBlank(row));
      const r = await (left.length === 0 ? whole : some).mutateAsync({
        batch: {
          source: 'capture', accountId: data.accountId, label,
          ...paperOfBatch(count, paper.minor, data.mode),
        },
        drafts: ready.map(({ result }) => result.draft!),
      });
      before.current = data;
      ready.forEach(({ row }, i) => {
        const file = row.photo === undefined ? undefined : papers.files.get(row.photo);
        if (file != null) void attach(r.value.ids[i]!, [file], { quiet: true });
      });
      sheet.setResumed(false);
      sheet.change((d) => ({ ...d, rows: left, ...(left.length > 0 ? {} : { label: '', paper: '', mode: 'all', values: {}, papers: [] }) }));
      if (left.length === 0) setSaved({ batchId: r.value.batchId, label, rows: ready, sumMinor: count.sumMinor, square: gap.state === 'square' });
      return true;
    } catch (e) {
      setError(errorMessage(e, tGlobal));
      return false;
    } finally {
      saving.current = false;
    }
  };
  return { save, saved, error, busy: whole.isPending || some.isPending, undo: () => { if (saved !== null) void takeBack.mutateAsync(saved.batchId).then(bringBack, () => undefined); }, undoing: takeBack.isPending, setError, again: () => { setSaved(null); before.current = null; } };
}
export type SaveSheet = ReturnType<typeof useSaveSheet>;
