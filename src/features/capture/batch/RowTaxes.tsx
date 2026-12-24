// Los impuestos que trae una fila repetida: se ven en ella y se quitan ahí, con los mismos botones que Anotar.
import { useState } from 'react';
import { TaxChips } from '../../../app/record/TaxChips';
import type { Id } from '../../../core';
import type { SheetResult, SheetRow } from '../logic/sheet';
import type { ManySheet } from './useManySheet';

export function RowTaxes({ sheet, row, result }: { sheet: ManySheet; row: SheetRow; result: SheetResult }) {
  const taxIds = (row.taxes ?? []).map((x) => x.taxId);
  // El que se acaba de quitar se queda a la vista, sin marcar: se vuelve a poner con el mismo botón.
  const [seen] = useState(() => new Set<Id>());
  for (const id of taxIds) seen.add(id);
  // Al cambiar la clase de la fila sus impuestos se van (`writeKind`): entonces no queda nada que enseñar.
  if (row.taxes === undefined || result.kind === 'transfer' || seen.size === 0) return null;
  return (
    <TaxChips
      only={[...seen]}
      kind={result.kind}
      date={result.date}
      amountMinor={result.minor}
      taxIds={taxIds}
      onChange={(next) => sheet.edit(row.id, (r) => ({ ...r, taxes: next.map((taxId) => r.taxes?.find((x) => x.taxId === taxId) ?? { taxId }) }))}
    />
  );
}
