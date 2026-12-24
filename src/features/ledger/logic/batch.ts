// Cómo se enseña un lote: lo que suma su papel y cómo queda contra su total. La cuenta la trae hecha el núcleo
// (`batch.paper`, core/paper-sum.ts): aquí solo se decide qué se dice.
import { paperGap, type Batch, type Minor } from '../../../core';

export interface BatchBalance {
  sumMinor: Minor;
  controlMinor: Minor | null;
  /** `null` sin total de control. */
  gap: ReturnType<typeof paperGap> | null;
  balanced: boolean;
  canVoid: boolean;
  /**
   * Mientras quede algo anulado por el propio lote (`restorableCount`), aunque se haya restaurado a mano parte de él:
   * `batches.restore` revive solo eso. Lo anulado a mano no cuenta.
   */
  canRestore: boolean;
  /** Cuántos movimientos devolvería «Restaurar lote». */
  restorableCount: number;
}

export function batchBalance(batch: Batch): BatchBalance {
  const { sumMinor, controlMinor } = batch.paper;
  const gap = controlMinor === null ? null : paperGap(sumMinor, controlMinor);
  return {
    sumMinor,
    controlMinor,
    gap,
    balanced: gap === null || gap.status === 'balanced',
    canVoid: batch.activeCount > 0,
    canRestore: batch.restorableCount > 0,
    restorableCount: batch.restorableCount,
  };
}

export type BatchStatus = 'voided' | 'noControl' | 'balanced' | 'missing' | 'extra';

export interface BatchRowSummary {
  /** La cifra de la lista: con el color de lo que dice el papel; sin él (solo movido, o saldos iniciales), neutra. */
  amount: { minor: Minor; kind: 'income' | 'expense' | null } | null;
  status: BatchStatus;
  /** Cuánto falta o sobra. */
  gapMinor: Minor | null;
}

function shownAmount({ paper }: Batch): BatchRowSummary['amount'] {
  const { sumMinor, sense, rule, inMinor, outMinor, items } = paper;
  // Los lotes de antes con mezcla comprueban sin signo, pero en la lista se enseña, como entonces, entradas menos salidas.
  const net = rule === 'unsigned' && sense === 'mixed' ? inMinor - outMinor : sumMinor;
  if (net === 0 && sumMinor === 0) return null;
  if (sense === 'moved' || sense === 'none' || items.every((i) => i.kind === 'opening')) return { minor: sumMinor, kind: null };
  const kind = sense === 'out' || (sense === 'mixed' && net < 0) ? 'expense' : 'income';
  return { minor: Math.abs(net), kind };
}

/** Fila de la página Lotes (mismo criterio que `batchBalance`). */
export function batchRowSummary(batch: Batch): BatchRowSummary {
  if (batch.activeCount === 0) return { amount: null, status: 'voided', gapMinor: null };
  const { gap } = batchBalance(batch);
  const amount = shownAmount(batch);
  if (gap === null) return { amount, status: 'noControl', gapMinor: null };
  if (gap.status === 'balanced') return { amount, status: 'balanced', gapMinor: null };
  return { amount, status: gap.status, gapMinor: gap.gapMinor };
}
