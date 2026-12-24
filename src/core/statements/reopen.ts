// Qué conciliación se puede volver a abrir. Puro: la pantalla lo dice antes de que se intente.
import type { BankStatement, Id, IsoDate } from '../types';

export type ReopenBlock = { why: 'open' | 'latest'; statementId: Id; throughDate: IsoDate };
/** Por qué no se reabre: hay otra a medias, o no es la última. La lista viene de la más nueva a la más vieja. */
export function reopenBlock(history: ReadonlyArray<{ statement: Pick<BankStatement, 'id' | 'status' | 'throughDate'> }>, id: Id): ReopenBlock | null {
  const open = history.find((h) => h.statement.status === 'open');
  const latest = history.find((h) => h.statement.status === 'done');
  const found = open !== undefined && open.statement.id !== id ? { why: 'open' as const, at: open } : latest !== undefined && latest.statement.id !== id ? { why: 'latest' as const, at: latest } : null;
  return found === null ? null : { why: found.why, statementId: found.at.statement.id, throughDate: found.at.statement.throughDate };
}
