// Repetir un lote en la hoja: sus filas tal como se escribirían, con el monto como propuesta (ni suma ni se guarda hasta
// confirmarlo), y el nombre sin la fecha de aquella vez.
import type { Id, Minor, RepeatRow } from '../../../core';
import { COL_AMOUNT, COL_DESCRIPTION } from './grid';
import { COL_ACCOUNT, COL_KIND, cellOf, routeText, type ListField, type SheetRow } from './sheet';

const MONTHS = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre';

/** «Ventas del 01/10» y «Nómina 15 nov» son «Ventas» y «Nómina»: la fecha era del papel de aquella vez. */
export function repeatName(label: string): string {
  const name = label
    .replace(/\s*\d.*$/u, '')
    .replace(new RegExp(`\\s+(${MONTHS})$`, 'iu'), '')
    .replace(/(\s+(del|de|al|el)|[\s,;:·(-])+$/iu, '')
    .trim();
  return name === '' ? label.trim() : name;
}

export interface RepeatContext {
  accounts: ReadonlyArray<{ id: Id; name: string }>;
  fields: readonly ListField[];
  /** La cuenta que queda para todas. */
  accountId: Id;
  money: (minor: Minor) => string;
  yes: string;
  no: string;
  makeId: () => string;
}

export function repeatedRows(rows: readonly RepeatRow[], ctx: RepeatContext): SheetRow[] {
  const name = (id: Id | null | undefined) => ctx.accounts.find((a) => a.id === id)?.name ?? '';
  return rows.map((r) => {
    const cells: Record<string, string> = { [COL_KIND]: r.kind, [COL_AMOUNT]: ctx.money(r.amount), [COL_DESCRIPTION]: r.description };
    const own = r.accountId !== undefined && r.accountId !== null && r.accountId !== ctx.accountId ? r.accountId : undefined;
    if (r.kind === 'transfer') cells[COL_ACCOUNT] = routeText(name(own), name(r.toAccountId));
    else if (own !== undefined) cells[COL_ACCOUNT] = name(own);
    for (const field of ctx.fields) {
      const value = r.values?.[field.id];
      if (value !== undefined && value !== null) cells[field.id] = cellOf(field, value, ctx.yes, ctx.no);
    }
    // Los de la otra vez, también cuando no llevaba: repetir no le añade impuestos.
    return { id: ctx.makeId(), cells, ask: true, ...(r.kind === 'transfer' ? {} : { taxes: r.taxes ?? [] }) };
  });
}
