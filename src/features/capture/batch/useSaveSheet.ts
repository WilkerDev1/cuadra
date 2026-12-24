// Guardar la hoja: las filas terminadas, en un solo lote y de una vez (`batches.save`, el único camino). Las demás se quedan,
// con su motivo si fue el libro quien no las admitió, y al completarlas se añaden al mismo lote. Lo guardado sale del
// borrador en la misma transacción. «Deshacer» anula lo que anotó ese guardado y lo devuelve a la hoja.
import { useRef, useState } from 'react';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { usePushToast } from '../../../app/data/hooks';
import { backWithEcf } from '../../../app/record/ecfPhoto';
import { useAttach } from '../../../app/record/Receipts';
import type { BatchInput, BatchRowCheck, BatchSaveResult, Cuadra, Id, Minor, Mutation } from '../../../core';
import { t as tGlobal } from '../../../i18n';
import { rowErrorText } from '../components/rowError';
import { defaultBatchLabel } from '../logic/batchLabel';
import { batchInput, readyRows, type ReadyRow } from '../logic/send';
import { isBlank } from '../logic/sheet';
import type { ManySheet } from './useManySheet';
import type { Papers } from './usePapers';
import type { Receipts } from './useReceipts';

export interface SavedSheet {
  batchId: Id;
  label: string;
  rows: readonly ReadyRow[];
  /** Lo que suma el lote ya guardado. */
  sumMinor: Minor;
  square: boolean;
  /** Lo que anotó este guardado: deshacer no toca lo que el lote ya tuviera. */
  only: readonly Id[];
  back: () => void;
}

type Done = Extract<BatchSaveResult, { status: 'saved' }>;
class NotSaved extends Error {
  constructor(readonly result: Exclude<BatchSaveResult, Done>) {
    super(result.status);
  }
}

const reasonsOf = (checks: readonly BatchRowCheck[], sent: readonly ReadyRow[]) => new Map(checks.flatMap((c) => (c.state === 'error' ? [[sent[c.index]!.row, c.error!] as const] : [])));

export function useSaveSheet(sheet: ManySheet, papers: Papers, receipts: Receipts, flush: () => Promise<void>) {
  const cuadra = useCuadra();
  const pushToast = usePushToast();
  const [saved, setSaved] = useState<SavedSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { attach } = useAttach();
  const write = useCuadraMutation(
    async (c: Cuadra, input: BatchInput): Promise<Mutation<Done>> => {
      const r = await c.batches.save(input);
      if (r.value.status !== 'saved') throw new NotSaved(r.value);
      return { ...r, value: r.value };
    },
    { errorToast: false },
  );
  const takeBack = useCuadraMutation((c, s: Pick<SavedSheet, 'batchId' | 'only'>) => c.batches.void(s.batchId, tGlobal('capture.undoReason'), { only: s.only }));
  /** La factura leída en la foto respalda su movimiento, si la fila sigue diciendo su número. */
  const back = async (id: Id, { row, result }: ReadyRow) => {
    const reading = row.photo === undefined ? undefined : receipts.readings.get(row.photo);
    if (reading == null || reading.known !== null || result.kind === 'transfer') return;
    const of = (role: string) => sheet.fields.find((f) => f.role === role)?.id;
    const number = result.values[of('reference') ?? ''];
    if (number !== undefined && (number.type !== 'text' || number.value.trim().toUpperCase() !== reading.draft.voucher)) return;
    const who = result.values[of('contact') ?? ''];
    await backWithEcf(cuadra, id, reading, { contactId: who?.type === 'list' ? who.optionId : null }).catch((e: unknown) =>
      pushToast({ message: 'capture.invoice.unbacked', params: { message: errorMessage(e, tGlobal) }, tone: 'warn' }),
    );
  };
  // Un guardado a la vez: el ref se marca en el mismo evento (`isPending` llega tras el render).
  const saving = useRef(false);
  const save = async (): Promise<boolean> => {
    if (saving.current) return false;
    const { data, paper } = sheet;
    const { results, gap, count } = sheet.live;
    const sent = readyRows(data.rows, results);
    if (sent.length === 0) return false;
    saving.current = true;
    setError(null);
    const written = data.rows.filter((row) => !isBlank(row));
    // Completando un lote, el nombre es el del lote; uno nuevo sin nombre lleva el de siempre, sin ponérselo a la hoja.
    const label = sheet.batchName ?? (data.label.trim() === '' ? defaultBatchLabel() : data.label.trim());
    try {
      // El borrador, al día antes de guardar: lo que el núcleo quite de él es lo que se manda.
      await flush();
      const { value } = await write.mutateAsync({
        ...batchInput({
          workspaceId: sheet.ws, batchId: data.batchId, accountId: data.accountId, date: data.date, label,
          paperMinor: paper.minor, mode: sheet.mode, ready: sent, leftOut: written.length - sent.length, required: sheet.required, taxLabel: sheet.taxLabel,
        }),
        // El botón ya dijo si cuadra o no.
        acceptControlMismatch: true,
        draft: { slot: 'sheet', rows: sent.map(({ row }) => written.indexOf(row)) },
      });
      sheet.refuse(reasonsOf(value.rows, sent));
      const kept = value.savedRowIndexes.map((i) => sent[i]!);
      const gone = new Map(kept.map((r) => [r.row.id, r.row]));
      kept.forEach((ready, n) => {
        const file = ready.row.photo === undefined ? undefined : papers.files.get(ready.row.photo);
        if (file != null) void attach(value.ids[n]!, [file], { quiet: true }).then(() => back(value.ids[n]!, ready));
      });
      sheet.setResumed(false);
      sheet.change((d) => {
        const rows = d.rows.filter((row) => !gone.has(row.id) && !isBlank(row));
        if (rows.length > 0) return { ...d, rows, batchId: value.batchId };
        const { batchId: _, ...rest } = d;
        return { ...rest, rows, label: '', paper: '', mode: 'net', values: {}, papers: [] };
      });
      const after = sheet.now();
      const bringBack = () => {
        sheet.change((d) => {
          const now = new Map(d.rows.map((row) => [row.id, row]));
          const before = new Set(data.rows.map((row) => row.id));
          const rows = [...data.rows.flatMap((row) => now.get(row.id) ?? (gone.has(row.id) ? [row] : [])), ...d.rows.filter((row) => !before.has(row.id) && !isBlank(row))];
          // Lo que guardar cambió de lo dicho para todas vuelve, salvo lo que la persona cambiara después.
          const was = <K extends 'label' | 'paper' | 'mode' | 'values' | 'papers'>(k: K) => (d[k] === after[k] ? data[k] : d[k]);
          const { batchId: _, ...rest } = d;
          return { ...rest, ...(data.batchId === undefined ? {} : { batchId: data.batchId }), rows, label: was('label'), paper: was('paper'), mode: was('mode'), values: was('values'), papers: was('papers') };
        });
        setSaved(null);
      };
      const only = value.movementIds;
      // Si se guarda todo, la hoja lo dice ella misma, con su «Deshacer»; si quedan filas, lo dice el aviso.
      if (after.rows.length === 0) setSaved({ batchId: value.batchId, label, rows: kept, sumMinor: count.sumMinor, square: gap.state === 'square', only, back: bringBack });
      else
        pushToast({
          message: 'capture.toast.reviewed',
          params: { n: kept.length },
          undo: () =>
            void cuadra.batches
              .void(value.batchId, tGlobal('capture.undoReason'), { only })
              .then(bringBack, (e: unknown) => pushToast({ message: 'common.error.toast', params: { message: errorMessage(e, tGlobal) }, tone: 'warn' })),
        });
      return true;
    } catch (e) {
      if (e instanceof NotSaved) {
        sheet.refuse(reasonsOf(e.result.rows, sent));
        const why = e.result.rows.find((c) => c.error !== undefined)?.error;
        setError(why === undefined ? tGlobal('common.error.unknown') : rowErrorText(why));
      } else setError(errorMessage(e, tGlobal));
      return false;
    } finally {
      saving.current = false;
    }
  };
  const undo = () => {
    if (saved !== null) void takeBack.mutateAsync(saved).then(saved.back, () => undefined);
  };
  return { save, saved, error, busy: write.isPending, undo, undoing: takeBack.isPending, setError, again: () => setSaved(null) };
}
export type SaveSheet = ReturnType<typeof useSaveSheet>;
