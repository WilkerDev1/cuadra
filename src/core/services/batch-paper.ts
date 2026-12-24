// El papel de un lote guardado (ARCHITECTURE.md 3.5): lo que hay que recordar para sumarlo (`batches.meta.control`) y sus
// líneas tal como están ahora en el libro. La cuenta la hace core/paper-sum.ts.
import { paperSum, type PaperItem, type PaperMode, type PaperRule } from '../paper-sum';
import type { SqlExecutor } from '../ports';
import { batchRowsSql } from '../sql/filter';
import type { BatchPaper, Direction, Id, Minor, TxKind } from '../types';

export interface ControlMeta {
  mode: PaperMode;
  /** El total es negativo (una mezcla en la que salió más de lo que entró): la columna guarda su valor sin signo. */
  negative?: boolean;
  /** Las sumas del papel con las que alguien aceptó que no cuadraba. Con esas, Inicio y Pendientes callan. */
  accepted?: Minor[];
  /** Movimientos del lote que no están en el papel (el 0.15 % que cobra el banco). */
  aside?: Id[];
}

const parsed = (meta: string | null): Record<string, unknown> => (meta === null ? {} : (JSON.parse(meta) as Record<string, unknown>));
export const controlMeta = (meta: string | null): ControlMeta | null => (parsed(meta)['control'] as ControlMeta | undefined) ?? null;
/** El `meta` del lote con esto como su control, sin perder lo demás que lleve. */
export const metaWithControl = (meta: string | null, control: ControlMeta): string => JSON.stringify({ ...parsed(meta), control });

/** Los lotes con total de antes de que hubiera modo suman sin signo: dan lo mismo que cuando se guardaron. */
export const paperRule = (control: ControlMeta | null, column: number | null): PaperRule => control?.mode ?? (column === null ? 'net' : 'unsigned');
export const signedControl = (column: number | null, control: ControlMeta | null): Minor | null =>
  column === null ? null : control?.negative === true ? -Number(column) : Number(column);

/** Lo que hace falta de un lote para leer su papel. */
export interface PaperBatch {
  id: Id;
  accountId: Id | null;
  /** `control_total_minor` y `control_mismatch_accepted`, como están guardados. */
  control: number | null;
  accepted: boolean;
  meta: string | null;
}

type ItemRow = { batch_id: Id; kind: TxKind; direction: Direction; account_id: Id; other: Id | null; aside: number; amount: number };

const toItem = (r: ItemRow): PaperItem => {
  const aside = Number(r.aside) === 1 ? { aside: true } : {};
  const amountMinor = Number(r.amount);
  return r.kind === 'transfer'
    ? { kind: 'transfer', fromAccountId: r.account_id, toAccountId: r.other!, amountMinor, ...aside }
    : { kind: r.kind, direction: r.direction, accountId: r.account_id, amountMinor, ...aside };
};

/**
 * Las líneas vivas de cada lote, ya juntas por clase y cuenta. Una transferencia se lee por su lado de salida, con la
 * cuenta del otro lado; una compra dividida son sus partes, que suman lo que la compra.
 */
export async function paperItems(tx: Pick<SqlExecutor, 'all'>, batchIds: readonly Id[]): Promise<Map<Id, PaperItem[]>> {
  const out = new Map<Id, PaperItem[]>(batchIds.map((id) => [id, []]));
  if (batchIds.length === 0) return out;
  const rows = await tx.all<ItemRow>(
    `SELECT b.id AS batch_id, t.kind, t.direction, t.account_id, o.account_id AS other,
       EXISTS (SELECT 1 FROM json_each(b.meta, '$.control.aside') apart WHERE apart.value = t.id) AS aside, SUM(t.amount_minor) AS amount
     FROM json_each(?) j
     JOIN batches b ON b.id = j.value
     JOIN transactions t ON t.id IN (${batchRowsSql('b.id')}) AND t.status = 'active' AND NOT (t.kind = 'transfer' AND t.direction = 'in')
     LEFT JOIN transactions o ON o.transfer_group_id = t.transfer_group_id AND o.direction = 'in'
     GROUP BY b.id, t.kind, t.direction, t.account_id, o.account_id, aside`,
    [JSON.stringify(batchIds)],
  );
  for (const r of rows) out.get(r.batch_id)!.push(toItem(r));
  return out;
}

/**
 * De los lotes aceptados antes de que se anotara con qué suma, la que tenían al guardarse: la dice la entrada del
 * historial que los creó.
 */
async function acceptedSums(tx: Pick<SqlExecutor, 'all'>, workspaceId: Id, batchIds: readonly Id[]): Promise<Map<Id, Minor>> {
  if (batchIds.length === 0) return new Map();
  const rows = await tx.all<{ id: Id; sum: number | null }>(
    `SELECT batch_id AS id, params ->> '$.sumMinor' AS sum FROM audit_log
     WHERE workspace_id = ? AND action = 'batch_create' AND message <> 'audit.batch.append' AND batch_id IN (SELECT value FROM json_each(?))`,
    [workspaceId, JSON.stringify(batchIds)],
  );
  return new Map(rows.flatMap((r) => (r.sum === null ? [] : [[r.id, Number(r.sum)] as const])));
}

/** El papel de cada uno de estos lotes, como está ahora. */
export async function papersOf(tx: Pick<SqlExecutor, 'all'>, workspaceId: Id, batches: readonly PaperBatch[]): Promise<Map<Id, BatchPaper>> {
  const items = await paperItems(tx, batches.map((b) => b.id));
  const old = await acceptedSums(tx, workspaceId, batches.filter((b) => b.accepted && controlMeta(b.meta) === null).map((b) => b.id));
  return new Map(
    batches.map((b) => {
      const control = controlMeta(b.meta);
      const own = items.get(b.id)!;
      const rule = paperRule(control, b.control);
      const sum = paperSum(own, b.accountId, rule);
      const controlMinor = signedControl(b.control, control);
      const accepted = control === null ? b.accepted && (old.get(b.id) ?? sum.sumMinor) === sum.sumMinor : (control.accepted ?? []).includes(sum.sumMinor);
      return [b.id, { ...sum, rule, controlMinor, differenceMinor: controlMinor === null ? null : sum.sumMinor - controlMinor, accepted, items: own }] as const;
    }),
  );
}
