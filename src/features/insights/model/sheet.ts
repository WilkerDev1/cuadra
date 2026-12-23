// La tabla del Resumen como hoja neutra, para `ExportButton`.
import { summaryToSheet } from '../../../core';
import type { Currency, Sheet, SummaryResult, Translate } from '../../../core';
import type { Point } from './series';

export interface SummarySheetInput {
  result: SummaryResult;
  currency: Currency;
  groupHeader: string;
  splitHeader?: string;
  /** Con comparación: una columna con el valor anterior de la medida (solo grupos de primer nivel). */
  compare?: { header: string; points: readonly Point[]; total: number; money: boolean };
  name: string;
}

export function summarySheet(input: SummarySheetInput, t?: Translate): Sheet {
  const sheet = summaryToSheet(
    input.result,
    {
      currency: input.currency,
      groupHeader: input.groupHeader,
      name: input.name,
      ...(input.splitHeader === undefined ? {} : { splitHeader: input.splitHeader }),
    },
    t,
  );
  const cmp = input.compare;
  if (cmp === undefined) return sheet;
  const hasSplit = sheet.columns.some((c) => c.key === 'split');
  // Filas en el orden de summaryToSheet: grupo, sus subgrupos, …, total.
  const rows: Sheet['rows'] = [];
  let pi = 0;
  for (const row of sheet.rows) {
    const isTotal = rows.length === sheet.rows.length - 1;
    const isSub = hasSplit && row[1] !== null && !isTotal;
    if (isTotal) rows.push([...row, cmp.total]);
    else if (isSub) rows.push([...row, null]);
    else {
      const prev = cmp.points[pi]?.prev ?? null;
      pi += 1;
      rows.push([...row, prev]);
    }
  }
  return {
    ...sheet,
    columns: [...sheet.columns, { key: 'previous', header: cmp.header, type: cmp.money ? 'money' : 'integer' }],
    rows,
  };
}
