// Guarda de vínculos: qué más se mueve cuando cambia un movimiento que ya está enlazado a otra cosa (una deuda, la
// fecha de un fijo, una conciliación, una factura, un impuesto, una compra dividida, un arqueo, un comprobante unido).
//
// Todo cambio de un movimiento pasa por aquí, venga de una edición o de un lote: lo que está
// terminado (periodo, conciliación, deuda perdonada) lo impide, y lo que sigue vivo se actualiza en la MISMA acción
// de historial. El alta no pasa: lo nuevo no tiene vínculos.
//
//   const links = await linksOf(tx, ids);                       // un viaje, sean uno o cinco mil
//   const effects = rulesFor(links, pairs, closedThrough);      // lanza lo que no se puede
//   … se escriben los movimientos …
//   const changes = await applyEffects(ctx, effects);           // líneas para la acción de quien llama
import { attachmentCopy } from '../attachments';
import { DomainError } from '../errors';
import { assertOpenDates } from '../integrity/period';
import { Money } from '../money';
import { runSeries, type SqlExecutor, type SqlStep } from '../ports';
import { insertSql, recordValues, selectColumns, type AttachmentRecord } from '../sql/rows';
import { sameTaxes } from '../tax-math';
import type { DebtEntry, DebtSide, Id, IsoDate, Minor, TaxAmount, TaxKind, Transaction, Warning } from '../types';
import type { UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { loadDebts, noteDebtCleared, reopenDebt } from './debt-store';
import { localDay } from './schedule-store';
import { settleVouchers } from './voucher-store';

/** Lo que la guarda necesita de un movimiento: vale una `Transaction` entera o la fila corta de un lote. */
export type MovementState = Pick<Transaction, 'id' | 'direction' | 'amountMinor' | 'date' | 'status'> & {
  /** Lo que se le retuvo. Sin darlo, lo que dicen sus impuestos guardados: vale si no cambian. */
  withheldMinor?: Minor;
  /** Sus impuestos, si el cambio puede tocarlos. */
  taxes?: readonly TaxAmount[];
};
export interface MovementChange {
  before: MovementState;
  after: MovementState;
}

export interface LinkedTax extends TaxAmount {
  kind: TaxKind;
  rateBp: number;
}

export interface MovementLinks {
  debt: {
    debtId: Id;
    entryId: Id;
    kind: DebtEntry['kind'];
    side: DebtSide;
    /** La parte del movimiento que va a la deuda; null = todo. */
    principalMinor: Minor | null;
    settledAs: 'paid' | 'forgiven' | null;
    settledOn: IsoDate | null;
  } | null;
  /** La fecha de un fijo que este movimiento cumplió. */
  schedule: { scheduleId: Id; dueDate: IsoDate } | null;
  statement: { statementId: Id; done: boolean } | null;
  /** Facturas emitidas que su abono paga. */
  invoices: Array<{ id: Id; number: number | null }>;
  /** Las partes de su compra dividida, incluida ella. Las que se juntaron (monto 0) ya no cuentan. */
  split: { groupId: Id; partIds: Id[] } | null;
  /** El arqueo cuyo ajuste es. */
  cashCountId: Id | null;
  taxes: LinkedTax[];
  /** Los comprobantes que respalda, con el día con que cada uno entra en lo cerrado. `joined`: con otro unido a él. */
  papers: Array<{ id: Id; date: IsoDate; joined: boolean }>;
  /** Solo en un anulado que pasó a otra cuenta, o que vino de una. */
  moved: MovedLinks | null;
}

/** Devolver uno que pasó a otra cuenta: lo que hay en su lugar. */
export interface MovedLinks {
  /** El que cuenta hoy por él. Con él vivo, este no vuelve: serían dos veces lo mismo. */
  live: { transactionId: Id; seq: number; account: string; workspaceId: Id } | null;
  /** Anulados todos: el que se quedó con lo que pagaba de la deuda y con la fecha del fijo, que vuelven con este. */
  held: { from: Id; debt: MovementLinks['debt']; schedule: MovementLinks['schedule'] } | null;
}

export type LinkEffect =
  | { warn: Warning }
  /** Se anuló parte de lo que la saldó: vuelve a estar abierta, con sus fijos. */
  | { reopenDebt: Id }
  /** Cambió lo que sigue vivo de un papel unido: sus importes son los de eso. */
  | { settlePaper: Id }
  /** La deuda y la fecha del fijo vuelven del que lo sustituyó, anulado, al que se devuelve. */
  | { takeBack: { to: Id; from: Id; debt: MovementLinks['debt']; schedule: MovementLinks['schedule'] } }
  /** Su saldo cambió: se dice, y si estaba pagada y vuelve a faltar, se reabre. */
  | { debtChanged: Id; paidMinor: Minor; chargedMinor: Minor };

export const NO_LINKS: MovementLinks = { debt: null, schedule: null, statement: null, invoices: [], split: null, cashCountId: null, taxes: [], papers: [], moved: null };

// ── Lectura ──────────────────────────────────────────────────────────────────────────

type LinkRow = {
  id: string;
  entry_id: string | null;
  debt_id: string | null;
  entry_kind: string | null;
  principal: number | null;
  side: string | null;
  settled_as: string | null;
  settled_at: string | null;
  schedule_id: string | null;
  due_date: string | null;
  statement_id: string | null;
  statement_status: string | null;
  group_id: string | null;
  cash_count_id: string | null;
  invoices: string;
  taxes: string;
  parts: string;
  papers: string;
  moved: number;
};

/** Los comprobantes vigentes de `m`. */
const PAPERS = `FROM voucher_links l JOIN vouchers v ON v.id = l.voucher_id AND v.voided_at IS NULL WHERE l.transaction_id = m.id`;

/**
 * El comprobante `v` al que se unió otro: la copia que este soltó sigue ahí, anulada sin motivo y con sus enlaces, que
 * también son del papel.
 */
const JOINED = `EXISTS (SELECT 1 FROM vouchers c
    JOIN voucher_links a ON a.voucher_id = c.id
    JOIN voucher_links b ON b.voucher_id = v.id AND b.transaction_id IS a.transaction_id AND b.debt_entry_id IS a.debt_entry_id AND b.invoice_id IS a.invoice_id
    WHERE c.workspace_id = v.workspace_id AND c.number = v.number AND c.side = v.side AND c.voided_at IS NOT NULL AND c.void_code IS NULL AND c.void_reason IS NULL)`;

// Pasar a otra cuenta anula un movimiento y anota otro, y entre los dos solo queda el historial: el pase de uno, el de un
// lote o su vuelta atrás (que anota un tercero). Una devolución del contador lo dice con `moved_to` y `moved_from`.

/** Las líneas (`x`, de la acción `y`) que dicen quién se fue y quién llegó. */
const MOVE_LINE = `(x.path IN ('moved_to', 'moved_from') OR (x.path IN ('status', '*') AND (y.message IN ('audit.tx.move', 'audit.bulk.account')
  OR (y.message = 'audit.bulk.revert' AND y.params ->> '$.op' = 'account'))))`;

/** `m` está anulado y el historial dice que pasó de una cuenta a otra. */
const MOVED = `EXISTS (SELECT 1 FROM transactions z WHERE z.id = m.id AND z.status = 'voided'
  AND EXISTS (SELECT 1 FROM audit_log_changes x JOIN audit_log y ON y.id = x.action_id WHERE x.entity_id = z.id AND ${MOVE_LINE}))`;

/** De cada uno, los demás que fueron él en otra cuenta, en los dos sentidos y a través de todos los pases. */
async function familiesOf(tx: Pick<SqlExecutor, 'all'>, ids: readonly Id[]): Promise<Map<Id, Id[]>> {
  const next = new Map<Id, Set<Id>>();
  const near = (id: Id): Set<Id> => next.get(id) ?? next.set(id, new Set()).get(id)!;
  const join = (a: Id, b: Id) => {
    near(a).add(b);
    near(b).add(a);
  };
  const reach = (id: Id): Set<Id> => {
    const family = new Set([id]);
    for (const member of family) for (const other of next.get(member) ?? []) family.add(other);
    return family;
  };
  const read = new Set<Id>();
  const known = new Set(ids);
  for (let front: Id[] = [...ids]; front.length > 0; ) {
    const lines = await tx.all<{ action_id: Id; message: string; entity_id: Id; path: string; other: Id | null }>(
      `SELECT x.action_id, y.message, x.entity_id, x.path, CASE WHEN x.path IN ('moved_to', 'moved_from') THEN x.new_value ->> '$' END AS other
       FROM (SELECT DISTINCT x.action_id FROM json_each(?) j CROSS JOIN audit_log_changes x ON x.entity_id = j.value
             JOIN audit_log y ON y.id = x.action_id WHERE ${MOVE_LINE}) a
       CROSS JOIN audit_log_changes x ON x.action_id = a.action_id JOIN audit_log y ON y.id = x.action_id
       WHERE ${MOVE_LINE} ORDER BY x.action_id, x.ord`,
      [JSON.stringify(front)],
    );
    const actions = new Map<Id, typeof lines>();
    for (const l of lines) {
      if (read.has(l.action_id)) continue;
      (actions.get(l.action_id) ?? actions.set(l.action_id, []).get(l.action_id)!).push(l);
    }
    for (const [actionId, own] of actions) {
      read.add(actionId);
      for (const l of own) if (l.other !== null) join(l.entity_id, l.other);
      const left = own.filter((l) => l.path === 'status').map((l) => l.entity_id);
      const arrived = own.filter((l) => l.path === '*').map((l) => l.entity_id);
      // En bloque van en pareja, por su orden; de uno en uno, lo que se fue y lo que llegó son lo mismo.
      if (own[0]!.message === 'audit.tx.move') for (const a of left) for (const b of arrived) join(a, b);
      else left.forEach((a, i) => arrived[i] !== undefined && join(a, arrived[i]));
    }
    // Solo se sigue la familia de los pedidos: un pase en bloque nombra a muchos que no lo son.
    front = [...new Set(ids.flatMap((id) => [...reach(id)]))].filter((id) => !known.has(id));
    for (const id of front) known.add(id);
  }
  return new Map(ids.map((id) => [id, [...reach(id)].filter((other) => other !== id)]));
}

/** Para los anulados con historia en otra cuenta: cuál cuenta hoy o, si ninguno, cuál tiene lo que vuelve con él. */
async function movedOf(tx: Pick<SqlExecutor, 'all'>, ids: readonly Id[]): Promise<Map<Id, MovedLinks>> {
  const families = await familiesOf(tx, ids);
  const all = [...new Set([...ids, ...[...families.values()].flat()])];
  const rows = await tx.all<{ id: Id; seq: number; status: string; direction: string; workspace_id: Id; account: string }>(
    'SELECT t.id, t.seq, t.status, t.direction, t.workspace_id, a.name AS account FROM json_each(?) j JOIN transactions t ON t.id = j.value JOIN accounts a ON a.id = t.account_id',
    [JSON.stringify(all)],
  );
  const info = new Map(rows.map((r) => [r.id, r]));
  const { links } = await readLinks(tx, [...new Set([...families.values()].flat())]);
  return new Map(
    ids.map((id): [Id, MovedLinks] => {
      const direction = info.get(id)!.direction;
      // El de su mismo lado primero: en una transferencia, cada lado lleva al suyo.
      const kin = (families.get(id) ?? []).flatMap((k) => info.get(k) ?? []).sort((a, b) => Number(b.direction === direction) - Number(a.direction === direction));
      const live = kin.find((k) => k.status === 'active');
      if (live !== undefined) return [id, { live: { transactionId: live.id, seq: Number(live.seq), account: live.account, workspaceId: live.workspace_id }, held: null }];
      const holder = kin.filter((k) => k.direction === direction).map((k) => ({ from: k.id, debt: links.get(k.id)?.debt ?? null, schedule: links.get(k.id)?.schedule ?? null })).find((h) => h.debt !== null || h.schedule !== null);
      return [id, { live: null, held: holder ?? null }];
    }),
  );
}

/**
 * Vínculos de los movimientos pedidos, del otro lado si son transferencias y de las demás partes si son de una compra
 * dividida. Un viaje, sean cuantos sean; los anulados que pasaron de cuenta, alguno más. Quien no está en el mapa no tiene
 * ninguno (`NO_LINKS`).
 */
export async function linksOf(tx: Pick<SqlExecutor, 'all'>, ids: readonly Id[]): Promise<Map<Id, MovementLinks>> {
  if (ids.length === 0) return new Map();
  const { links, moved } = await readLinks(tx, ids);
  if (moved.length > 0) for (const [id, found] of await movedOf(tx, moved)) links.set(id, { ...links.get(id)!, moved: found });
  return links;
}

async function readLinks(tx: Pick<SqlExecutor, 'all'>, ids: readonly Id[]): Promise<{ links: Map<Id, MovementLinks>; moved: Id[] }> {
  if (ids.length === 0) return { links: new Map(), moved: [] };
  const rows = await tx.all<LinkRow>(
    `WITH asked AS (SELECT value AS id FROM json_each(?)),
     m AS (
       SELECT id FROM asked
       UNION SELECT o.id FROM asked JOIN transactions t ON t.id = asked.id JOIN transactions o ON o.transfer_group_id = t.transfer_group_id
       UNION SELECT o.transaction_id FROM asked JOIN transaction_groups g ON g.transaction_id = asked.id
         JOIN transaction_groups o ON o.group_id = g.group_id
     )
     SELECT m.id, ${MOVED} AS moved, e.id AS entry_id, e.debt_id, e.kind AS entry_kind, e.amount_minor AS principal, d.side, d.settled_as, d.settled_at,
       o.schedule_id, o.due_date, s.id AS statement_id, s.status AS statement_status, g.group_id, c.id AS cash_count_id,
       (SELECT json_group_array(json_object('id', i.id, 'number', i.number)) FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
         WHERE p.debt_entry_id = e.id AND i.status = 'issued') AS invoices,
       (SELECT json_group_array(json_object('taxId', x.tax_id, 'baseMinor', x.base_minor, 'amountMinor', x.amount_minor, 'kind', k.kind, 'rateBp', k.rate_bp))
         FROM transaction_taxes x JOIN taxes k ON k.id = x.tax_id WHERE x.transaction_id = m.id) AS taxes,
       (SELECT json_group_array(t.id)
         FROM transaction_groups p JOIN transactions t ON t.id = p.transaction_id WHERE p.group_id = g.group_id AND t.amount_minor > 0) AS parts,
       (SELECT json_group_array(json_object('id', v.id, 'date', CASE WHEN substr(v.doc_date, 1, 7) = v.report_month THEN v.doc_date ELSE date(v.report_month || '-01', '+1 month', '-1 day') END,
           'joined', ${JOINED}))
         ${PAPERS}) AS papers
     FROM m
     LEFT JOIN debt_entries e ON e.transaction_id = m.id AND e.voided_at IS NULL
     LEFT JOIN debts d ON d.id = e.debt_id
     LEFT JOIN schedule_occurrences o ON o.transaction_id = m.id
     LEFT JOIN statement_items si ON si.transaction_id = m.id
     LEFT JOIN statements s ON s.id = si.statement_id AND s.status <> 'discarded'
     LEFT JOIN transaction_groups g ON g.transaction_id = m.id
     LEFT JOIN cash_counts c ON c.adjustment_transaction_id = m.id
     WHERE COALESCE(e.id, o.schedule_id, s.id, g.group_id, c.id) IS NOT NULL
       OR ${MOVED}
       OR EXISTS (SELECT 1 FROM transaction_taxes x WHERE x.transaction_id = m.id)
       OR EXISTS (SELECT 1 ${PAPERS})`,
    [JSON.stringify(ids)],
  );
  const links = new Map<Id, MovementLinks>(
    rows.map((r) => [
      r.id,
      {
        debt:
          r.debt_id === null
            ? null
            : {
                debtId: r.debt_id,
                entryId: r.entry_id as Id,
                kind: r.entry_kind as DebtEntry['kind'],
                side: r.side as DebtSide,
                principalMinor: r.principal === null ? null : Number(r.principal),
                settledAs: r.settled_as as 'paid' | 'forgiven' | null,
                settledOn: r.settled_at === null ? null : localDay(r.settled_at),
              },
        schedule: r.schedule_id === null ? null : { scheduleId: r.schedule_id, dueDate: r.due_date as IsoDate },
        statement: r.statement_id === null ? null : { statementId: r.statement_id, done: r.statement_status === 'done' },
        invoices: JSON.parse(r.invoices) as MovementLinks['invoices'],
        split: r.group_id === null ? null : { groupId: r.group_id, partIds: JSON.parse(r.parts) as Id[] },
        cashCountId: r.cash_count_id,
        taxes: JSON.parse(r.taxes) as LinkedTax[],
        papers: (JSON.parse(r.papers) as Array<{ id: Id; date: IsoDate; joined: number }>).map((p) => ({ ...p, joined: Number(p.joined) === 1 })),
        moved: null,
      },
    ]),
  );
  return { links, moved: rows.filter((r) => Number(r.moved) === 1).map((r) => r.id) };
}

// ── Reglas ───────────────────────────────────────────────────────────────────────────

/** Cuánto pone este movimiento en su deuda, con lo retenido (como debt-store.AMOUNT): nada si está anulado o va al revés. */
function countsForDebt({ debt, taxes }: { debt: NonNullable<MovementLinks['debt']>; taxes: readonly LinkedTax[] }, m: MovementState): Minor {
  const direction = (debt.side === 'owe') === (debt.kind === 'charge') ? 'in' : 'out';
  if (m.status !== 'active' || m.direction !== direction) return 0;
  const settles = Money.add(m.amountMinor, m.withheldMinor ?? taxes.reduce((n, x) => n + (x.kind === 'withholding' ? x.amountMinor : 0), 0));
  return Math.min(debt.principalMinor ?? settles, settles);
}

/** Lanza lo que impide el cambio de un movimiento y devuelve lo que hay que escribir en la misma acción. */
export function applyRules(links: MovementLinks, before: MovementState, after: MovementState, closed: IsoDate | null): LinkEffect[] {
  const id = before.id;
  const returned = before.status === 'voided' && after.status === 'active' ? links.moved : null;
  // Antes que lo cerrado: con el otro vivo no vuelve ni reabriendo.
  if (returned?.live != null) throw new DomainError('movement_moved', { id, ...returned.live });
  // Ni cambiar lo cerrado ni moverlo dentro o fuera: cuentan la fecha de antes y la de después.
  assertOpenDates(closed, [before.date, after.date], { id });
  const turned = before.direction !== after.direction;
  const resized = before.amountMinor !== after.amountMinor;
  const voided = before.status === 'active' && after.status === 'voided';
  const { statement } = links;
  const held = returned?.held ?? null;
  const debt = links.debt ?? held?.debt ?? null;
  if (statement?.done === true && (turned || resized || before.date !== after.date || before.status !== after.status)) {
    throw new DomainError('movement_reconciled', { id, statementId: statement.statementId });
  }
  const effects: LinkEffect[] = [];
  // El papel dice en qué mes se declara: con ese cerrado, su dinero no cambia aunque el movimiento sea de uno abierto.
  const retaxed = before.taxes !== undefined && after.taxes !== undefined && !sameTaxes(before.taxes, after.taxes);
  if (before.status !== after.status || turned || resized || retaxed) {
    for (const p of links.papers) assertOpenDates(closed, [p.date], { id, voucherId: p.id, reason: 'paper', month: p.date.slice(0, 7) });
  }
  // Anular o restaurar algo de un papel unido cambia además sus importes.
  if (before.status !== after.status) for (const p of links.papers) if (p.joined) effects.push({ settlePaper: p.id });
  if (debt !== null) {
    const was = countsForDebt({ debt, taxes: links.taxes }, before);
    const is = countsForDebt({ debt, taxes: links.taxes }, after);
    // Darle la vuelta lo sacaría de la deuda sin decirlo. Al revés sí: es arreglar uno que ya estaba mal.
    if (turned && was > 0) throw new DomainError('debt_side_mismatch', { id, debtId: debt.debtId });
    if (was !== is) {
      // Lo que se perdonó es lo que faltaba ese día: si cambia lo pagado, lo perdonado sería otra cifra.
      if (debt.settledAs === 'forgiven') throw new DomainError('debt_settled', { id, debtId: debt.debtId, reason: 'forgiven' });
      effects.push(voided && debt.settledAs === 'paid' ? { reopenDebt: debt.debtId } : { debtChanged: debt.debtId, paidMinor: debt.kind === 'payment' ? is - was : 0, chargedMinor: debt.kind === 'charge' ? is - was : 0 });
      if (is < was) for (const i of links.invoices) effects.push({ warn: { code: 'invoice_unpaid', invoiceId: i.id, number: i.number } });
    }
  }
  if (held !== null) effects.push({ takeBack: { to: id, from: held.from, debt: links.debt === null ? held.debt : null, schedule: links.schedule === null ? held.schedule : null } });
  // La fecha del fijo se queda cumplida: si volviera a pedirse, un automático la registraría otra vez, y otra.
  if (voided && links.schedule !== null) effects.push({ warn: { code: 'schedule_date_kept', ...links.schedule } });
  return effects;
}

/** De una compra dividida no cambia una parte suelta: el total dejaría de ser el de la factura o el del banco. */
function assertWholePurchase(split: NonNullable<MovementLinks['split']>, { before, after }: MovementChange, changing: ReadonlySet<Id>): void {
  if (before.status === after.status && before.date === after.date && before.direction === after.direction) return;
  if (split.partIds.every((id) => changing.has(id))) return;
  throw new DomainError('split_mismatch', { id: before.id, reason: 'whole_purchase', groupId: split.groupId, transactionIds: split.partIds });
}

/** Las reglas de un guardado entero: cada movimiento, y además que las compras divididas cambien completas. */
export function rulesFor(links: ReadonlyMap<Id, MovementLinks>, changes: readonly MovementChange[], closed: IsoDate | null): LinkEffect[] {
  const changing = new Set(changes.map((c) => c.before.id));
  const effects = changes.flatMap((c) => applyRules(links.get(c.before.id) ?? NO_LINKS, c.before, c.after, closed));
  for (const c of changes) {
    const split = links.get(c.before.id)?.split;
    if (split) assertWholePurchase(split, c, changing);
  }
  return effects;
}

// ── Efectos ──────────────────────────────────────────────────────────────────────────

/**
 * Escribe los efectos, con los movimientos ya cambiados, y avisa. Devuelve las líneas que faltan en la acción de
 * quien llama. Sin efectos no hace ningún viaje.
 */
export async function applyEffects(ctx: UowCtx, effects: readonly LinkEffect[]): Promise<AuditRecordInput['changes']> {
  const changes: AuditRecordInput['changes'] = [];
  const debts = new Set<Id>();
  const reopen = new Set<Id>();
  const moved = new Map<Id, { paidMinor: Minor; chargedMinor: Minor }>();
  const papers = new Set<Id>();
  const back: Array<{ from: Id; to: Id; links: Pick<MovementLinks, 'debt' | 'schedule'> }> = [];
  for (const e of effects) {
    if ('warn' in e) ctx.warn(e.warn);
    else if ('settlePaper' in e) papers.add(e.settlePaper);
    else if ('takeBack' in e) {
      const { from, to, debt, schedule } = e.takeBack;
      back.push({ from, to, links: { debt, schedule } });
    }
    else if ('reopenDebt' in e) {
      debts.add(e.reopenDebt);
      reopen.add(e.reopenDebt);
    } else {
      debts.add(e.debtChanged);
      const sum = moved.get(e.debtChanged) ?? { paidMinor: 0, chargedMinor: 0 };
      moved.set(e.debtChanged, { paidMinor: sum.paidMinor + e.paidMinor, chargedMinor: sum.chargedMinor + e.chargedMinor });
    }
  }
  // Antes de leer los saldos: la línea de la deuda tiene que estar ya en el que vuelve.
  if (back.length > 0) {
    const steps: SqlStep[] = [];
    const now = ctx.clock.now().toISOString();
    for (const pair of back) handOver(ctx, pair, now, steps, changes);
    if (steps.length > 0) await runSeries(ctx.tx, steps);
  }
  if (debts.size > 0) {
    for (const debt of await loadDebts(ctx.tx, { ids: [...debts] })) {
      const { id: debtId, name, balanceMinor, paidMinor } = debt;
      const delta = moved.get(debtId);
      // Cómo estaba antes, sin volver a leerla: lo de ahora menos lo que acaba de cambiar.
      if (delta !== undefined) {
        await noteDebtCleared(ctx, debt, { balanceMinor: balanceMinor - delta.chargedMinor + delta.paidMinor, paidMinor: paidMinor - delta.paidMinor });
      }
      if (debt.settledAs === 'paid' && (reopen.has(debtId) || balanceMinor > 0)) {
        changes.push(...(await reopenDebt(ctx, debt)).changes);
        ctx.warn({ code: 'debt_reopened', debtId, name, balanceMinor });
      } else if (balanceMinor < 0) ctx.warn({ code: 'debt_overpaid', debtId, balanceMinor });
      else ctx.warn({ code: 'debt_balance', debtId, name, balanceMinor });
    }
  }
  changes.push(...(await settleVouchers(ctx, [...papers])));
  return changes;
}

// ── Herencia ─────────────────────────────────────────────────────────────────────────

/** La fecha del fijo y la línea de la deuda, con lo que pagaba de cada factura, pasan de un movimiento a otro. */
function handOver(ctx: UowCtx, { from, to, links }: { from: Id; to: Id; links: Pick<MovementLinks, 'debt' | 'schedule'> }, now: string, steps: SqlStep[], changes: AuditRecordInput['changes']): void {
  if (links.schedule !== null) {
    const { scheduleId, dueDate } = links.schedule;
    steps.push({ sql: 'UPDATE schedule_occurrences SET transaction_id = ? WHERE schedule_id = ? AND due_date = ?', params: [to, scheduleId, dueDate] });
    changes.push({ entityId: scheduleId, path: `occurrence:${dueDate}`, old: from, new: to });
    ctx.touch('schedule_occurrences');
  }
  if (links.debt !== null) {
    const { debtId, entryId, kind, principalMinor } = links.debt;
    const newId = ctx.ids.next();
    steps.push(
      { sql: 'UPDATE debt_entries SET voided_at = ? WHERE id = ?', params: [now, entryId] },
      {
        sql: `INSERT INTO debt_entries (id, debt_id, kind, amount_minor, date, note, transaction_id, voided_at, created_at, category_option_id)
          SELECT ?, e.debt_id, e.kind, e.amount_minor, t.date, e.note, t.id, NULL, ?, e.category_option_id
          FROM debt_entries e JOIN transactions t ON t.id = ? WHERE e.id = ?`,
        params: [newId, now, to, entryId],
      },
      {
        sql: 'INSERT INTO invoice_payments (invoice_id, debt_entry_id, amount_minor, created_at) SELECT invoice_id, ?, amount_minor, ? FROM invoice_payments WHERE debt_entry_id = ?',
        params: [newId, now, entryId],
      },
    );
    changes.push(
      { entityId: debtId, path: `entry:${entryId}`, old: 'active', new: 'voided' },
      { entityId: debtId, path: `entry:${newId}`, new: { kind, amountMinor: principalMinor, transactionId: to } },
    );
    ctx.touch('debt_entries', 'invoice_payments');
  }
}

/** Las acciones que cambian de cuenta: pasan los vínculos al sustituto y los dejan dichos en su historial. */
export const ACCOUNT_MOVES: readonly string[] = ['audit.tx.move', 'audit.bulk.account', 'audit.bulk.revert'];

/**
 * Pasa los vínculos de un movimiento ya anulado al que lo sustituye (moveToAccount): impuestos, fecha del fijo, línea de
 * la deuda con lo que pagaba de cada factura, fotos, comprobante y preguntas abiertas del contador. La marca de una
 * conciliación abierta y el ajuste de un arqueo no: son de la otra cuenta. Devuelve las líneas del historial.
 */
export async function inheritLinks(ctx: UowCtx, pairs: ReadonlyArray<{ from: Id; to: Id; links: MovementLinks }>): Promise<AuditRecordInput['changes']> {
  const changes: AuditRecordInput['changes'] = [];
  const steps: SqlStep[] = [];
  const now = ctx.clock.now().toISOString();
  const toOf = new Map(pairs.map((p) => [p.from, p.to]));
  const extras = await ctx.tx.all<{ what: 'attachment' | 'voucher' | 'question' | 'invoice'; id: string; of: string }>(
    `WITH m AS (SELECT value AS id FROM json_each(?)), e AS (SELECT value AS id FROM json_each(?))
     SELECT 'attachment' AS what, a.id, a.transaction_id AS of FROM m JOIN attachments a ON a.transaction_id = m.id AND a.removed_at IS NULL
     UNION ALL SELECT 'voucher', v.id, v.transaction_id FROM m JOIN voucher_links v ON v.transaction_id = m.id
     UNION ALL SELECT 'question', q.id, i.transaction_id FROM m JOIN question_items i ON i.transaction_id = m.id JOIN questions q ON q.id = i.question_id AND q.closed_at IS NULL
     UNION ALL SELECT 'invoice', n.id, n.debt_entry_id FROM e JOIN invoices n ON n.debt_entry_id = e.id`,
    [JSON.stringify(pairs.map((p) => p.from)), JSON.stringify(pairs.flatMap((p) => p.links.debt?.entryId ?? []))],
  );
  for (const { from, to, links } of pairs) {
    if (links.taxes.length > 0) {
      steps.push({ sql: 'INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor) SELECT ?, tax_id, base_minor, amount_minor FROM transaction_taxes WHERE transaction_id = ?', params: [to, from] });
      changes.push(...links.taxes.map((x) => ({ entityId: to, path: `tax:${x.taxId}`, new: { baseMinor: x.baseMinor, amountMinor: x.amountMinor } })));
      ctx.touch('transaction_taxes');
    }
    handOver(ctx, { from, to, links }, now, steps, changes);
  }
  const photoIds = extras.filter((x) => x.what === 'attachment').map((x) => x.id);
  const photos = new Map(
    photoIds.length === 0
      ? []
      : (await ctx.tx.all<AttachmentRecord>(`SELECT ${selectColumns('attachments')} FROM attachments WHERE id IN (SELECT value FROM json_each(?))`, [JSON.stringify(photoIds)])).map((r) => [r.id, r]),
  );
  for (const x of extras) {
    const to = toOf.get(x.of);
    if (x.what === 'invoice') throw new DomainError('invoice_issued', { invoiceId: x.id }); // es su cargo: se corrige anulándola
    else if (x.what === 'attachment') {
      const record: AttachmentRecord = { ...photos.get(x.id)!, id: ctx.ids.next(), transaction_id: to!, created_at: now };
      steps.push({ sql: insertSql('attachments'), params: recordValues('attachments', record) });
      changes.push({ entityId: to!, path: `attachment:${record.id}`, new: attachmentCopy(record) });
      ctx.touch('attachments');
    } else if (x.what === 'voucher') {
      steps.push({
        sql: 'INSERT INTO voucher_links (id, voucher_id, transaction_id, created_at) SELECT ?, voucher_id, ?, ? FROM voucher_links WHERE id = ?',
        params: [ctx.ids.next(), to!, now, x.id],
      });
      ctx.touch('voucher_links');
    } else {
      steps.push({ sql: 'INSERT INTO question_items (question_id, transaction_id) VALUES (?, ?)', params: [x.id, to!] });
      ctx.touch('question_items');
    }
  }
  if (steps.length > 0) await runSeries(ctx.tx, steps);
  return changes;
}
