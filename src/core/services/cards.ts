// Corte y límite de una tarjeta (docs/PLAN-0.2.md §9.4). La tarjeta es una cuenta en negativo; aquí solo están sus dos
// días del mes y lo que sale de ellos: cuánto cerró el último corte, cuánto falta por pagar y hasta cuándo.
//
// Pagarla es una transferencia desde otra cuenta. Una entrada en la tarjeta (una devolución) baja lo que se debe, pero no
// paga el corte: el banco sigue pidiendo el mismo monto.
import { cardBill, cardCycle, type CardBill, type CardTerms } from '../card-cycle';
import { DomainError } from '../errors';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, type CardTermsRecord } from '../sql/rows';
import type { Id, IsoDate, Minor, Mutation } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { requireAccount } from './accounts';
import { requireWorkspace } from './workspaces';

export interface CardView {
  accountId: Id;
  name: string;
  /** null: sin corte puesto. */
  terms: CardTerms | null;
  /** Lo que se debe hoy, con lo gastado después del corte. */
  owedMinor: Minor;
  bill: CardBill | null;
}
export interface CardsService {
  /** Las tarjetas activas del espacio, con corte o sin él. */
  list(workspaceId: Id): Promise<CardView[]>;
  get(accountId: Id): Promise<CardView>;
  /** Pone los días de corte y límite, o los quita con null. */
  setTerms(accountId: Id, terms: CardTerms | null): Promise<Mutation<CardView>>;
}

type CardRow = { id: string; name: string; closing_day: number | null; due_day: number | null };

const loadRows = (tx: SqlExecutor, where: string, id: Id): Promise<CardRow[]> =>
  tx.all<CardRow>(
    `SELECT a.id, a.name, c.closing_day, c.due_day FROM accounts a LEFT JOIN card_terms c ON c.account_id = a.id
     WHERE a.type = 'card' AND ${where} ORDER BY a.sort_order, a.created_at, a.id`,
    [id],
  );

const termsOf = (r: CardRow): CardTerms | null => (r.closing_day === null || r.due_day === null ? null : { closingDay: Number(r.closing_day), dueDay: Number(r.due_day) });

/** Saldo al corte, lo pagado desde entonces y saldo de hoy de cada tarjeta, en una sentencia. */
async function viewsOf(tx: SqlExecutor, rows: readonly CardRow[], today: IsoDate): Promise<CardView[]> {
  if (rows.length === 0) return [];
  const cards = rows.map((r) => ({ r, terms: termsOf(r) }));
  const ask = cards.map(({ r, terms }) => [r.id, terms === null ? today : cardCycle(terms, today).closedOn]);
  const sums = await tx.all<{ id: string; closing: number; paid: number; now: number }>(
    `SELECT q.value ->> 0 AS id,
       COALESCE(SUM(CASE WHEN t.date <= q.value ->> 1 THEN CASE t.direction WHEN 'in' THEN t.amount_minor ELSE -t.amount_minor END END), 0) AS closing,
       COALESCE(SUM(CASE WHEN t.date > q.value ->> 1 AND t.kind = 'transfer' AND t.direction = 'in' THEN t.amount_minor END), 0) AS paid,
       COALESCE(SUM(CASE t.direction WHEN 'in' THEN t.amount_minor ELSE -t.amount_minor END), 0) AS now
     FROM json_each(?) q LEFT JOIN transactions t ON t.account_id = q.value ->> 0 AND t.status = 'active' AND t.date <= ?
     GROUP BY q.key`,
    [JSON.stringify(ask), today],
  );
  const byId = new Map(sums.map((s) => [s.id, s]));
  return cards.map(({ r, terms }) => {
    const s = byId.get(r.id)!;
    return {
      accountId: r.id,
      name: r.name,
      terms,
      owedMinor: Math.max(0, -Number(s.now)),
      bill: terms === null ? null : cardBill({ terms, today, balanceAtClosingMinor: Number(s.closing), paidSinceMinor: Number(s.paid) }),
    };
  });
}

/** Tarjetas con corte del espacio. Una sentencia si no hay ninguna. */
export async function cardsWithTerms(tx: SqlExecutor, workspaceId: Id, today: IsoDate): Promise<CardView[]> {
  return viewsOf(tx, await loadRows(tx, 'a.workspace_id = ? AND a.archived_at IS NULL AND c.closing_day IS NOT NULL', workspaceId), today);
}

function assertTerms(terms: CardTerms): void {
  const ok = (day: unknown) => typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 31;
  if (!ok(terms.closingDay) || !ok(terms.dueDay)) throw new DomainError('card_terms_invalid', { ...terms });
}

export function createCardsService(deps: CoreDeps): CardsService {
  const viewOf = async (tx: SqlExecutor, accountId: Id): Promise<CardView> => {
    const [view] = await viewsOf(tx, await loadRows(tx, 'a.id = ?', accountId), deps.clock.today());
    if (view === undefined) throw new DomainError('card_terms_invalid', { accountId, reason: 'type' });
    return view;
  };
  return {
    list: (workspaceId) =>
      readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        return viewsOf(tx, await loadRows(tx, 'a.workspace_id = ? AND a.archived_at IS NULL', workspaceId), deps.clock.today());
      }),
    get: (accountId) => readTx(deps, async (tx) => (await requireAccount(tx, accountId), viewOf(tx, accountId))),

    async setTerms(accountId, terms) {
      if (terms !== null) assertTerms(terms);
      const { workspace_id: workspaceId } = await readTx(deps, (tx) => requireAccount(tx, accountId));
      return mutate(deps, workspaceId, 'cards.setTerms', async (ctx) => {
        const account = await requireAccount(ctx.tx, accountId);
        if (account.type !== 'card') throw new DomainError('card_terms_invalid', { accountId, reason: 'type' });
        if (account.archived_at !== null) throw new DomainError('account_archived', { accountId });
        const before = await ctx.tx.get<CardTermsRecord>('SELECT * FROM card_terms WHERE account_id = ?', [accountId]);
        const next = { closing_day: terms?.closingDay ?? null, due_day: terms?.dueDay ?? null };
        if ((before?.closing_day ?? null) === next.closing_day && (before?.due_day ?? null) === next.due_day) return viewOf(ctx.tx, accountId);
        const at = ctx.clock.now().toISOString();
        if (before === undefined) await ctx.tx.run(insertSql('card_terms'), recordValues('card_terms', { account_id: accountId, ...next, created_at: at, updated_at: at }));
        else await ctx.tx.run('UPDATE card_terms SET closing_day = ?, due_day = ?, updated_at = ? WHERE account_id = ?', [next.closing_day, next.due_day, at, accountId]);
        ctx.touch('card_terms');
        await ctx.audit.record(ctx.tx, {
          workspaceId, action: 'edit', entityType: 'account', entityId: accountId, accountId, batchId: null,
          message: terms === null ? 'audit.card.clear' : 'audit.card.terms',
          params: { name: account.name, ...(terms ?? {}) },
          changes: [
            { entityId: accountId, path: 'closing_day', old: before?.closing_day ?? null, new: next.closing_day },
            { entityId: accountId, path: 'due_day', old: before?.due_day ?? null, new: next.due_day },
          ],
        });
        return viewOf(ctx.tx, accountId);
      });
    },
  };
}
