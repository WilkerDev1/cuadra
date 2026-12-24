// Lo que la hoja le pregunta al libro: el lote que se está completando y, de las filas listas, cuáles no admitiría, el
// impuesto que les toca y la única pista de por qué no cuadra (`batches.preview`). La cuenta del papel es la del núcleo.
import { useMemo, useRef } from 'react';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import type { BatchInput, Id, PaperHint } from '../../../core';
import { captureDefs } from '../data';
import type { ReadyRow, RowCheck } from '../logic/send';
import type { SheetRow } from '../logic/sheet';

export function useCompleting(ws: Id, batchId: Id | undefined) {
  const q = useCuadraQuery({ ...captureDefs.batch(ws, batchId ?? ''), enabled: batchId !== undefined });
  return { batch: batchId === undefined ? undefined : q.data, pending: batchId !== undefined && q.isPending, lost: batchId !== undefined && q.error?.code === 'not_found' };
}

export type SheetHint = PaperHint & { rowId: string };

export function useBatchCheck(ws: Id, input: BatchInput | null, ready: readonly ReadyRow[]) {
  const q = useCuadraQuery({ ...captureDefs.batchPreview(ws, input ?? { workspaceId: ws, accountId: null, date: '', rows: [] }), enabled: input !== null });
  const data = input === null ? undefined : q.data;
  // Mientras llega la respuesta de lo nuevo, las filas que no cambiaron conservan lo que ya se sabía de ellas.
  const last = useRef<ReadonlyMap<SheetRow, RowCheck>>(new Map());
  const checks = useMemo(() => {
    if (data === undefined) return last.current;
    return (last.current = new Map(
      ready.map(({ row }, i): [SheetRow, RowCheck] => {
        const c = data.rows[i];
        return [row, { ...(c?.state === 'error' ? { refused: c.error! } : {}), ...(c?.transferTax === undefined ? {} : { tax: c.transferTax }) }];
      }),
    ));
  }, [data, ready]);
  const found = data?.hint ?? null;
  const rowId = found === null ? undefined : ready[found.index]?.row.id;
  return {
    checks,
    hint: found === null || rowId === undefined ? null : ({ ...found, rowId } as SheetHint),
    /** Ya se sabe todo de lo que hay escrito. */
    settled: input === null || data !== undefined || q.isError,
  };
}
