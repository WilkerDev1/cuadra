// Formato 608: comprobantes anulados. Norma General 07-18 (art. 5) e instructivo de marzo de 2026. Los e-CF no se anulan
// aquí: los enviados, con nota de crédito electrónica (Decreto 587-24, art. 11).
import type { IsoDate } from '../types';
import { buildFiling, code2, day, monthOf, repeatedBy, type FilingFile, type FilingRequest } from './common';

export interface VoidedRow {
  id: string;
  voucher: string;
  /** Un día del mes que se reporta. La norma habla del día de la anulación y el instructivo del de la factura. */
  date: IsoDate;
  /**
   * 1 deterioro de factura preimpresa, 2 errores de impresión, 3 impresión defectuosa, 4 corrección de la información,
   * 5 cambio de productos, 6 devolución, 7 omisión de productos, 8 errores en la secuencia, 9 cese, 10 pérdida o hurto.
   */
  reason: number | null;
}

/** Los motivos que pide la DGII, en el orden en que se ofrecen: el 4, corregir los datos, es el de siempre. */
export const VOID_CODES = [4, 5, 6, 7, 8, 1, 2, 3, 9, 10] as const;

const ALLOWED: ReadonlySet<string> = new Set(['01', '02', '03', '04', '11', '12', '13', '14', '15', '16', '17']);

export function export608(request: FilingRequest<VoidedRow>): FilingFile {
  const file = build(request);
  // Sin motivo no se puede enviar, pero lo demás sí se puede revisar: un borrador sin esas filas.
  const blocks = file.problems.filter((p) => p.severity === 'blocks');
  if (blocks.length === 0 || blocks.some((p) => p.code !== 'void_code_missing')) return file;
  const lacking = new Set(blocks.map((p) => p.id));
  const rows = request.rows.filter((r) => !lacking.has(r.id));
  const draft = rows.length === 0 ? null : build({ ...request, rows }).text;
  return draft === null ? file : { ...file, draft };
}

function build(request: FilingRequest<VoidedRow>): FilingFile {
  const repeated = repeatedBy<VoidedRow>((r) => r.voucher);
  return buildFiling(
    '608',
    request,
    (r) => [r.voucher, day(r.date), code2(r.reason)],
    (r, c) => {
      const type = c.voucher(r.voucher, 1, r.date, ALLOWED);
      if (c.date(r.date, 2, request.today)) {
        if (monthOf(r.date) !== request.period) c.block('month_mismatch', 2, { value: r.date, period: request.period });
        if (type === '16' && r.date < '2019-04-01') c.block('voucher_too_old', 2, { value: r.voucher, since: '2019-04-01' });
      }
      c.codeIn(r.reason, 10, 3, 'void_code_missing', 'void_code_invalid');
      repeated(r, c, 1);
    },
  );
}
