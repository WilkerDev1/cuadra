// Códigos de verificación (docs/PLAN-0.2.md §3): el ancla fuera del equipo. El código que se imprime sale de lo
// que dice el papel y del punto de la cadena en que se imprimió. Quien reescriba el libro puede rehacer la cadena
// entera, pero no el papel: el código apuntará a un punto que ya no existe o el libro dará otras cifras.
import type { TrialRow } from '../books/types';
import { DomainError } from '../errors';
import type { SqlExecutor } from '../ports';
import { sha256Hex } from '../sha256';
import { insertSql, recordValues, selectColumns, type VerificationCodeRecord } from '../sql/rows';
import type { AccountSnapshot, Id, IsoDate, Minor, StatementLine, Totals, ViewRecipe } from '../types';
import { mutate, type CoreDeps, type UowCtx } from '../uow';
import { chainHead } from './seal';
import { ensureSealed } from './start';

/** Base32 de Crockford: sin I, L, O ni U, que se confunden al copiar de un papel. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 12;
const CODE_VERSION = 1;

/** Mensaje de la acción que deja un código en el historial. */
export const ISSUE_MESSAGE = 'audit.code.issue';

/** Lo impreso. Se guarda para volver a calcularlo: la receta lleva fechas concretas, nunca «este mes». */
export type ReportCodeContent = {
  recipe: Extract<ViewRecipe, { kind: 'report' }>;
  totals: Totals;
  statement: StatementLine;
  /** Solo en los libros: la balanza impresa. Un asiento o un enlace la cambian sin mover ningún movimiento. */
  books?: { from: IsoDate; to: IsoDate; accounts: TrialFigures[] };
};
/** Una cuenta de la balanza: lo que traía (debe menos haber), su debe y su haber. */
export type TrialFigures = { id: Id; opening: Minor; debit: Minor; credit: Minor };
export type ClosingCodeContent = {
  fromDate: IsoDate | null;
  throughDate: IsoDate;
  accounts: AccountSnapshot[];
  totals: Totals;
};

/** Los primeros `length` caracteres (5 bits cada uno) de un hash en hexadecimal. */
export function base32Of(hex: string, length: number): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (let i = 0; out.length < length; i++) {
    value = (value << 4) | Number.parseInt(hex[i]!, 16);
    bits += 4;
    if (bits >= 5) {
      bits -= 5;
      out += ALPHABET[value >>> bits]!;
      value &= (1 << bits) - 1;
    }
  }
  return out;
}

/** 'XXXXXXXXXXXX' → 'XXXX-XXXX-XXXX'. */
export const formatCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1-');

/** Lo que alguien teclea → código sin guiones, o null si no puede serlo. */
export function normalizeCode(text: string): string | null {
  const code = text.toUpperCase().replace(/[\s\p{Pd}]/gu, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return code.length === CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}

/** JSON con las claves en orden: el mismo contenido da siempre el mismo texto. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

type CodeSource = Pick<VerificationCodeRecord, 'workspace_id' | 'kind' | 'subject_id' | 'title' | 'content' | 'chain_pos' | 'chain_hash'>;

export function codeOf(r: CodeSource): string {
  return base32Of(
    sha256Hex(JSON.stringify([CODE_VERSION, r.workspace_id, r.kind, r.subject_id, r.title, r.content, r.chain_pos, r.chain_hash])),
    CODE_LENGTH,
  );
}

/** ¿La fila dice lo mismo que cuando se emitió, y su punto de la cadena sigue ahí? */
export async function codeStands(tx: SqlExecutor, r: VerificationCodeRecord): Promise<boolean> {
  if (codeOf(r) !== r.code) return false;
  const link = await tx.get<{ hash: string }>('SELECT hash FROM audit_chain WHERE scope = ? AND pos = ?', [r.workspace_id, r.chain_pos]);
  return link?.hash === r.chain_hash;
}

/** ¿Mismos totales? Los anulados no cuentan: anotar algo y anularlo después no cambia lo que dice el papel. */
export function sameTotals(a: Totals, b: Totals): boolean {
  return (Object.keys(a) as Array<keyof Totals>).every((k) => k === 'voidedCount' || a[k] === b[k]);
}

export const trialFigures = (rows: readonly TrialRow[]): TrialFigures[] =>
  rows.map((r) => ({ id: r.accountId, opening: r.openingDebitMinor - r.openingCreditMinor, debit: r.debitMinor, credit: r.creditMinor }));

/** Cuántas cuentas dan otras cifras. Una que solo está en un lado y sin nada cuenta como igual. */
export function changedAccounts(before: readonly TrialFigures[], now: readonly TrialFigures[]): number {
  const text = (f: TrialFigures | undefined) => (f === undefined ? '0 0 0' : `${f.opening} ${f.debit} ${f.credit}`);
  const [a, b] = [new Map(before.map((f) => [f.id, f])), new Map(now.map((f) => [f.id, f]))];
  return [...new Set([...a.keys(), ...b.keys()])].filter((id) => text(a.get(id)) !== text(b.get(id))).length;
}

export interface CodeRequest {
  workspaceId: Id;
  kind: 'report' | 'closing';
  title: string;
  content: ReportCodeContent | ClosingCodeContent;
  /** Cierre al que pertenece. */
  subjectId?: Id;
}

/**
 * Escribe el código dentro de la transacción del llamador, anclado al último punto de la cadena. Si ya se emitió
 * con el mismo contenido y desde entonces en el libro no pasó nada más que emitir códigos, devuelve aquel:
 * imprimir dos veces no da dos códigos. El llamador deja la acción (`created`), así que la cadena los cubre.
 */
export async function insertCode(
  ctx: Pick<UowCtx, 'tx' | 'clock' | 'ids' | 'touch'>,
  request: CodeRequest,
): Promise<{ id: Id; code: string; created: boolean }> {
  const { tx } = ctx;
  const content = canonicalJson(request.content);
  const previous = await tx.get<VerificationCodeRecord>(
    `SELECT ${selectColumns('verification_codes', 'v')} FROM verification_codes v
     WHERE v.workspace_id = ? AND v.kind = ? AND v.title = ? AND v.subject_id IS ? AND v.content = ?
       AND NOT EXISTS (SELECT 1 FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
                       WHERE c.scope = v.workspace_id AND c.pos > v.chain_pos AND a.message <> '${ISSUE_MESSAGE}')
     ORDER BY v.chain_pos DESC LIMIT 1`,
    [request.workspaceId, request.kind, request.title, request.subjectId ?? null, content],
  );
  if (previous !== undefined && (await codeStands(tx, previous))) return { id: previous.id, code: previous.code, created: false };

  const head = await chainHead(tx, request.workspaceId);
  if (head === null) throw new Error('insertCode: el espacio no tiene cadena');
  const record = {
    id: ctx.ids.next(),
    workspace_id: request.workspaceId,
    code: '',
    kind: request.kind,
    subject_id: request.subjectId ?? null,
    title: request.title,
    content,
    chain_pos: head.pos,
    chain_hash: head.hash,
    created_at: ctx.clock.now().toISOString(),
  };
  record.code = codeOf(record);
  await tx.run(insertSql('verification_codes'), recordValues('verification_codes', record));
  ctx.touch('verification_codes');
  return { id: record.id, code: record.code, created: true };
}

/** Emite un código en su propia unidad de trabajo y lo deja en el historial. */
export async function issueVerificationCode(deps: CoreDeps, request: CodeRequest): Promise<{ code: string; display: string }> {
  const title = request.title.trim();
  if (title === '') throw new DomainError('name_required', { field: 'title' });
  const { workspaceId, kind } = request;
  const exists = await deps.driver.get('SELECT 1 AS x FROM workspaces WHERE id = ?', [workspaceId]);
  if (exists === undefined) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
  await ensureSealed(deps, workspaceId);
  const m = await mutate(deps, workspaceId, 'integrity.issueCode', async (ctx) => {
    const issued = await insertCode(ctx, { ...request, title });
    if (issued.created) {
      await ctx.audit.record(ctx.tx, {
        workspaceId,
        action: 'create',
        entityType: 'code',
        entityId: issued.id,
        accountId: null,
        batchId: null,
        message: ISSUE_MESSAGE,
        params: { code: issued.code, display: formatCode(issued.code), title, kind },
        changes: [],
      });
    }
    return issued.code;
  });
  return { code: m.value, display: formatCode(m.value) };
}
