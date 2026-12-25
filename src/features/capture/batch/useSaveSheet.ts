// Guardar la hoja: las filas terminadas, en un solo lote y de una vez (`batches.save`, el único camino). Las demás se quedan,
// con su motivo si fue el libro quien no las admitió, y al completarlas se añaden al mismo lote. Lo guardado sale del
// borrador en la misma transacción. «Deshacer» anula lo que anotó ese guardado y lo devuelve a la hoja. Las filas con
// foto entran con ella y con los datos de su factura, todo de una vez: se deshace junto.
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { usePushToast } from '../../../app/data/hooks';
import { backWithEcf } from '../../../app/record/ecfPhoto';
import { atOnce, BadPaper, readyPaper } from '../../../app/record/withPaper';
import type { BatchInput, BatchRowCheck, BatchSaveResult, Cuadra, Id, Minor, Mutation, NewAttachment } from '../../../core';
import { t as tGlobal } from '../../../i18n';
import { rowErrorText } from '../components/rowError';
import { defaultBatchLabel } from '../logic/batchLabel';
import { batchInput, readyRows, type ReadyRow } from '../logic/send';
import { proposalsIn } from '../logic/proposed';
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
  /** Con papeles, lo que los deshace junto a los movimientos. */
  group: Id | undefined;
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
  // Las fotos de las filas se dejan listas según llegan: guardar no espera a encogerlas.
  const photos = sheet.data.rows.flatMap((row) => {
    const file = row.photo === undefined ? undefined : papers.files.get(row.photo);
    return file == null ? [] : [{ row: row.id, file }];
  });
  const waiting = photos.map((p) => p.row).join(' ');
  useEffect(() => {
    for (const { file } of photos) void readyPaper(file).catch(() => undefined);
  }, [waiting]);
  /** La factura leída en la foto respalda su movimiento, si la fila sigue diciendo su número. */
  const back = async (c: Parameters<typeof backWithEcf>[0], id: Id, { row, result }: ReadyRow) => {
    const reading = row.photo === undefined ? undefined : receipts.readings.get(row.photo);
    if (reading == null || reading.known !== null || result.kind === 'transfer') return;
    const of = (role: string) => sheet.fields.find((f) => f.role === role)?.id;
    const number = result.values[of('reference') ?? ''];
    if (number !== undefined && (number.type !== 'text' || number.value.trim().toUpperCase() !== reading.draft.voucher)) return;
    const who = result.values[of('contact') ?? ''];
    await backWithEcf(c, id, reading, { contactId: who?.type === 'list' ? who.optionId : null });
  };
  const write = useCuadraMutation(
    async (c: Cuadra, { input, sent, files }: { input: BatchInput; sent: readonly ReadyRow[]; files: ReadonlyMap<string, NewAttachment> }): Promise<Mutation<Done & { group?: Id }>> => {
      const record = async (on: Pick<Cuadra, 'batches'>): Promise<Mutation<Done>> => {
        const r = await on.batches.save(input);
        if (r.value.status !== 'saved') throw new NotSaved(r.value);
        return { ...r, value: r.value };
      };
      if (files.size === 0) return record(c);
      const { value } = await atOnce(c, input.workspaceId, async (inside) => {
        const done = await record(inside);
        for (const [n, i] of done.value.savedRowIndexes.entries()) {
          const ready = sent[i]!;
          const file = files.get(ready.row.id);
          if (file === undefined) continue;
          await inside.attachments.add(done.value.ids[n]!, [file]);
          await back(inside, done.value.ids[n]!, ready);
        }
        return done;
      });
      return { ...value.result, value: { ...value.result.value, group: value.group } };
    },
    { errorToast: false },
  );
  /** Con papeles se deshace el grupo entero; sin ellos, lo que anotó ese guardado. */
  const voidSaved = async (c: Cuadra, s: Pick<SavedSheet, 'batchId' | 'only' | 'group'>): Promise<Mutation<unknown>> =>
    s.group === undefined
      ? c.batches.void(s.batchId, tGlobal('capture.undoReason'), { only: s.only })
      : { value: await c.undo.group(null, sheet.ws, s.group), warnings: [], auditActionId: null };
  const takeBack = useCuadraMutation(voidSaved);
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
      const files = new Map<string, NewAttachment>();
      for (const { row } of sent) {
        const photo = photos.find((p) => p.row === row.id);
        if (photo !== undefined) files.set(row.id, await readyPaper(photo.file));
      }
      const { value } = await write.mutateAsync({
        input: {
          ...batchInput({
            workspaceId: sheet.ws, batchId: data.batchId, accountId: data.accountId, date: data.date, label,
            paperMinor: paper.minor, mode: sheet.mode, ready: sent, leftOut: written.length - sent.length, required: sheet.required, taxLabel: sheet.taxLabel,
          }),
          // El botón ya dijo si cuadra o no.
          acceptControlMismatch: true,
          draft: { slot: 'sheet', rows: sent.map(({ row }) => written.indexOf(row)) },
        },
        sent,
        files,
      });
      sheet.refuse(reasonsOf(value.rows, sent));
      const kept = value.savedRowIndexes.map((i) => sent[i]!);
      const from = proposalsIn(kept.map((r) => r.row));
      if (from.length > 0) void cuadra.agentProposals.discard(from);
      const gone = new Map(kept.map((r) => [r.row.id, r.row]));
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
      const taken = { batchId: value.batchId, only, group: value.group };
      // Si se guarda todo, la hoja lo dice ella misma, con su «Deshacer»; si quedan filas, lo dice el aviso.
      if (after.rows.length === 0) setSaved({ batchId: value.batchId, label, rows: kept, sumMinor: count.sumMinor, square: gap.state === 'square', only, group: value.group, back: bringBack });
      else
        pushToast({
          message: 'capture.toast.reviewed',
          params: { n: kept.length },
          undo: () => void voidSaved(cuadra, taken).then(bringBack, (e: unknown) => pushToast({ message: 'common.error.toast', params: { message: errorMessage(e, tGlobal) }, tone: 'warn' })),
        });
      return true;
    } catch (e) {
      if (e instanceof NotSaved) {
        sheet.refuse(reasonsOf(e.result.rows, sent));
        const why = e.result.rows.find((c) => c.error !== undefined)?.error;
        setError(why === undefined ? tGlobal('common.error.unknown') : rowErrorText(why));
      } else if (e instanceof BadPaper) setError(tGlobal('common.receipt.failed', { name: e.file, message: errorMessage(e.cause, tGlobal) }));
      else setError(errorMessage(e, tGlobal));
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
