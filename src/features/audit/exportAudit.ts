// Exportar el historial: la hoja del núcleo (`auditToSheet`) más una columna de monto en decimal exacto.
import { auditToSheet } from '../../core';
import type { Account, AuditEntry, Currency, Sheet, SheetCell, Translate } from '../../core';
import { actionLabelKey, changeLines, entryAmount, isContact, textParams, type ChangeContext } from './model';

/** Hoja del historial: la del núcleo con la columna «Monto» (unidad menor; el escritor aplica los decimales). */
export function historySheet(
  entries: readonly AuditEntry[],
  ctx: { accounts: Account[]; currency: Currency; amountHeader: string; change: ChangeContext; emptyValue: string },
  t: Translate,
): Sheet {
  // El núcleo interpola el mensaje con `params` de texto y número; igual que en pantalla.
  const base = auditToSheet(entries.map((e) => ({ ...e, params: textParams(e.params, ctx.change) })), { accounts: ctx.accounts }, t);
  const actionAt = base.columns.findIndex((c) => c.key === 'action');
  const changesAt = base.columns.findIndex((c) => c.key === 'changes');
  const entityAt = base.columns.findIndex((c) => c.key === 'entity');
  const rows: SheetCell[][] = base.rows.map((row, i) => {
    const entry = entries[i] as AuditEntry;
    // «Monto: RD$1,500.00 → RD$1,850.00», no el entero en unidad menor ni la instantánea JSON del núcleo.
    const lines = changeLines(entry, ctx.change).map((l) => `${l.label}: ${l.old ?? ctx.emptyValue} → ${l.new ?? ctx.emptyValue}`);
    const cells = row.map((cell, j) => (j === actionAt ? t(`auditlog.${actionLabelKey(entry)}`) : j === entityAt ? t(`auditlog.entity.${isContact(entry) ? 'contact' : entry.entityType}`) : j === changesAt ? (lines.length === 0 ? null : lines.join('; ')) : cell));
    return [...cells, entryAmount(entry)?.minor ?? null];
  });
  return {
    ...base,
    columns: [...base.columns, { key: 'amount', header: ctx.amountHeader, type: 'money' }],
    rows,
    currency: ctx.currency,
  };
}
