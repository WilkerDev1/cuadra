// Lo que un archivo dice de verdad, puesto en la hoja: la factura de un QR en su fila y las líneas de un PDF como texto.
// Lo que no trae se queda vacío. Puro.
import { paperFits, type IsoDate, type Minor, type PaperReading, type PdfText } from '../../../core';
import { isoToDmy } from './dates';
import { COL_AMOUNT, COL_DATE } from './grid';
import { amountOf, paperClosed, paperValues } from './invoice';
import { COL_KIND, cellOf, type ListField, type SheetRow } from './sheet';

export interface ReceiptContext {
  fields: readonly ListField[];
  currency: { code: string; minorDigits: number };
  closedThrough?: IsoDate | null;
  /** La fecha de todas: si es la misma, la fila no la repite. */
  date: IsoDate;
  money: (minor: Minor) => string;
}

/** La factura leída en la foto de una fila: entra donde no había nada escrito. */
export function fillReceipt(row: SheetRow, r: PaperReading, ctx: ReceiptContext): SheetRow {
  const cells = { ...row.cells };
  const put = (key: string, value: string) => {
    if ((cells[key] ?? '').trim() === '') cells[key] = value;
  };
  // La misma regla que en Nuevo: sin el RNC propio el papel no sabe de qué lado está y vale lo que la fila decía; una
  // transferencia no lo es nunca.
  const said = cells[COL_KIND];
  if (!((said === 'income' || said === 'expense') && paperFits(r, said))) cells[COL_KIND] = r.kind;
  const amount = amountOf(r, ctx.currency);
  if (amount !== null) put(COL_AMOUNT, ctx.money(amount));
  if (r.draft.date !== null && r.draft.date !== ctx.date && !paperClosed(r, ctx.closedThrough)) put(COL_DATE, isoToDmy(r.draft.date));
  for (const { id, value } of paperValues(r, ctx.fields)) {
    const f = ctx.fields.find((x) => x.id === id);
    if (f !== undefined && value !== null) put(id, cellOf(f, value, '', ''));
  }
  return { ...row, cells };
}

/** Los renglones de un PDF, de arriba abajo. Lo que va muy separado son columnas: se nota con un hueco. */
export function pdfLines(pages: ReadonlyArray<readonly PdfText[]>): string {
  return pages
    .map((page) => {
      const lines: Array<{ y: number; items: PdfText[] }> = [];
      for (const item of [...page].sort((a, b) => a.y - b.y)) {
        const last = lines.at(-1);
        if (last !== undefined && Math.abs(item.y - last.y) < item.height * 0.5) last.items.push(item);
        else lines.push({ y: item.y, items: [item] });
      }
      return lines
        .map(({ items }) => {
          let text = '';
          let end = 0;
          for (const p of items.sort((a, b) => a.x - b.x)) {
            const gap = p.x - end;
            text += text === '' ? p.text : gap > p.height * 1.5 ? `   ${p.text}` : gap > p.height * 0.15 ? ` ${p.text}` : p.text;
            end = p.x + p.width;
          }
          return text.trim();
        })
        .join('\n');
    })
    .join('\n');
}
