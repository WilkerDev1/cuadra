// El buscador: cualquier cosa del libro, dicha como la dice la gente. Lo usan la pantalla y quien consulte desde fuera;
// no sabe de React ni de cómo se pintan las cosas: devuelve qué son y sus cifras.
//
// Los movimientos se buscan con el mismo predicado que la lista (sql/text-filter.ts), así que el número de «ver todos»
// es el de la lista. Lo demás se busca primero por sus nombres y solo entonces se calculan las cifras de lo que se
// enseña, con las funciones de siempre.
import { matchesContact, type Searchable } from '../contacts';
import { addDays, type PeriodRules } from '../dates';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { type QueryPiece, clipSearch, literalPiece, mayBeName, readAsName, readQuery, saysWords, withoutPiece } from '../search/read';
import { compileFilter } from '../sql/filter';
import { byCost, namedSql, nameWinsSql, pieceConditions } from '../sql/text-filter';
import { escapeLike, normalizeSearch } from '../text';
import { sameContactSql } from './contact-store';
import type { InvoiceState } from '../invoice-math';
import type { AccountType, ContactKind, DebtSide, Direction, Id, InvoiceKind, IsoDate, Minor, ScheduleKind, TxFilter, TxKind } from '../types';
import type { CoreDeps } from '../uow';
import { readTx } from '../uow';
import { spaceMoney } from './balances';
import { duesOf, loadDebtStatus, loadLedgers } from './debt-store';
import { loadGoals } from './goals';
import { listInvoices } from './invoices';
import { loadOccurrences, loadSchedules, openOccurrences, rowsOf } from './schedule-store';
import { spaceClock, withRules } from './space-clock';

/** A igualdad de coincidencia, en este orden. */
export const SEARCH_KINDS = ['transaction', 'contact', 'account', 'invoice', 'debt', 'san', 'goal', 'schedule', 'category', 'report', 'reconciliation'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

interface Base {
  id: Id;
  /** Su nombre; en un movimiento, lo que dice (puede estar vacío). */
  title: string;
  /** El día que la sitúa (del movimiento, de emisión, de vencimiento), si lo tiene. */
  date: IsoDate | null;
  /** Su cifra: monto, saldo o lo que falta. */
  amountMinor: Minor | null;
  state: 'active' | 'voided' | 'archived';
}

export type SearchHit = Base &
  (
    | { kind: 'transaction'; txKind: TxKind; direction: Direction; account: string; counterAccount: string | null; category: string | null }
    /** `side`: el lado que se dice, y del que son `amountMinor` y `since`: el que debe; si no, al que se le debe. */
    /** `usual`: sin nada pendiente y si casi todo con ella es al contado, hacia dónde va el dinero. */
    | { kind: 'contact'; side: DebtSide | null; owedMinor: Minor; oweMinor: Minor; since: IsoDate | null; contactKind: ContactKind | null; usual: 'income' | 'expense' | null }
    | { kind: 'account'; accountType: AccountType }
    | { kind: 'invoice'; docKind: InvoiceKind; number: number | null; contact: string | null; invoiceState: InvoiceState; pendingMinor: Minor }
    | { kind: 'debt'; side: DebtSide; overdueMinor: Minor; settled: boolean }
    /** `date`: la fecha que toca (la primera sin registrar ni omitir). `estimate`: su monto cambia cada vez. */
    | { kind: 'schedule'; txKind: ScheduleKind; subscription: boolean; account: string; estimate: boolean }
    | { kind: 'goal' }
    | { kind: 'san' }
    | { kind: 'category'; fieldId: Id; field: string }
    | { kind: 'report'; view: 'filter' | 'summary' | 'report' }
    | { kind: 'reconciliation'; account: string }
  );

export interface SearchGroup {
  kind: SearchKind;
  /** Todos los que coinciden, no solo los de `hits`. En movimientos, los que contará la lista. */
  total: number;
  hits: SearchHit[];
  /** De esos, los que van dentro de otra fila: la entrada de una transferencia se cuenta en su salida. */
  folded?: number;
}

export interface SearchInput {
  text: string;
  /** Solo de una clase, con más resultados. */
  only?: SearchKind;
  /** Las de módulos apagados o sin pantalla. */
  skip?: readonly SearchKind[];
}

export interface SearchResults {
  text: string;
  pieces: QueryPiece[];
  /** La cosa que se llama exactamente así; no se repite en su grupo. */
  best: SearchHit | null;
  /** La de mejor coincidencia primero. */
  groups: SearchGroup[];
  /** Con todo no hay nada: lo mismo sin el trozo que sobra. */
  without: { piece: QueryPiece; text: string; total: number } | null;
  /** Lo escrito se lee como un movimiento. */
  capture: string | null;
}

export interface SearchRef {
  kind: SearchKind;
  id: Id;
}

/** Una de las veces que algo se llamó igual. */
export interface Namesake {
  id: Id;
  date: IsoDate;
  seq: number;
  direction: Direction;
  description: string;
  amountMinor: Minor;
}

export interface SearchService {
  find(workspaceId: Id, input: SearchInput): Promise<SearchResults>;
  /** Unas cosas por su id, como están ahora y en ese orden. Lo que ya no está no sale. */
  lookup(workspaceId: Id, refs: readonly SearchRef[]): Promise<SearchHit[]>;
  /** Las personas y las cuentas que más se mueven en los últimos tres meses. */
  frequent(workspaceId: Id): Promise<SearchHit[]>;
  /**
   * Los movimientos que se llaman justo así, alrededor de `day` o los últimos. Para dibujar lo marcado: va por el
   * principio del texto y por fechas, sin la regla entera de búsqueda, que con un concepto largo recorre todo el libro.
   */
  namesakes(workspaceId: Id, input: { name: string; kind: TxKind; day: IsoDate | null }): Promise<Namesake[]>;
}

export const SEARCH_LIMIT = 8;
/** Hasta tantas coincidencias, los movimientos se traen de una pasada. */
const FEW = 1_000;
/** Cuántos movimientos al contado por cada fiado hacen de alguien «casi todo al contado». */
const CASH_PER_CREDIT = 4;
/** Hasta dónde se mira la próxima fecha de un fijo: cabe uno anual. */
const AHEAD_DAYS = 400;
/** De quienes se llaman igual: los de antes del día, incluido, y los de después. Y cuántos se miran para hallarlos. */
const BEFORE = 24;
const AFTER = 12;
const LOOKED = 200;
export const SEARCH_LIMIT_ONE = 50;

/** El filtro de la lista que enseña los movimientos de una búsqueda. */
export const searchFilter = (text: string): TxFilter => ({ period: { preset: 'all' }, text });

/** Cómo se dice de cada clase, para que «factura 12» o «deuda Juana» la encuentren. */
const SAID: Record<Exclude<SearchKind, 'transaction'>, string> = {
  contact: 'persona', account: 'cuenta', invoice: 'factura', debt: 'deuda', schedule: 'fijo', goal: 'apartado', san: 'san', category: 'categoria', report: 'vista informe', reconciliation: 'conciliacion',
};

/** Lo que además se dice de un documento según lo que es (de todos se dice «factura»). */
const DOCUMENT_SAID: Record<InvoiceKind, string> = { invoice: '', quote: 'cotizacion', credit_note: 'nota de credito' };

/** Una cosa con nombre, antes de calcular sus cifras. */
interface Named {
  kind: Exclude<SearchKind, 'transaction'>;
  id: Id;
  title: string;
  /** Lo demás por lo que se la encuentra. */
  also: string;
  date: IsoDate | null;
  /** Montos por los que se la encuentra («factura de 2,150»). */
  amounts: readonly Minor[];
  state: Base['state'];
  /** Los números que la identifican (número de factura, NCF, RNC): dicho entero o por el final, es ella. */
  codes?: readonly string[];
  /** Una persona se encuentra además como en Personas (documento y teléfono, con guiones o sin ellos). */
  person?: Searchable;
  /** Lo que la completa: con las cifras de ahora. */
  finish(tx: SqlExecutor): Promise<SearchHit> | SearchHit;
}

interface Scope {
  workspaceId: Id;
  today: IsoDate;
  minorDigits: number;
  rules: PeriodRules;
}

const SAME_CONTACT = sameContactSql('contact');

/** Los nombres fusionados con la opción `o`: siguen valiendo para encontrarla. */
const MERGED = "(SELECT group_concat(m.label, ' ') FROM field_options m WHERE m.merged_into_id = o.id)";

export function createSearchService(deps: CoreDeps): SearchService {
  const { clock } = deps;

  const scopeOf = async (tx: SqlExecutor, workspaceId: Id): Promise<Scope> => {
    const row = await tx.get<{ minor_digits: number }>('SELECT minor_digits FROM workspaces WHERE id = :ws', { ws: workspaceId });
    const { rules } = await spaceClock(tx, clock, workspaceId);
    return { workspaceId, today: clock.today(), minorDigits: Number(row?.minor_digits ?? 2), rules };
  };

  /**
   * Lo escrito, en trozos. Si trae un número y es, entero, el nombre de algo, no se parte («Caja 2»); y si un número y un
   * mes pueden ser un día o un nombre y su mes («Caja 2 marzo»), se queda la lectura que dice `nameWinsSql`.
   */
  async function piecesOf(tx: SqlExecutor, scope: Scope, text: string): Promise<QueryPiece[]> {
    const pieces = readQuery(text, scope.today, scope.rules);
    const name = readAsName(text, scope.today, scope.rules);
    if (!mayBeName(pieces) && name === null) return pieces;
    const ask = async (condition: (sql: { ws: string; add(value: string | number): string }) => string): Promise<boolean> => {
      const params: Record<string, string | number> = { ws: scope.workspaceId };
      const add = (value: string | number): string => {
        const key = `n${Object.keys(params).length}`;
        params[key] = value;
        return `:${key}`;
      };
      const sql = condition({ ws: ':ws', add });
      return (await tx.get<{ yes: number }>(`SELECT ${sql} AS yes`, params))?.yes === 1;
    };
    if (await ask((sql) => namedSql(text, sql))) return [literalPiece(text)];
    if (name === null) return pieces;
    return (await ask((sql) => nameWinsSql(pieces, name, { ...sql, t: 't', today: scope.today, rules: scope.rules }))) ? name : pieces;
  }

  // ── Movimientos ────────────────────────────────────────────────────────────────────

  const TX_COLUMNS = `t.id, t.date, t.kind, t.direction, t.amount_minor, t.description, t.status, t.transfer_group_id, a.name AS account,
    (SELECT b.name FROM transactions o JOIN accounts b ON b.id = o.account_id WHERE o.transfer_group_id = t.transfer_group_id AND o.direction <> t.direction) AS other,
    (SELECT COALESCE(w.label, o.label) FROM transaction_field_values v JOIN fields f ON f.id = v.field_id JOIN field_options o ON o.id = v.value_option_id
       LEFT JOIN field_options w ON w.id = o.merged_into_id WHERE v.transaction_id = t.id AND f.role = 'category' LIMIT 1) AS category`;

  type TxRow = {
    id: Id; date: IsoDate; kind: TxKind; direction: Direction; amount_minor: number; description: string; status: 'active' | 'voided';
    transfer_group_id: Id | null; account: string; other: string | null; category: string | null;
  };

  const txHit = (r: TxRow): SearchHit => ({
    kind: 'transaction', id: r.id, title: r.description, date: r.date, amountMinor: Number(r.amount_minor), state: r.status,
    txKind: r.kind, direction: r.direction, account: r.account, counterAccount: r.other, category: r.category,
  });

  const NEWEST = 'ORDER BY t.date DESC, t.recorded_at DESC, t.id DESC LIMIT :lim';

  /** `pieces`: lo que devolvió `piecesOf`; si aún podría ser un nombre es que ya preguntó y no lo es. */
  async function transactions(tx: SqlExecutor, scope: Scope, text: string, pieces: readonly QueryPiece[], status: 'active' | 'voided', limit: number): Promise<{ total: number; folded?: number; hits: SearchHit[] }> {
    const { where, params } = compileFilter({ ...searchFilter(text), status }, { workspaceId: scope.workspaceId, clock: withRules(clock, scope.rules), unnamed: mayBeName(pieces) });
    // Lo escrito se mira fila por fila: recorrer la tabla entera cuesta la mitad que ir saltando por un índice. Con pocas
    // coincidencias, esa pasada ya las trae todas; con muchas, se cuentan aparte y las primeras salen por el de fechas,
    // que se detiene en cuanto las tiene.
    // Los anulados son pocos: a ellos se llega por el índice del estado.
    const from = `transactions t ${status === 'voided' ? 'INDEXED BY tx_ws_status' : 'NOT INDEXED'}`;
    const found = await tx.all<{ id: Id }>(`SELECT t.id FROM ${from} WHERE ${where} LIMIT :lim`, { ...params, lim: FEW + 1 });
    const few = found.length <= FEW;
    const total = few ? found.length : Number((await tx.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${from} WHERE ${where}`, params))!.n);
    if (total === 0 || limit === 0) return { total, hits: [] };
    const first = few
      ? `SELECT t.id FROM transactions t WHERE t.id IN (SELECT value FROM json_each(:ids)) ${NEWEST}`
      : `SELECT t.id FROM transactions t INDEXED BY tx_ws_date WHERE ${where} ${NEWEST}`;
    const rows = await tx.all<TxRow>(
      `SELECT ${TX_COLUMNS} FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.id IN (${first}) ORDER BY t.date DESC, t.recorded_at DESC, t.id DESC`,
      { ...(few ? { ids: JSON.stringify(found.map((r) => r.id)) } : params), lim: limit * 2 },
    );
    // Una transferencia es una fila: la entrada se calla si su salida también sale.
    const out = new Set(rows.filter((r) => r.kind === 'transfer' && r.direction === 'out').map((r) => r.transfer_group_id));
    const own = rows.filter((r) => !(r.kind === 'transfer' && r.direction === 'in' && out.has(r.transfer_group_id)));
    return { total, folded: rows.length - own.length, hits: own.slice(0, limit).map(txHit) };
  }

  // ── Lo que tiene nombre ────────────────────────────────────────────────────────────

  /** Lo que más se hace con alguien sin nada pendiente: si casi todo es al contado, eso; si hay mucho fiado, nada. */
  async function usualWith(tx: SqlExecutor, id: Id): Promise<'income' | 'expense' | null> {
    const row = await tx.get<{ i: number | null; o: number | null; credit: number }>(
      `SELECT SUM(t.kind = 'income') AS i, SUM(t.kind = 'expense') AS o,
         (SELECT COUNT(*) FROM debt_entries c JOIN debts d ON d.id = c.debt_id WHERE d.contact_option_id IN ${SAME_CONTACT} AND c.kind = 'charge' AND c.voided_at IS NULL) AS credit
       FROM transaction_field_values v JOIN transactions t ON t.id = v.transaction_id
       WHERE v.value_option_id IN ${SAME_CONTACT} AND t.status = 'active' AND t.kind IN ('income', 'expense')
         AND NOT EXISTS (SELECT 1 FROM debt_entries p WHERE p.transaction_id = t.id)`,
      { contact: id },
    );
    const [income, out] = [Number(row?.i ?? 0), Number(row?.o ?? 0)];
    return income + out > 0 && income + out >= CASH_PER_CREDIT * Number(row?.credit ?? 0) ? (income >= out ? 'income' : 'expense') : null;
  }

  async function contacts(tx: SqlExecutor, scope: Scope): Promise<Named[]> {
    const rows = await tx.all<{ id: Id; label: string; legal_name: string | null; tax_id: string | null; phone: string | null; kind: ContactKind | null; off: string | null; merged: string | null }>(
      `SELECT o.id, o.label, c.legal_name, c.tax_id, c.phone, c.kind, o.deactivated_at AS off, ${MERGED} AS merged FROM fields f JOIN field_options o ON o.field_id = f.id
       LEFT JOIN contacts c ON c.option_id = o.id WHERE f.workspace_id = :ws AND f.role = 'contact' AND o.merged_into_id IS NULL`,
      { ws: scope.workspaceId },
    );
    // Las libretas se traen una vez, y solo si alguna persona sale.
    let ledgers: ReturnType<typeof loadLedgers> | null = null;
    return rows.map((r) => ({
      kind: 'contact',
      id: r.id,
      title: r.label,
      also: `${r.kind === 'customer' || r.kind === 'both' ? 'cliente' : ''} ${r.kind === 'supplier' || r.kind === 'both' ? 'proveedor' : ''} ${r.legal_name ?? ''} ${r.merged ?? ''}`,
      person: { name: r.label, legalName: r.legal_name ?? '', taxId: r.tax_id === null ? null : { value: r.tax_id }, phone: r.phone ?? '' },
      codes: [r.tax_id ?? ''],
      date: null,
      amounts: [],
      state: r.off === null ? 'active' : 'archived',
      async finish(exec) {
        ledgers ??= loadLedgers(exec, { workspaceId: scope.workspaceId }, { open: true });
        const sum: Record<DebtSide, { minor: Minor; since: IsoDate | null }> = { owed: { minor: 0, since: null }, owe: { minor: 0, since: null } };
        for (const l of (await ledgers).values()) {
          if (l.contactId !== r.id) continue;
          const side = sum[l.side];
          side.minor = Money.add(side.minor, duesOf(l, scope.today).pendingMinor);
          for (const c of l.charges) if ((l.settlement.pending.get(c.id) ?? 0) > 0 && (side.since === null || c.date < side.since)) side.since = c.date;
        }
        const side: DebtSide | null = sum.owed.minor > 0 ? 'owed' : sum.owe.minor > 0 ? 'owe' : null;
        const shown = side === null ? null : sum[side];
        return {
          kind: 'contact', id: r.id, title: r.label, date: null, amountMinor: shown?.minor ?? null, state: this.state,
          side, owedMinor: sum.owed.minor, oweMinor: sum.owe.minor, since: shown?.since ?? null, contactKind: r.kind,
          usual: side === null ? await usualWith(exec, r.id) : null,
        };
      },
    }));
  }

  async function accounts(tx: SqlExecutor, scope: Scope): Promise<Named[]> {
    // La que guarda el dinero de un san no es una cuenta de la persona.
    const rows = await tx.all<{ id: Id; name: string; type: AccountType; off: string | null }>(
      'SELECT id, name, type, archived_at AS off FROM accounts WHERE workspace_id = :ws AND id NOT IN (SELECT account_id FROM sans WHERE workspace_id = :ws AND account_id IS NOT NULL)',
      { ws: scope.workspaceId },
    );
    let money: ReturnType<typeof spaceMoney> | null = null;
    return rows.map((r) => ({
      kind: 'account',
      id: r.id,
      title: r.name,
      also: '',
      date: null,
      amounts: [],
      state: r.off === null ? 'active' : 'archived',
      async finish(exec) {
        money ??= spaceMoney(exec, scope.workspaceId, scope.today);
        const amountMinor = (await money).accounts.find((m) => m.accountId === r.id)?.balanceMinor ?? null;
        return { kind: 'account', id: r.id, title: r.name, date: null, amountMinor, state: this.state, accountType: r.type };
      },
    }));
  }

  async function invoices(tx: SqlExecutor, scope: Scope): Promise<Named[]> {
    const rows = await tx.all<{ id: Id; kind: InvoiceKind; number: number | null; fiscal: string | null; status: string; date: IsoDate; total: number; contact: string | null; words: string | null }>(
      `SELECT i.id, i.kind, i.number, i.fiscal_number AS fiscal, i.status, i.issue_date AS date, i.total_minor AS total, w.label AS contact,
         (SELECT group_concat(l.description, ' ') FROM invoice_lines l WHERE l.invoice_id = i.id) AS words
       FROM invoices i LEFT JOIN field_options o ON o.id = i.contact_option_id LEFT JOIN field_options w ON w.id = COALESCE(o.merged_into_id, o.id)
       WHERE i.workspace_id = :ws AND (i.status <> 'draft' OR i.total_minor <> 0 OR i.contact_option_id IS NOT NULL)`,
      { ws: scope.workspaceId },
    );
    let summaries: ReturnType<typeof listInvoices> | null = null;
    return rows.map((r) => ({
      kind: 'invoice',
      id: r.id,
      title: r.contact ?? '',
      also: `${DOCUMENT_SAID[r.kind]} ${r.number ?? ''} ${r.fiscal ?? ''} ${r.words ?? ''}`,
      codes: [r.number === null ? '' : String(r.number), r.fiscal ?? ''],
      date: r.date,
      amounts: [Number(r.total)],
      state: r.status === 'voided' ? 'voided' : 'active',
      async finish(exec) {
        summaries ??= listInvoices(exec, scope.workspaceId, {}, scope.today);
        const s = (await summaries).items.find((i) => i.id === r.id)!;
        return {
          kind: 'invoice', id: r.id, title: this.title, date: r.date, amountMinor: s.totalMinor, state: this.state,
          docKind: r.kind, number: r.number === null ? null : Number(r.number), contact: r.contact, invoiceState: s.state, pendingMinor: s.pendingMinor,
        };
      },
    }));
  }

  async function debts(tx: SqlExecutor, scope: Scope): Promise<Named[]> {
    const rows = await tx.all<{ id: Id; name: string; notes: string; side: DebtSide; due: IsoDate | null; settled: string | null; contact: string | null }>(
      `SELECT d.id, d.name, d.notes, d.side, d.due_date AS due, d.settled_at AS settled, o.label AS contact
       FROM debts d LEFT JOIN field_options o ON o.id = d.contact_option_id WHERE d.workspace_id = :ws`,
      { ws: scope.workspaceId },
    );
    return rows.map((r) => ({
      kind: 'debt',
      id: r.id,
      title: r.name,
      also: `${r.contact ?? ''} ${r.notes}`,
      date: r.due,
      amounts: [],
      state: r.settled === null ? 'active' : 'archived',
      async finish(exec) {
        const [s] = await loadDebtStatus(exec, { ids: [r.id] }, scope.today);
        return {
          kind: 'debt', id: r.id, title: r.name, date: s?.nextDueDate ?? r.due, amountMinor: s?.balanceMinor ?? null, state: this.state,
          side: r.side, overdueMinor: s?.overdueMinor ?? 0, settled: r.settled !== null,
        };
      },
    }));
  }

  async function schedules(tx: SqlExecutor, scope: Scope): Promise<Named[]> {
    const items = await loadSchedules(tx, scope.workspaceId, { includeEnded: false });
    if (items.length === 0) return [];
    const marked = new Set(
      (await tx.all<{ id: Id }>('SELECT u.schedule_id AS id FROM subscriptions u JOIN schedules s ON s.id = u.schedule_id WHERE s.workspace_id = :ws AND u.unmarked_at IS NULL', { ws: scope.workspaceId })).map((r) => r.id),
    );
    const names = new Map((await tx.all<{ id: Id; name: string }>('SELECT id, name FROM accounts WHERE workspace_id = :ws', { ws: scope.workspaceId })).map((r) => [r.id, r.name]));
    const labels = new Map(
      (await tx.all<{ id: Id; label: string }>('SELECT o.id, o.label FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = :ws', { ws: scope.workspaceId })).map((r) => [r.id, r.label]),
    );
    let dates: ReturnType<typeof loadOccurrences> | null = null;
    return items.map((s) => {
      const subscription = marked.has(s.id);
      const account = names.get(s.accountId) ?? '';
      const values = Object.values(s.values).map((v) => (v.type === 'list' ? (labels.get(v.optionId) ?? '') : v.type === 'text' ? v.value : ''));
      return {
        kind: 'schedule' as const,
        id: s.id,
        title: s.description,
        also: `${subscription ? 'suscripcion' : ''} ${account} ${values.join(' ')} ${s.notes}`,
        date: null,
        amounts: [s.amountMinor],
        state: 'active' as const,
        async finish(exec) {
          dates ??= loadOccurrences(exec, { workspaceId: scope.workspaceId });
          const [due] = openOccurrences(s, rowsOf(await dates, s.id), addDays(scope.today, AHEAD_DAYS));
          return {
            kind: 'schedule', id: s.id, title: s.description, date: due?.date ?? null, amountMinor: s.amountMinor, state: 'active', txKind: s.kind, subscription, account,
            estimate: s.amountIsEstimate,
          } satisfies SearchHit;
        },
      };
    });
  }

  async function goals(tx: SqlExecutor, scope: Scope): Promise<Named[]> {
    const rows = await tx.all<{ id: Id; name: string; target: number | null; closed: string | null }>(
      'SELECT id, name, target_minor AS target, closed_at AS closed FROM goals WHERE workspace_id = :ws',
      { ws: scope.workspaceId },
    );
    return rows.map((r) => ({
      kind: 'goal',
      id: r.id,
      title: r.name,
      also: '',
      date: null,
      amounts: r.target === null ? [] : [Number(r.target)],
      state: r.closed === null ? 'active' : 'archived',
      async finish(exec) {
        const [g] = await loadGoals(exec, { ids: [r.id] }, scope.today);
        return { kind: 'goal', id: r.id, title: r.name, date: null, amountMinor: g?.savedMinor ?? null, state: this.state };
      },
    }));
  }

  async function sans(tx: SqlExecutor, scope: Scope): Promise<Named[]> {
    const rows = await tx.all<{ id: Id; name: string; quota: number; closed: string | null; members: string | null }>(
      `SELECT s.id, s.name, s.quota_minor AS quota, s.closed_at AS closed, (SELECT group_concat(m.name, ' ') FROM san_members m WHERE m.san_id = s.id) AS members
       FROM sans s WHERE s.workspace_id = :ws`,
      { ws: scope.workspaceId },
    );
    return rows.map((r) => {
      const hit: SearchHit = { kind: 'san', id: r.id, title: r.name, date: null, amountMinor: Number(r.quota), state: r.closed === null ? 'active' : 'archived' };
      return { kind: 'san' as const, id: r.id, title: r.name, also: r.members ?? '', date: null, amounts: [Number(r.quota)], state: hit.state, finish: () => hit };
    });
  }

  async function categories(tx: SqlExecutor, scope: Scope): Promise<Named[]> {
    const rows = await tx.all<{ id: Id; label: string; off: string | null; field: Id; name: string; merged: string | null }>(
      `SELECT o.id, o.label, o.deactivated_at AS off, f.id AS field, f.label AS name, ${MERGED} AS merged FROM fields f JOIN field_options o ON o.field_id = f.id
       WHERE f.workspace_id = :ws AND f.type = 'list' AND f.deactivated_at IS NULL AND (f.role IS NULL OR f.role <> 'contact') AND o.merged_into_id IS NULL`,
      { ws: scope.workspaceId },
    );
    return rows.map((r) => {
      const hit: SearchHit = { kind: 'category', id: r.id, title: r.label, date: null, amountMinor: null, state: r.off === null ? 'active' : 'archived', fieldId: r.field, field: r.name };
      return { kind: 'category' as const, id: r.id, title: r.label, also: `${r.name} ${r.merged ?? ''}`, date: null, amounts: [], state: hit.state, finish: () => hit };
    });
  }

  async function reports(tx: SqlExecutor, scope: Scope): Promise<Named[]> {
    const rows = await tx.all<{ id: Id; name: string; kind: 'filter' | 'summary' | 'report' }>(
      'SELECT id, name, kind FROM saved_views WHERE workspace_id = :ws AND deleted_at IS NULL',
      { ws: scope.workspaceId },
    );
    return rows.map((r) => {
      const hit: SearchHit = { kind: 'report', id: r.id, title: r.name, date: null, amountMinor: null, state: 'active', view: r.kind };
      return { kind: 'report' as const, id: r.id, title: r.name, also: '', date: null, amounts: [], state: 'active' as const, finish: () => hit };
    });
  }

  async function reconciliations(tx: SqlExecutor, scope: Scope): Promise<Named[]> {
    const rows = await tx.all<{ id: Id; account: string; through: IsoDate; closing: number }>(
      `SELECT s.id, a.name AS account, s.through_date AS through, s.closing_minor AS closing FROM statements s JOIN accounts a ON a.id = s.account_id
       WHERE s.workspace_id = :ws AND s.status <> 'discarded'`,
      { ws: scope.workspaceId },
    );
    return rows.map((r) => {
      const hit: SearchHit = { kind: 'reconciliation', id: r.id, title: r.account, date: r.through, amountMinor: Number(r.closing), state: 'active', account: r.account };
      return { kind: 'reconciliation' as const, id: r.id, title: r.account, also: '', date: r.through, amounts: [Number(r.closing)], state: 'active' as const, finish: () => hit };
    });
  }

  const LOADERS: Record<Named['kind'], (tx: SqlExecutor, scope: Scope) => Promise<Named[]>> = {
    contact: contacts, account: accounts, invoice: invoices, debt: debts, schedule: schedules, goal: goals, san: sans, category: categories, report: reports, reconciliation: reconciliations,
  };

  async function named(tx: SqlExecutor, scope: Scope, kinds: ReadonlySet<SearchKind>): Promise<Named[]> {
    const out: Named[] = [];
    for (const [kind, load] of Object.entries(LOADERS)) if (kinds.has(kind as SearchKind)) out.push(...(await load(tx, scope)));
    return out;
  }

  // ── Coincidir y ordenar ────────────────────────────────────────────────────────────

  function matches(thing: Named, pieces: readonly QueryPiece[], scope: Scope): boolean {
    const hay = normalizeSearch(`${SAID[thing.kind]} ${thing.title} ${thing.also}`);
    const tokens = hay.split(' ');
    const words = new Set(hay.split(/[^a-z0-9]+/));
    return pieces.every((p) => {
      if (p.type === 'word') {
        const [term] = p.terms as [string];
        if (p.whole) return saysWords(term, hay);
        const found = /^\d{1,2}$/.test(term) ? tokens.some((t) => t.endsWith(term)) : hay.includes(term);
        return found || (thing.person !== undefined && matchesContact(thing.person, term));
      }
      if (p.type === 'date') return (thing.date !== null && thing.date >= p.from && thing.date <= p.to) || p.terms.every((w) => words.has(w));
      // Un número: el monto de la cosa, o un número suyo entero o por el final.
      if (p.terms.some((term) => tokens.some((t) => t.endsWith(term)) || (thing.person !== undefined && matchesContact(thing.person, term)))) return true;
      const scale = 10 ** scope.minorDigits;
      const low = p.whole * scale;
      const exact = p.frac === '' ? null : low + Math.floor((Number(p.frac) * scale) / 10 ** p.frac.length);
      return thing.amounts.some((m) => (exact === null ? m >= low && m < low + scale : m === exact));
    });
  }

  /** Cuánto se parece a lo escrito: su nombre entero 100, su número 90, así empieza 80, con todas las palabras 60, por otra cosa 40. */
  function score(thing: Named, pieces: readonly QueryPiece[], said: string): number {
    const t = normalizeSearch(thing.title);
    if (t === said && t !== '') return 100;
    const codes = (thing.codes ?? []).map(normalizeSearch).filter((c) => c !== '');
    if (pieces.some((p) => p.terms.some((term) => /\d/.test(term) && codes.some((c) => c === term || (term.length >= 3 && c.endsWith(term)))))) return 90;
    if (t === '') return 40;
    if (t.startsWith(said)) return 80;
    return pieces.every((p) => p.terms.some((term) => t.includes(term))) ? 60 : 40;
  }

  const kindsFor = (input: Pick<SearchInput, 'only' | 'skip'>): ReadonlySet<SearchKind> => {
    const skip = new Set(input.skip ?? []);
    return new Set((input.only === undefined ? SEARCH_KINDS : [input.only]).filter((k) => !skip.has(k)));
  };

  async function search(tx: SqlExecutor, scope: Scope, text: string, pieces: readonly QueryPiece[], input: SearchInput): Promise<Pick<SearchResults, 'best' | 'groups'> & { things: readonly Named[] }> {
    const kinds = kindsFor(input);
    const limit = input.only === undefined ? SEARCH_LIMIT : SEARCH_LIMIT_ONE;
    const said = normalizeSearch(text);
    const things = await named(tx, scope, kinds);
    const found = things.filter((n) => matches(n, pieces, scope)).map((n) => ({ thing: n, score: score(n, pieces, said) }));
    // Lo anulado, solo si no hay otra cosa.
    const alive = found.filter((f) => f.thing.state !== 'voided');
    const rank = (a: (typeof found)[number], b: (typeof found)[number]) =>
      b.score - a.score || Number(a.thing.state !== 'active') - Number(b.thing.state !== 'active') || (b.thing.date ?? '').localeCompare(a.thing.date ?? '') || a.thing.title.localeCompare(b.thing.title, 'es');

    let moves = kinds.has('transaction') ? await transactions(tx, scope, text, pieces, 'active', limit) : { total: 0, hits: [] };
    let chosen = alive;
    if (moves.total === 0 && alive.length === 0) {
      if (kinds.has('transaction')) moves = await transactions(tx, scope, text, pieces, 'voided', limit);
      chosen = found;
    }

    const groups: Array<SearchGroup & { score: number }> = [];
    // Quien se llama exactamente así va primero, él solo: antes la persona, luego la cuenta y lo demás.
    const top = [...chosen].filter((f) => f.score === 100).sort((a, b) => SEARCH_KINDS.indexOf(a.thing.kind) - SEARCH_KINDS.indexOf(b.thing.kind) || rank(a, b))[0];
    const best = top === undefined || input.only !== undefined ? null : await top.thing.finish(tx);
    for (const kind of SEARCH_KINDS) {
      if (kind === 'transaction') {
        if (moves.total === 0) continue;
        const exact = moves.hits.some((h) => normalizeSearch(h.title) === said);
        // Por un monto o una fecha, lo que se busca son movimientos.
        const bare = pieces.every((p) => p.type !== 'word');
        groups.push({ kind, total: moves.total, ...(moves.folded ? { folded: moves.folded } : {}), hits: moves.hits, score: exact ? 90 : bare ? 70 : 50 });
        continue;
      }
      const mine = chosen.filter((f) => f.thing.kind === kind).sort(rank);
      const shown = mine.filter((f) => best === null || f !== top).slice(0, limit);
      if (shown.length === 0) continue;
      const hits: SearchHit[] = [];
      for (const f of shown) hits.push(await f.thing.finish(tx));
      groups.push({ kind, total: mine.length - (mine.length > 0 && best !== null && best.kind === kind ? 1 : 0), hits, score: shown[0]!.score });
    }
    groups.sort((a, b) => b.score - a.score);
    return { things, best, groups: groups.map(({ score: _, ...group }) => group) };
  }

  /** Cuántas cosas salen, sin calcular nada más. `movements`: si merece la pena mirar el libro. */
  async function count(tx: SqlExecutor, scope: Scope, text: string, things: readonly Named[], movements: boolean): Promise<number> {
    const pieces = await piecesOf(tx, scope, text);
    const own = things.filter((n) => n.state !== 'voided' && matches(n, pieces, scope)).length;
    const moves = movements ? (await transactions(tx, scope, text, pieces, 'active', 0)).total : 0;
    return own + moves;
  }

  /**
   * ¿Algún movimiento cumple todo lo escrito (dos trozos o más) menos uno? Se mira en una pasada, que para en la primera
   * que lo cumple, antes de probar a quitarlos de uno en uno: cada prueba recorre el libro.
   */
  async function nearly(tx: SqlExecutor, scope: Scope, pieces: readonly QueryPiece[]): Promise<boolean> {
    const params: Record<string, string | number> = { ws: scope.workspaceId };
    const add = (value: string | number): string => {
      const key = `s${Object.keys(params).length}`;
      params[key] = value;
      return `:${key}`;
    };
    const all = pieceConditions(byCost(pieces), { t: 't', ws: ':ws', today: scope.today, rules: scope.rules, add });
    // Si falla como mucho uno, alguno de los dos primeros se cumple: es lo que descarta casi todas las filas.
    const rest = all.length > 2 ? ` AND ${all.map((c) => `(${c})`).join(' + ')} >= ${all.length - 1}` : '';
    const row = await tx.get<{ one: number }>(
      `SELECT 1 AS one FROM transactions t NOT INDEXED WHERE t.workspace_id = :ws AND t.status = 'active' AND (${all[0]} OR ${all[1]})${rest} LIMIT 1`,
      params,
    );
    return row !== undefined;
  }

  /** Sin la fecha, si no sin el monto, si no sin la última palabra: lo primero que dé algo. */
  async function relaxed(tx: SqlExecutor, scope: Scope, text: string, pieces: readonly QueryPiece[], things: readonly Named[], input: SearchInput): Promise<SearchResults['without']> {
    if (pieces.length < 2) return null;
    const order = [...pieces.filter((p) => p.type === 'date'), ...pieces.filter((p) => p.type === 'amount'), ...pieces.filter((p) => p.type === 'word').reverse()];
    const movements = kindsFor(input).has('transaction') && (await nearly(tx, scope, pieces));
    for (const piece of order) {
      const rest = withoutPiece(text, piece);
      const total = await count(tx, scope, rest, things, movements);
      if (total > 0) return { piece, text: rest, total };
    }
    return null;
  }

  return {
    find: (workspaceId, input) =>
      readTx(deps, async (tx) => {
        const scope = await scopeOf(tx, workspaceId);
        // Se devuelve lo que se escribió y se busca lo que cabe de ello.
        const text = input.text.trim();
        const said = clipSearch(text);
        const pieces = await piecesOf(tx, scope, said);
        if (pieces.length === 0) return { text, pieces, best: null, groups: [], without: null, capture: null };
        const { best, groups, things } = await search(tx, scope, said, pieces, input);
        const nothing = best === null && groups.length === 0;
        // Un monto y algo más se lee como un movimiento.
        const capture = input.only === undefined && pieces.filter((p) => p.type === 'amount').length === 1 && pieces.some((p) => p.type === 'word') ? said : null;
        return { text, pieces, best, groups, without: nothing ? await relaxed(tx, scope, said, pieces, things, input) : null, capture };
      }),

    lookup: (workspaceId, refs) =>
      readTx(deps, async (tx) => {
        const scope = await scopeOf(tx, workspaceId);
        const things = await named(tx, scope, new Set(refs.map((r) => r.kind).filter((k) => k !== 'transaction')));
        const ids = refs.filter((r) => r.kind === 'transaction').map((r) => r.id);
        const rows =
          ids.length === 0
            ? []
            : await tx.all<TxRow>(
                `SELECT ${TX_COLUMNS} FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.workspace_id = :ws AND t.id IN (SELECT value FROM json_each(:ids))`,
                { ws: scope.workspaceId, ids: JSON.stringify(ids) },
              );
        const out: SearchHit[] = [];
        for (const ref of refs) {
          const row = ref.kind === 'transaction' ? rows.find((r) => r.id === ref.id) : undefined;
          const thing = things.find((n) => n.kind === ref.kind && n.id === ref.id);
          if (row !== undefined) out.push(txHit(row));
          else if (thing !== undefined) out.push(await thing.finish(tx));
        }
        return out;
      }),

    namesakes: (workspaceId, { name, kind, day }) =>
      readTx(deps, async (tx) => {
        const said = normalizeSearch(name);
        if (said === '') return [];
        const side = async (where: string, order: 'ASC' | 'DESC', limit: number) =>
          (
            await tx.all<{ id: Id; date: IsoDate; seq: number; direction: Direction; description: string; amount_minor: number }>(
              `SELECT id, date, seq, direction, description, amount_minor FROM transactions INDEXED BY tx_ws_date
               WHERE workspace_id = :ws AND status = 'active' AND kind = :kind AND search_text LIKE :like ESCAPE '\\'${where} ORDER BY date ${order} LIMIT :lim`,
              { ws: workspaceId, kind, like: `${escapeLike(said)}%`, lim: LOOKED, ...(where === '' ? {} : { day: day! }) },
            )
          )
            .filter((r) => normalizeSearch(r.description) === said)
            .slice(0, limit)
            .map((r): Namesake => ({ id: r.id, date: r.date, seq: Number(r.seq), direction: r.direction, description: r.description, amountMinor: Number(r.amount_minor) }));
        if (day === null) return side('', 'DESC', BEFORE);
        const before = await side(' AND date <= :day', 'DESC', BEFORE);
        const after = await side(' AND date >= :day', 'ASC', AFTER);
        const seen = new Set(before.map((r) => r.id));
        return [...before, ...after.filter((r) => !seen.has(r.id))];
      }),

    frequent: (workspaceId) =>
      readTx(deps, async (tx) => {
        const scope = await scopeOf(tx, workspaceId);
        const since = addDays(scope.today, -90);
        const top = async (column: string, join: string) =>
          (
            await tx.all<{ id: Id }>(
              `SELECT ${column} AS id FROM transactions t ${join} WHERE t.workspace_id = :ws AND t.status = 'active' AND t.date >= :since GROUP BY ${column} ORDER BY COUNT(*) DESC, ${column} LIMIT 4`,
              { ws: scope.workspaceId, since },
            )
          ).map((r) => r.id);
        const people = await top('v.value_option_id', "JOIN transaction_field_values v ON v.transaction_id = t.id JOIN fields f ON f.id = v.field_id AND f.role = 'contact'");
        const own = await top('t.account_id', '');
        const things = await named(tx, scope, new Set(['contact', 'account']));
        const out: SearchHit[] = [];
        for (const id of [...people, ...own]) {
          const thing = things.find((n) => n.id === id && n.state === 'active');
          if (thing !== undefined) out.push(await thing.finish(tx));
        }
        return out;
      }),
  };
}
