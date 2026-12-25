// Verificación del libro (docs/PLAN-0.2.md §3). La cadena la escribe la unidad de trabajo (integrity/seal.ts);
// este servicio la pone en marcha en libros que ya tenían datos, la comprueba y emite y busca códigos.
import { DomainError } from '../errors';
import {
  changedAccounts,
  codeOf,
  codeStands,
  formatCode,
  issueVerificationCode,
  normalizeCode,
  sameTotals,
  trialFigures,
  type ClosingCodeContent,
  type ReportCodeContent,
} from '../integrity/codes';
import { periodFigures, sameFigures } from '../integrity/period';
import { ensureSealed } from '../integrity/start';
import { verifyLedger, type VerifyOptions } from '../integrity/verify';
import { selectColumns, type VerificationCodeRecord } from '../sql/rows';
import type { Id, IntegrityReport, IsoDate, StatementLine, VerificationResult } from '../types';
import { readTx, type CoreDeps } from '../uow';
import type { BooksService } from './books';
import type { ReportsService } from './reports';

export type { VerifyOptions } from '../integrity/verify';

/** Un papel que se entregó. */
export interface IssuedPaper {
  id: Id;
  title: string;
  display: string;
  /** Cuándo salió (ISO). */
  issuedAt: string;
  from: IsoDate | null;
  to: IsoDate | null;
  /** Lleva la balanza: es un libro o el paquete del contador, no un informe. */
  books: boolean;
}

export interface IntegrityService {
  /**
   * Activa la cadena en los espacios que tienen movimientos o historial anteriores a ella. Idempotente y barata
   * si no hay nada que hacer: se llama en cada arranque. Devuelve los espacios que activó.
   */
  ensureSealed(): Promise<Id[]>;
  /**
   * Recalcula la cadena y los sellos de un espacio (o, con null, el historial de instalación). Va por lotes y no
   * escribe nada. `problems` trae una muestra; `problemCount`, el total.
   */
  verify(workspaceId: Id | null, opts?: VerifyOptions): Promise<IntegrityReport>;
  /**
   * Código de algo que se va a imprimir. Para un informe es más cómodo `reports.issueCode(ws, doc, título)`; para los
   * libros, `books.issueCode(ws, paquete, título)`; el de un cierre lo emite `closings.close`.
   */
  issueCode(input: { workspaceId: Id; title: string } & (
    | { kind: 'report'; content: ReportCodeContent }
    | { kind: 'closing'; content: ClosingCodeContent }
  )): Promise<{ code: string; display: string }>;
  /** Los papeles que ya salieron con código, el último primero. Dice cuándo y de qué fechas; no vuelve a calcular nada. */
  issued(workspaceId: Id, opts?: { limit?: number }): Promise<IssuedPaper[]>;
  /** Busca un código copiado de un papel (con o sin guiones, en minúsculas…) y dice si el libro sigue igual. */
  verifyCode(text: string): Promise<VerificationResult>;
}

const UNKNOWN: VerificationResult = {
  status: 'unknown', workspaceId: null, kind: null, title: null, createdAt: null, historyIntact: null,
  printed: null, current: null, printedBalanceMinor: null, currentBalanceMinor: null, booksChanged: null,
};

export function createIntegrityService(deps: CoreDeps, reports: Pick<ReportsService, 'build'>, books: Pick<BooksService, 'trialBalance'>): IntegrityService {
  /** Lo que se imprimió frente a lo que da hoy la misma receta. */
  async function recompute(row: VerificationCodeRecord): Promise<Pick<VerificationResult, 'printed' | 'current' | 'printedBalanceMinor' | 'currentBalanceMinor' | 'booksChanged'> & { same: boolean }> {
    if (row.kind === 'closing') {
      const content = JSON.parse(row.content) as ClosingCodeContent;
      const now = await readTx(deps, (tx) => periodFigures(tx, row.workspace_id, content.fromDate, content.throughDate));
      const balance = (accounts: ClosingCodeContent['accounts']) => accounts.reduce((sum, a) => sum + a.balanceMinor, 0);
      return {
        printed: content.totals,
        current: now.totals,
        printedBalanceMinor: balance(content.accounts),
        currentBalanceMinor: balance(now.accounts),
        booksChanged: null,
        same: sameFigures(content, now),
      };
    }
    const content = JSON.parse(row.content) as ReportCodeContent;
    // Bastan los totales y el estado de cuenta: las demás secciones salen de los mismos movimientos.
    const doc = await reports.build(row.workspace_id, { ...content.recipe, form: 'summary', sections: [], includeVoided: false }, { exact: true });
    const booksChanged =
      content.books === undefined
        ? null
        : changedAccounts(content.books.accounts, trialFigures((await books.trialBalance(row.workspace_id, { from: content.books.from, to: content.books.to, exact: true })).rows));
    return {
      booksChanged,
      printed: content.totals,
      current: doc.totals,
      printedBalanceMinor: content.statement.closingMinor,
      currentBalanceMinor: doc.statement.closingMinor,
      same:
        (booksChanged ?? 0) === 0 &&
        sameTotals(content.totals, doc.totals) &&
        (Object.keys(content.statement) as Array<keyof StatementLine>).every((k) => content.statement[k] === doc.statement[k]),
    };
  }

  return {
    ensureSealed: () => ensureSealed(deps),
    verify: (workspaceId, opts) => verifyLedger(deps.driver, deps.clock, workspaceId, opts),
    issueCode: (input) => issueVerificationCode(deps, input),

    async issued(workspaceId, { limit = 100 } = {}) {
      const rows = await deps.driver.all<{ id: string; title: string; code: string; created_at: string; from_date: string | null; to_date: string | null; books: number }>(
        `SELECT id, title, code, created_at, json_extract(content, '$.recipe.filter.period.from') AS from_date,
                json_extract(content, '$.recipe.filter.period.to') AS to_date, json_type(content, '$.books') IS NOT NULL AS books
         FROM verification_codes WHERE workspace_id = ? AND kind = 'report' ORDER BY created_at DESC, id DESC LIMIT ?`,
        [workspaceId, limit]);
      return rows.map((r) => ({ id: r.id, title: r.title, display: formatCode(r.code), issuedAt: r.created_at, from: r.from_date, to: r.to_date, books: r.books === 1 }));
    },

    async verifyCode(text) {
      const code = normalizeCode(text);
      if (code === null) return UNKNOWN;
      const row = await deps.driver.get<VerificationCodeRecord>(
        `SELECT ${selectColumns('verification_codes')} FROM verification_codes WHERE code = ? ORDER BY created_at LIMIT 1`, [code]);
      if (row === undefined) return UNKNOWN;
      const base = {
        workspaceId: row.workspace_id,
        kind: row.kind as 'report' | 'closing',
        title: row.title,
        createdAt: row.created_at,
        historyIntact: await codeStands(deps.driver, row),
      };
      // La fila ya no es la que se emitió: sus cifras no son de fiar y no se enseñan como impresas.
      const altered: VerificationResult = { ...UNKNOWN, ...base, status: 'changed' };
      if (codeOf(row) !== row.code) return altered;
      try {
        const { same, ...figures } = await recompute(row);
        return { ...base, ...figures, status: same && base.historyIntact ? 'match' : 'changed' };
      } catch (e) {
        if (e instanceof DomainError) return altered; // la receta ya no se puede calcular en este libro
        throw e;
      }
    },
  };
}
