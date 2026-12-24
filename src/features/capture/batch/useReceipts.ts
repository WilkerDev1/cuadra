// Los recibos de las filas: se mira si traen una factura electrónica y, si la hay, la fila se llena con lo que dice. Va de
// uno en uno y no frena nada. Una foto sin factura se queda como está: la letra no se lee.
import { useEffect, useMemo, useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { ecfInPaper } from '../../../app/record/ecfPhoto';
import type { PaperReading } from '../../../core';
import { useT } from '../../../i18n';
import { COL_AMOUNT, COL_DESCRIPTION } from '../logic/grid';
import { fillReceipt } from '../logic/receipt';
import type { ManySheet } from './useManySheet';
import type { Papers } from './usePapers';

export function useReceipts(sheet: ManySheet, papers: Papers) {
  const t = useT('capture');
  const cuadra = useCuadra();
  const { ws, data, fields, currency, money, edit } = sheet;
  const closing = useCuadraQuery(queryDefs.closing(ws));
  const [readings, setReadings] = useState<ReadonlyMap<string, PaperReading | null>>(new Map());
  const ready = sheet.ready && closing.data !== undefined;
  const next = ready ? data.rows.find((r) => r.photo !== undefined && !readings.has(r.photo) && papers.files.get(r.photo) != null)?.photo : undefined;
  useEffect(() => {
    if (next === undefined) return undefined;
    let live = true;
    ecfInPaper(cuadra, ws, papers.files.get(next)!, sheet.today)
      // Sin lector o con un QR roto, es una foto como otra cualquiera.
      .catch(() => null)
      .then((reading) => {
        if (!live) return;
        setReadings((m) => new Map(m).set(next, reading));
        if (reading === null || reading.known !== null) return;
        for (const row of data.rows) {
          const now = sheet.peek(row.id);
          // Al retomar la hoja se vuelve a mirar: lo que la persona ya escribió o quitó se respeta.
          if (now?.photo !== next || (now.cells[COL_AMOUNT] ?? '') !== '' || (now.cells[COL_DESCRIPTION] ?? '') !== '') continue;
          edit(row.id, (r) => fillReceipt(r, reading, { fields, currency, money, date: data.date, closedThrough: closing.data?.closing?.throughDate ?? null }), { quiet: true });
        }
      });
    return () => {
      live = false;
    };
  }, [cuadra, ws, next]);

  /** Por fila: la factura ya está en el libro. */
  const known = useMemo(() => {
    const out = new Map<string, string>();
    for (const r of data.rows) {
      const reading = r.photo === undefined ? undefined : readings.get(r.photo);
      if (reading?.known != null) out.set(r.id, t('many.receipt.known', { number: reading.draft.voucher }));
    }
    return out;
  }, [data.rows, readings, t]);
  return { readings, known, reading: next !== undefined };
}
export type Receipts = ReturnType<typeof useReceipts>;
