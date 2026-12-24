// Las propuestas frente al libro de hoy: qué se puede aplicar, qué ya está, qué chocó y qué no se puede. Y ponerlas.
// Lo usan los dos lados: el cliente al abrir la devolución y el contador cuando le llega un libro más nuevo.
import { loadBooks } from '../books/context';
import type { Chart } from '../books/chart';
import { accountRecord, storeCatalog } from '../books/start';
import { DomainError } from '../errors';
import { normalizeTaxId } from '../fiscal/tax-id';
import { runSeries, type SqlExecutor } from '../ports';
import { groupFieldValues, insertSql, recordValues, selectColumns, type FieldOptionRecord, type FieldValueRecord, type TransactionRecord, type TransactionTaxRecord } from '../sql/rows';
import { buildSearchText, normalizeSearch } from '../text';
import type { AuditRecordInput } from '../services/audit';
import { checkEntry, insertEntry } from '../services/books';
import { writeValues, type FieldWrite } from '../services/bulk';
import { insertOptionsTx } from '../services/fields';
import { applyEffects, linksOf, rulesFor, type MovementChange, type MovementLinks } from '../services/movement-guard';
import { insertMovements } from '../services/transactions';
import { assertLeg, assertValues, draftLegs, fieldValueEquals, normalizeValues, type WorkspaceContext } from '../services/validation';
import { columnsOf, patchContact } from '../services/contacts';
import { canonicalVouchers, syncVoucherWrites } from '../services/voucher-store';
import { readBreakdown, resolveTaxes, sameTaxes, taxRejected } from '../tax-math';
import type { Contact, Direction, FieldValue, FieldValues, Id, LedgerAccount, TaxAmount } from '../types';
import type { UowCtx } from '../uow';
import { loadSheets, sheetOf, taxValue } from './collect';
import {
  BLANK_SHEET, movementRef, sheetPath, sheetValue,
  type MovementRef, type OptionSheet, type Proposal, type ProposalLine, type ReviewEntryLine, type ReviewFile, type ReviewOp, type ReviewOption, type ReviewQuestion, type ReviewTax,
} from './types';

interface Leg {
  row: TransactionRecord;
  values: FieldValues;
  taxes: TaxAmount[];
}
/** Una propuesta con lo que hace falta para aplicarla. */
export interface Judged extends Proposal {
  source: ReviewOp;
  legs: Leg[];
  /** Valores ya traducidos a las opciones de este libro. */
  values: Record<Id, FieldValue | null>;
  /** Impuestos ya traducidos a los de este libro. */
  taxes: TaxAmount[];
  /** En 'option', lo que falta por cambiar y en cuál. */
  sheet: { optionId: Id; contact: boolean; patch: Partial<OptionSheet> } | null;
  /** En 'void', a cuál pasó: uno de este libro o de los que trae la devolución. null: a ninguno, o no se puede saber. */
  movedTo: Id | null;
}
export interface Judgement {
  items: Judged[];
  /** Opción del archivo → la de este libro. */
  options: ReadonlyMap<Id, Id>;
  /** Opciones que habría que crear, por id. */
  missing: ReadonlyMap<Id, ReviewOption>;
  /** De qué dependen los movimientos que se anularían. */
  links: ReadonlyMap<Id, MovementLinks>;
}

/** Lo que impediría hacerlo, sin hacerlo. */
const whyNot = (fn: () => void): DomainError | null => {
  try {
    fn();
    return null;
  } catch (e) {
    if (e instanceof DomainError) return e;
    throw e;
  }
};
const FINE = { state: 'ready' as const, reason: null, details: null };
const verdict = (why: DomainError | null): Pick<Proposal, 'state' | 'reason' | 'details'> => (why === null ? FINE : { state: 'blocked', reason: why.code, details: why.details ?? null });

/** Los nombres y documentos que ya tiene alguien, contando los que se van repartiendo en este archivo. */
async function takenNames(tx: SqlExecutor, ws: WorkspaceContext, ops: ReadonlyArray<Extract<ReviewOp, { op: 'option' }>>) {
  const key = (fieldId: Id, label: string) => `${fieldId}|${normalizeSearch(label)}`;
  const names = new Map([...ws.options.values()].filter((o) => o.deactivated_at === null).map((o) => [key(o.field_id, o.label), o.id]));
  const asked = ops.flatMap((o) => (o.set.taxId == null ? [] : [normalizeTaxId(o.set.taxId.kind, o.set.taxId.value)]));
  const rows =
    asked.length === 0
      ? []
      : await tx.all<{ id: Id; tax_id: string }>(
          `SELECT o.id, c.tax_id FROM contacts c JOIN field_options o ON o.id = c.option_id
           WHERE c.workspace_id = ? AND o.merged_into_id IS NULL AND c.tax_id IN (SELECT value FROM json_each(?))`,
          [ws.workspace.id, JSON.stringify(asked)],
        );
  const taxIds = new Map(rows.map((r) => [r.tax_id, r.id]));
  const claim = (taken: Map<string, Id>, what: string, id: Id, error: () => DomainError) => {
    const other = taken.get(what);
    if (other !== undefined && other !== id) throw error();
    taken.set(what, id);
  };
  return {
    name: (id: Id, fieldId: Id, label: string, contact: boolean) =>
      claim(names, key(fieldId, label), id, () => (contact ? new DomainError('contact_exists', { reason: 'name', name: label }) : new DomainError('duplicate_label', { entity: 'option', label }))),
    taxId: (id: Id, value: string) => claim(taxIds, value, id, () => new DomainError('contact_exists', { reason: 'same_tax_id' })),
  };
}

/** Opción del archivo → la de este libro: la misma, aquella con la que se fusionó, o la que se llama igual. */
function matchOptions(ws: WorkspaceContext, options: readonly ReviewOption[]): { map: Map<Id, Id>; missing: Map<Id, ReviewOption> } {
  const byLabel = new Map<string, Id>();
  for (const o of ws.options.values()) if (o.deactivated_at === null) byLabel.set(`${o.field_id}|${normalizeSearch(o.label)}`, o.id);
  const map = new Map<Id, Id>();
  const missing = new Map<Id, ReviewOption>();
  for (const o of options) {
    const own = ws.options.get(o.id);
    if (own !== undefined && own.field_id === o.fieldId) {
      map.set(o.id, own.merged_into_id ?? own.id);
      continue;
    }
    const same = byLabel.get(`${o.fieldId}|${normalizeSearch(o.label)}`);
    if (same !== undefined) map.set(o.id, same);
    else if (own === undefined && ws.fields.get(o.fieldId)?.type === 'list') missing.set(o.id, o);
  }
  return { map, missing };
}

/** Impuesto del archivo → el de este libro: el mismo, o el de la misma clave (sin clave, el mismo nombre) y tasa. */
function matchTaxes(ws: WorkspaceContext, taxes: readonly ReviewTax[]): (id: Id) => Id | undefined {
  const own = [...ws.taxes.values()];
  const map = new Map(
    taxes.map((x) => [
      x.id,
      own.find((o) => o.kind === x.kind && o.rateBp === x.rateBp && (x.key === null ? o.key === null && normalizeSearch(o.name) === normalizeSearch(x.name) : o.key === x.key))?.id,
    ]),
  );
  return (id) => (ws.taxes.has(id) ? id : map.get(id));
}

/** Cambiar los impuestos cambia lo que salda en una deuda: pasa por la misma guarda que a mano. */
const retaxing = (ws: WorkspaceContext, { row, taxes }: Leg, next: readonly TaxAmount[]): MovementChange => {
  const amountMinor = Number(row.amount_minor);
  const state = { id: row.id, direction: row.direction as Direction, amountMinor, date: row.date, status: row.status as 'active' };
  const held = (lines: readonly TaxAmount[]) => readBreakdown(amountMinor, lines, ws.taxes).withheldMinor;
  return { before: { ...state, taxes, withheldMinor: held(taxes) }, after: { ...state, taxes: next, withheldMinor: held(next) } };
};

const voiding = (legs: readonly Leg[]): MovementChange[] =>
  legs.filter((l) => l.row.status === 'active').map(({ row }) => {
    const before = { id: row.id, direction: row.direction as Direction, amountMinor: Number(row.amount_minor), date: row.date, status: 'active' as const };
    return { before, after: { ...before, status: 'voided' as const } };
  });

/** Las cuentas de un asiento en este catálogo: la misma, la de igual código y clase, o una por crear. */
function matchLedger(chart: Chart, lines: readonly ReviewEntryLine[]): { chart: Chart; lines: ReviewEntryLine[]; create: LedgerAccount[] } {
  const byId = new Map(chart.byId);
  const create: LedgerAccount[] = [];
  const matched = lines.map((l) => {
    if (byId.has(l.ledgerAccountId)) return l;
    const same = [...byId.values()].find((a) => a.code === l.code);
    // El mismo código con otra clase es otra cuenta: checkEntry dirá que no existe.
    if (same !== undefined) return same.class === l.class ? { ...l, ledgerAccountId: same.id } : l;
    const account: LedgerAccount = { id: l.ledgerAccountId, workspaceId: chart.workspaceId, code: l.code, name: l.name, class: l.class, systemKey: null, archivedAt: null };
    byId.set(account.id, { ...account, stored: false, moneyAccountIds: [] });
    create.push(account);
    return l;
  });
  return { chart: { ...chart, byId }, lines: matched, create };
}

async function loadMovements(tx: SqlExecutor, workspaceId: Id, ids: readonly Id[]) {
  const json = JSON.stringify(ids);
  const rows = await tx.all<TransactionRecord & { asked: Id }>(
    `SELECT DISTINCT ${selectColumns('transactions', 't')}, j.value AS asked
     FROM json_each(?) j CROSS JOIN transactions p ON p.id = j.value
     JOIN transactions t ON t.id = p.id OR (p.transfer_group_id IS NOT NULL AND t.transfer_group_id = p.transfer_group_id)
     WHERE p.workspace_id = ?`,
    [json, workspaceId],
  );
  const values = groupFieldValues(
    await tx.all<FieldValueRecord>(
      `SELECT ${selectColumns('transaction_field_values', 'v')} FROM json_each(?) j CROSS JOIN transaction_field_values v ON v.transaction_id = j.value`,
      [JSON.stringify([...new Set(rows.map((r) => r.id))])],
    ),
  );
  const taxes = new Map<Id, TaxAmount[]>();
  for (const x of await tx.all<TransactionTaxRecord>(
    `SELECT ${selectColumns('transaction_taxes', 'x')} FROM json_each(?) j CROSS JOIN transaction_taxes x ON x.transaction_id = j.value ORDER BY x.transaction_id, x.tax_id`, [json],
  )) {
    taxes.set(x.transaction_id, [...(taxes.get(x.transaction_id) ?? []), { taxId: x.tax_id, baseMinor: Number(x.base_minor), amountMinor: Number(x.amount_minor) }]);
  }
  const legs = new Map<Id, Leg[]>();
  for (const { asked, ...row } of rows) {
    const leg: Leg = { row, values: values.get(row.id) ?? {}, taxes: taxes.get(row.id) ?? [] };
    const list = legs.get(asked) ?? [];
    legs.set(asked, list);
    // Primero el que se nombra.
    if (row.id === asked) list.unshift(leg);
    else list.push(leg);
  }
  // Último sello que puso alguien del libro: los que dejó aplicar otra devolución no cuentan como cambio suyo.
  const seals = new Map(
    (
      await tx.all<{ id: Id; hash: string }>(
        `SELECT s.transaction_id AS id, s.hash FROM json_each(:ids) j CROSS JOIN audit_seals s ON s.transaction_id = j.value
         JOIN audit_chain c ON c.action_id = s.action_id JOIN audit_log a ON a.id = c.action_id
         WHERE c.scope = :ws AND a.action <> 'review_apply' ORDER BY c.pos`,
        { ids: json, ws: workspaceId },
      )
    ).map((r) => [r.id, r.hash]),
  );
  return { legs, seals };
}

export async function judge(tx: SqlExecutor, ws: WorkspaceContext, { ops, options: fileOptions, taxes: fileTaxes = [] }: Pick<ReviewFile, 'ops' | 'options' | 'taxes'>): Promise<Judgement> {
  const workspaceId = ws.workspace.id;
  const { map, missing } = matchOptions(ws, fileOptions);
  const targets = [...new Set(ops.flatMap((o) => (o.op === 'add' || o.op === 'journal' || o.op === 'option' ? [] : [o.transactionId])))];
  const { legs, seals } = await loadMovements(tx, workspaceId, targets);
  const addIds = ops.flatMap((o) => (o.op === 'add' ? [o.id, ...(o.otherId === undefined ? [] : [o.otherId])] : []));
  const movedIds = ops.flatMap((o) => (o.op === 'void' && o.movedTo !== undefined ? [o.movedTo] : []));
  const taken = new Map(
    (await tx.all<{ id: Id; w: Id }>('SELECT t.id, t.workspace_id AS w FROM json_each(?) j CROSS JOIN transactions t ON t.id = j.value', [JSON.stringify([...addIds, ...movedIds])])).map((r) => [r.id, r.w]),
  );
  /** El archivo lo escribe otro: uno de otro libro, o que no está en ninguna parte, no se enlaza. */
  const coming = new Set(addIds);
  const movedTo = (id: Id | undefined): Id | null => (id !== undefined && (taken.has(id) ? taken.get(id) === workspaceId : coming.has(id)) ? id : null);

  // Anular pasa por la misma guarda que a mano: deudas, conciliaciones y compras divididas, que se anulan enteras.
  const voids = ops.flatMap((o) => (o.op === 'void' ? voiding(legs.get(o.transactionId) ?? []) : []));
  const retaxed = ops.flatMap((o) => (o.op === 'taxes' ? [o.transactionId] : []));
  const links = await linksOf(tx, [...new Set([...voids.map((v) => v.before.id), ...retaxed])]);
  const voidReason = (own: readonly Leg[]): DomainError | null => {
    const parts = new Set(own.flatMap((l) => links.get(l.row.id)?.split?.partIds ?? []));
    const ids = new Set(own.map((l) => l.row.id));
    return whyNot(() => rulesFor(links, voids.filter((v) => ids.has(v.before.id) || parts.has(v.before.id)), ws.closedThrough));
  };
  const entryIds = ops.flatMap((o) => (o.op === 'journal' ? [o.id] : []));
  const chart = entryIds.length === 0 ? null : (await loadBooks(tx, workspaceId)).chart;
  const entries = new Map(
    entryIds.length === 0
      ? []
      : (await tx.all<{ id: Id; w: Id }>('SELECT j.id, j.workspace_id AS w FROM json_each(?) x CROSS JOIN journal_entries j ON j.id = x.value', [JSON.stringify(entryIds)])).map((r) => [r.id, r.w]),
  );

  const translate = (values: Readonly<Record<Id, FieldValue | null>>): Record<Id, FieldValue | null> =>
    Object.fromEntries(
      Object.entries(canonicalVouchers(ws, normalizeValues(values))).map(([k, v]) => [k, v?.type === 'list' ? { type: 'list', optionId: map.get(v.optionId) ?? v.optionId } : v]),
    );
  /** Las opciones por crear valen como si ya estuvieran. */
  const known: WorkspaceContext = {
    ...ws,
    options: new Map<Id, FieldOptionRecord>([
      ...ws.options,
      ...[...missing.values()].map((o): [Id, FieldOptionRecord] => [
        o.id,
        { id: o.id, field_id: o.fieldId, key: null, label: o.label, color: o.color, applies_to: o.appliesTo, sort_order: 0, deactivated_at: null, merged_into_id: null, created_at: '', updated_at: '' },
      ]),
    ]),
  };
  const line = (path: string, old: ProposalLine['old'], next: ProposalLine['new']): ProposalLine => {
    const label = next !== null && typeof next === 'object' && next.type === 'list' ? missing.get(next.optionId)?.label : undefined;
    return { path, old, new: next, ...(label === undefined ? {} : { label }) };
  };

  const taxOf = matchTaxes(ws, fileTaxes);
  const taxName = new Map(fileTaxes.map((x) => [x.id, x.name]));
  /** Con los ids de este libro, y sin ellos los que no tiene. */
  const translateTaxes = (taxes: readonly TaxAmount[]): TaxAmount[] => taxes.map((x) => ({ ...x, taxId: taxOf(x.taxId) ?? x.taxId }));
  const settleTaxes = (movement: { amountMinor: number; direction: Direction; date: string }, taxes: readonly TaxAmount[], keep: readonly TaxAmount[] = []): TaxAmount[] => {
    if (taxes.some((x) => !ws.taxes.has(x.taxId))) throw new DomainError('tax_not_applicable', { reason: 'unknown' });
    return resolveTaxes({ ...movement, taxes, keep: new Set(keep.map((x) => x.taxId)) }, ws.taxes);
  };
  const taxLines = (old: readonly TaxAmount[], next: readonly TaxAmount[]): ProposalLine[] =>
    [...new Set([...old, ...next].map((x) => x.taxId))].flatMap((id) => {
      const [a, b] = [old, next].map((list) => taxValue(list.find((x) => x.taxId === id)));
      return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path: `tax:${id}`, name: ws.taxes.get(id)?.name ?? taxName.get(id) ?? '', old: a!, new: b! }];
    });

  // Nombres y fichas.
  const optionOf = (id: Id): Id | undefined => map.get(id) ?? (ws.options.has(id) ? (ws.options.get(id)!.merged_into_id ?? id) : undefined);
  const optionOps = ops.flatMap((o) => (o.op === 'option' ? [o] : []));
  const sheets = await loadSheets(tx, optionOps.flatMap((o) => optionOf(o.optionId) ?? []));
  const claimed = await takenNames(tx, ws, optionOps);

  const items = ops.map((op, index): Judged => {
    const base = { index, op: op.op, source: op, ...FINE, toAccountId: null, legs: [] as Leg[], values: {} as Record<Id, FieldValue | null>, taxes: [] as TaxAmount[], sheet: null, movedTo: null as Id | null, lines: [] as ProposalLine[], movement: null, option: null, entry: null };
    if (op.op === 'option') return { ...base, ...judgeOption(op) };
    if (op.op === 'journal') {
      const { id, date, memo } = op;
      const match = matchLedger(chart!, op.lines);
      const entry = { id, date, memo, lines: match.lines, totalMinor: match.lines.reduce((n, l) => n + l.debitMinor, 0) };
      const own = entries.get(id);
      if (own !== undefined) return { ...base, entry, state: own === workspaceId ? 'already' : 'blocked', reason: own === workspaceId ? null : 'workspace_mismatch' };
      return { ...base, entry, ...verdict(whyNot(() => checkEntry(match.chart, ws.closedThrough, entry))) };
    }
    if (op.op === 'add') {
      const values = translate(op.draft.values ?? {});
      const taxes = translateTaxes('taxes' in op.draft ? ((op.draft.taxes ?? []) as TaxAmount[]) : []);
      const [first, second] = draftLegs({ ...op.draft, values: op.draft.values ?? {} });
      const movement: MovementRef = {
        id: op.id, seq: 0, accountId: first!.accountId, kind: first!.kind, direction: first!.direction, amountMinor: first!.amountMinor, date: first!.date, description: first!.description,
      };
      const item = {
        ...base, values, taxes, movement, toAccountId: second?.accountId ?? null,
        lines: [...Object.entries(values).map(([k, v]) => line(`field:${k}`, null, v)), ...taxLines([], taxes)],
      };
      const used = taken.get(op.id) ?? (op.otherId === undefined ? undefined : taken.get(op.otherId));
      if (used !== undefined) return used === workspaceId ? { ...item, state: 'already' } : { ...item, state: 'blocked', reason: 'workspace_mismatch' };
      return {
        ...item,
        ...verdict(
          whyNot(() => {
            if (second !== undefined && second.accountId === first!.accountId) throw new DomainError('transfer_same_account');
            for (const leg of second === undefined ? [first!] : [first!, second]) assertLeg(known, leg, { isNew: true, rawValues: values });
            settleTaxes(first!, taxes);
          }),
        ),
      };
    }

    const found = legs.get(op.transactionId);
    // De una transferencia habla su lado de salida; una propuesta sobre el otro no la hizo Cuadra.
    if (found === undefined || (found[0]!.row.kind === 'transfer' && found[0]!.row.direction === 'in')) return { ...base, state: 'blocked', reason: 'not_found' };
    const { row, values: current, taxes: currentTaxes } = found[0]!;
    const item = { ...base, legs: found, movement: movementRef(row) };
    let values = item.values;
    let taxes = item.taxes;
    let already = false;
    let why: DomainError | null = null;
    if (op.op === 'classify') {
      values = translate(op.values);
      item.lines = Object.entries(values).map(([k, v]) => line(`field:${k}`, current[k] ?? null, v));
      already = found.every((l) => Object.entries(values).every(([k, v]) => fieldValueEquals(l.values[k], v)));
      why = whyNot(() => assertValues(known, values, current));
    } else if (op.op === 'note') {
      if (op.description !== undefined) item.lines.push(line('description', row.description, op.description));
      if (op.notes !== undefined) item.lines.push(line('notes', row.notes, op.notes));
      already = item.lines.every((l) => l.old === l.new);
    } else if (op.op === 'taxes') {
      taxes = translateTaxes(op.taxes);
      item.lines = taxLines(currentTaxes, taxes);
      already = sameTaxes(currentTaxes, taxes);
      const movement = { amountMinor: Number(row.amount_minor), direction: row.direction as Direction, date: row.date };
      why = whyNot(() => {
        if (row.kind !== 'income' && row.kind !== 'expense') throw taxRejected('movement');
        taxes = settleTaxes(movement, taxes, currentTaxes);
        rulesFor(links, [retaxing(ws, found[0]!, taxes)], ws.closedThrough);
      });
    } else {
      item.lines = [line('status', row.status, 'voided'), ...(op.reason === null ? [] : [line('void_reason', row.void_reason, op.reason)])];
      item.movedTo = op.movedTo === op.transactionId ? null : movedTo(op.movedTo);
      already = row.status === 'voided';
      if (!already) why = voidReason(found);
    }
    if (already) return { ...item, values, taxes, state: 'already' };
    if (ws.closedThrough !== null && found.some((l) => l.row.date <= ws.closedThrough!)) why = new DomainError('period_closed');
    else if (row.status === 'voided') why = new DomainError('already_voided');
    if (why !== null) return { ...item, values, taxes, ...verdict(why) };
    const own = seals.get(op.transactionId);
    return { ...item, values, taxes, state: own === undefined || own === op.seal ? 'ready' : 'conflict' };
  });
  return { items, options: map, missing, links };

  function judgeOption(op: Extract<ReviewOp, { op: 'option' }>): Partial<Judged> & Pick<Judged, 'state'> {
    const fresh = missing.get(op.optionId);
    const targetId = optionOf(op.optionId);
    const own = targetId === undefined ? undefined : ws.options.get(targetId);
    const fieldId = own?.field_id ?? fresh?.fieldId;
    const isContact = fieldId !== undefined && ws.fields.get(fieldId)?.role === 'contact';
    const keys = Object.keys(op.set) as Array<keyof OptionSheet>;
    // La ficha es solo de los contactos.
    if (fieldId === undefined || (!isContact && keys.some((k) => k !== 'label'))) return verdict(new DomainError('not_found'));
    const label = own?.label ?? fresh!.label;
    const contact = targetId === undefined ? undefined : sheets.get(targetId);
    const now: OptionSheet = contact === undefined ? { label, ...BLANK_SHEET } : sheetOf(contact);
    const differs = (a: Partial<OptionSheet>, b: Partial<OptionSheet>, k: keyof OptionSheet) => JSON.stringify(a[k]) !== JSON.stringify(b[k]);
    const changed = keys.filter((k) => differs(now, op.set, k));
    const patch: Partial<OptionSheet> = Object.fromEntries(changed.map((k) => [k, op.set[k]]));
    const item = {
      option: { id: op.optionId, fieldId, label, contact: isContact, isNew: own === undefined },
      sheet: { optionId: targetId ?? op.optionId, contact: isContact, patch },
      lines: keys.map((k) => ({ path: sheetPath(k), old: sheetValue(k, now[k]), new: sheetValue(k, op.set[k]) })),
    };
    if (changed.length === 0 && own !== undefined) return { ...item, state: 'already' };
    const why = whyNot(() => {
      const { label: name, ...card } = patch;
      const columns = isContact ? columnsOf(card, { acceptTaxId: true }) : {};
      if (name !== undefined && own?.deactivated_at === null) claimed.name(item.sheet.optionId, fieldId, name, isContact);
      if (columns.tax_id != null) claimed.taxId(item.sheet.optionId, columns.tax_id);
    });
    if (why !== null) return { ...item, ...verdict(why) };
    // No hay sello: choca lo que ya no dice lo que decía cuando el contador lo cambió.
    return { ...item, state: own !== undefined && changed.some((k) => differs(now, op.was, k)) ? 'conflict' : 'ready' };
  }
}

/** Solo lo que se enseña. */
export function proposalOf({ source: _source, legs: _legs, values: _values, taxes: _taxes, sheet: _sheet, ...p }: Judged): Proposal {
  return p;
}

/** Aplica dentro de la unidad de trabajo de quien llama y devuelve las líneas de su acción de historial. */
export async function applyJudged(ctx: UowCtx, ws: WorkspaceContext, judgement: Judgement, chosen: readonly Judged[]): Promise<AuditRecordInput['changes']> {
  const changes: AuditRecordInput['changes'] = [];
  const now = ctx.clock.now().toISOString();

  // Opciones nuevas, solo las que hacen falta, con el id que les puso el contador.
  const needed = new Map<Id, ReviewOption[]>();
  for (const id of new Set(chosen.flatMap((c) => [...Object.values(c.values).flatMap((v) => (v?.type === 'list' ? [v.optionId] : [])), ...(c.sheet === null ? [] : [c.sheet.optionId])]))) {
    const o = judgement.missing.get(id);
    if (o !== undefined) needed.set(o.fieldId, [...(needed.get(o.fieldId) ?? []), o]);
  }
  const renamed = new Map<Id, Id>();
  for (const [fieldId, options] of needed) {
    // Dos opciones del archivo con el mismo nombre son la misma.
    const byLabel = new Map<string, ReviewOption>();
    for (const o of options) {
      const key = normalizeSearch(o.label);
      const first = byLabel.get(key);
      if (first === undefined) byLabel.set(key, o);
      else renamed.set(o.id, first.id);
    }
    const create = [...byLabel.values()];
    const queue = create.map((o) => o.id);
    const records = await insertOptionsTx({ ...ctx, ids: { next: () => queue.shift() ?? ctx.ids.next() } }, fieldId, create.map((o) => ({ label: o.label, color: o.color, appliesTo: o.appliesTo })));
    for (const r of records) {
      ws.options.set(r.id, r);
      changes.push({ entityId: r.id, path: '*', new: { fieldId, label: r.label, color: r.color, appliesTo: r.applies_to } });
    }
    ctx.touch('field_options');
  }
  const settle = (v: FieldValue | null): FieldValue | null => (v?.type === 'list' && renamed.has(v.optionId) ? { type: 'list', optionId: renamed.get(v.optionId)! } : v);

  const voids = chosen.flatMap((c) => (c.source.op === 'void' ? voiding(c.legs) : []));
  const retaxed = chosen.flatMap((c) => (c.source.op === 'taxes' ? [retaxing(ws, c.legs[0]!, c.taxes)] : []));
  const effects = rulesFor(judgement.links, [...voids, ...retaxed], ws.closedThrough);
  const writes: FieldWrite[] = [];
  const steps: Array<{ sql: string; params: Array<string | number | null> }> = [];
  for (const c of chosen) {
    if (c.source.op === 'classify') {
      for (const { row, values } of c.legs) {
        for (const [fieldId, v] of Object.entries(c.values)) {
          const value = settle(v);
          const old = values[fieldId] ?? null;
          if (fieldValueEquals(old, value)) continue;
          writes.push({ id: row.id, fieldId, old, value });
          changes.push({ entityId: row.id, path: `field:${fieldId}`, old, new: value });
        }
      }
    } else if (c.source.op === 'note') {
      for (const { row } of c.legs) {
        const description = c.source.description ?? row.description;
        const notes = c.source.notes ?? row.notes;
        steps.push({ sql: 'UPDATE transactions SET description = ?, notes = ?, search_text = ?, updated_at = ? WHERE id = ?', params: [description, notes, buildSearchText(description, notes), now, row.id] });
        if (description !== row.description) changes.push({ entityId: row.id, path: 'description', old: row.description, new: description });
        if (notes !== row.notes) changes.push({ entityId: row.id, path: 'notes', old: row.notes, new: notes });
      }
    } else if (c.source.op === 'taxes') {
      const { row, taxes: old } = c.legs[0]!;
      const value = (x: TaxAmount | undefined) => (x === undefined ? null : { baseMinor: x.baseMinor, amountMinor: x.amountMinor });
      for (const taxId of [...new Set([...old, ...c.taxes].map((x) => x.taxId))].sort()) {
        const [was, next] = [old, c.taxes].map((list) => value(list.find((x) => x.taxId === taxId)));
        if (was?.baseMinor === next?.baseMinor && was?.amountMinor === next?.amountMinor) continue;
        steps.push({ sql: 'DELETE FROM transaction_taxes WHERE transaction_id = ? AND tax_id = ?', params: [row.id, taxId] });
        if (next != null) {
          steps.push({ sql: insertSql('transaction_taxes'), params: recordValues('transaction_taxes', { transaction_id: row.id, tax_id: taxId, base_minor: next.baseMinor, amount_minor: next.amountMinor }) as Array<string | number> });
        }
        changes.push({ entityId: row.id, path: `tax:${taxId}`, old: was ?? null, new: next ?? null });
      }
      steps.push({ sql: 'UPDATE transactions SET updated_at = ? WHERE id = ?', params: [now, row.id] });
      ctx.touch('transaction_taxes');
    } else if (c.source.op === 'void') {
      for (const { row } of c.legs) {
        steps.push({
          sql: "UPDATE transactions SET status = 'voided', void_reason = ?, voided_at = ?, voided_with_batch = 0, updated_at = ? WHERE id = ? AND status = 'active'",
          params: [c.source.reason, now, now, row.id],
        });
        changes.push({ entityId: row.id, path: 'status', old: 'active', new: 'voided' });
        if (c.source.reason !== null) changes.push({ entityId: row.id, path: 'void_reason', old: null, new: c.source.reason });
        // El pase de cuenta se hizo en la copia: aquí solo queda dicho así, y la guarda lo lee (movement-guard.ts).
        if (c.movedTo !== null) changes.push({ entityId: row.id, path: 'moved_to', new: c.movedTo }, { entityId: c.movedTo, path: 'moved_from', new: row.id });
      }
    }
  }
  if (writes.length > 0) {
    await writeValues(ctx, writes);
    await syncVoucherWrites(ctx, ws, writes);
  }
  for (let i = 0; i < steps.length; i += 500) await runSeries(ctx.tx, steps.slice(i, i + 500));
  if (steps.length > 0) ctx.touch('transactions');
  changes.push(...(await applyEffects(ctx, effects)));

  for (const c of chosen) {
    if (c.sheet === null || Object.keys(c.sheet.patch).length === 0) continue;
    const id = renamed.get(c.sheet.optionId) ?? c.sheet.optionId;
    const { label, ...card } = c.sheet.patch;
    if (c.sheet.contact) {
      const contact: Contact = (await loadSheets(ctx.tx, [id])).get(id)!;
      changes.push(...(await patchContact(ctx, contact, { ...card, ...(label === undefined ? {} : { name: label }) }, { acceptTaxId: true })));
    } else if (label !== undefined) {
      await ctx.tx.run('UPDATE field_options SET label = ?, updated_at = ? WHERE id = ?', [label, now, id]);
      ctx.touch('field_options');
      changes.push({ entityId: id, path: 'label', old: ws.options.get(id)!.label, new: label });
    }
  }

  const adds = chosen.flatMap((c) => (c.source.op === 'add' ? [{ op: c.source, values: c.values, taxes: c.taxes }] : []));
  if (adds.length > 0) {
    // Con el id que ya tienen en la copia del contador: así la siguiente devolución los reconoce. En una transferencia,
    // insertMovements pide primero el grupo y después los dos lados.
    const queue = adds.flatMap(({ op }) => (op.otherId === undefined ? [op.id] : [ctx.ids.next(), op.id, op.otherId]));
    const drafts = adds.map(({ op, values, taxes }) => ({
      ...op.draft,
      ...(taxes.length === 0 ? {} : { taxes }),
      values: Object.fromEntries(Object.entries(values).flatMap(([k, v]) => (v === null ? [] : [[k, settle(v)!]]))),
    }));
    const inserted = await insertMovements({ ...ctx, ids: { next: () => queue.shift() ?? ctx.ids.next() } }, ws, drafts);
    changes.push(...inserted.changes);
  }

  const journal = chosen.flatMap((c) => (c.source.op === 'journal' ? [c.source] : []));
  if (journal.length > 0) {
    const { chart } = await loadBooks(ctx.tx, ws.workspace.id);
    changes.push(...(await storeCatalog(ctx, chart)));
    let known = chart;
    for (const op of journal) {
      const match = matchLedger(known, op.lines);
      known = match.chart;
      for (const a of match.create) {
        const record = accountRecord(a, now);
        await ctx.tx.run(insertSql('ledger_accounts'), recordValues('ledger_accounts', record));
        changes.push({ entityId: a.id, path: '*', new: record });
        ctx.touch('ledger_accounts');
      }
      const copy = await insertEntry(ctx, ws.workspace.id, op.id, op.date, checkEntry(known, ws.closedThrough, { ...op, lines: match.lines }));
      // Su ruta es 'journal' y no '*': así verificar sabe que es un asiento (integrity/verify.ts).
      changes.push({ entityId: op.id, path: 'journal', new: copy });
    }
  }
  return changes;
}

/** Guarda las preguntas del contador: las nuevas entran, las que ya estaban solo pueden cerrarse o recibir respuesta. */
export async function applyQuestions(ctx: UowCtx, workspaceId: Id, questions: readonly ReviewQuestion[]): Promise<number> {
  if (questions.length === 0) return 0;
  const existing = new Map(
    (
      await ctx.tx.all<{ id: Id; w: Id; answer: string | null; closed_at: string | null }>(
        'SELECT q.id, q.workspace_id AS w, q.answer, q.closed_at FROM json_each(?) j CROSS JOIN questions q ON q.id = j.value',
        [JSON.stringify(questions.map((q) => q.id))],
      )
    ).map((q) => [q.id, q]),
  );
  let added = 0;
  for (const q of questions) {
    const own = existing.get(q.id);
    if (own === undefined) {
      await ctx.tx.run('INSERT INTO questions (id, workspace_id, text, asked_at, answer, answered_at, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
        q.id, workspaceId, q.text, q.askedAt, q.answer, q.answeredAt, q.closedAt,
      ]);
      await ctx.tx.run(
        `INSERT INTO question_items (question_id, transaction_id)
         SELECT ?, t.id FROM json_each(?) j CROSS JOIN transactions t ON t.id = j.value WHERE t.workspace_id = ?`,
        [q.id, JSON.stringify(q.transactionIds), workspaceId],
      );
      added += 1;
    } else if (own.w === workspaceId) {
      const answers = own.answer === null && q.answer !== null;
      if (!answers && (own.closed_at !== null || q.closedAt === null)) continue;
      await ctx.tx.run('UPDATE questions SET answer = COALESCE(answer, ?), answered_at = COALESCE(answered_at, ?), closed_at = COALESCE(closed_at, ?) WHERE id = ?', [
        q.answer, q.answeredAt, q.closedAt, q.id,
      ]);
    }
  }
  ctx.touch('questions', 'question_items');
  return added;
}
