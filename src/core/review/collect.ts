// Qué cambió el contador en su copia desde un punto de la cadena, dicho como propuestas. Sale del historial y del
// estado actual: lo que fue y volvió no es un cambio.
import type { SqlExecutor, SqlValue } from '../ports';
import { groupFieldValues, selectColumns, type FieldValueRecord, type QuestionRecord, type TransactionRecord, type TransactionTaxRecord } from '../sql/rows';
import { sameTaxes } from '../tax-math';
import type { AppliesTo, Contact, FieldValue, Id, TaxAmount, TaxIdKind } from '../types';
import { loadBooks } from '../books/context';
import { readJournal } from '../books/facts';
import { CONTACT_COLUMNS, CONTACT_TABLES, toContact, type ContactRow } from '../services/contact-store';
import { linksOf } from '../services/movement-guard';
import { fieldValueEquals, type WorkspaceContext } from '../services/validation';
import {
  BLANK_SHEET, movementRef, SHEET_KEYS, sheetPath, sheetValue,
  type ChainPoint, type NotReturned, type OptionSheet, type Proposal, type ProposalLine, type ProposalValue, type ReviewOp, type ReviewOption, type ReviewQuestion, type ReviewTax,
} from './types';

export interface Collected {
  ops: ReviewOp[];
  /** Una por propuesta: qué decía el libro que llegó y qué se propone. */
  proposals: Proposal[];
  options: ReviewOption[];
  taxes: ReviewTax[];
  questions: ReviewQuestion[];
  left: NotReturned[];
}

/** Acciones que son del equipo del contador o que ya viajan de otra forma: no se echan de menos en la devolución. */
const NOT_BOOK = new Set(['transaction', 'transfer', 'batch', 'option', 'question', 'closing', 'view', 'code', 'report', 'review', 'workspace', 'settings', 'signal', 'journal_entry', 'split']);

/** Valor de una línea del historial: un objeto, o solo el id de la opción si fue una fusión. */
const historyValue = (json: string | null): FieldValue | null => {
  const v = json === null ? null : (JSON.parse(json) as FieldValue | string | null);
  return typeof v === 'string' ? { type: 'list', optionId: v } : v;
};
const historyTax = (json: string | null, taxId: Id): TaxAmount | null => {
  const v = json === null ? null : (JSON.parse(json) as Omit<TaxAmount, 'taxId'> | null);
  return v === null ? null : { taxId, baseMinor: v.baseMinor, amountMinor: v.amountMinor };
};
export const taxValue = (x: TaxAmount | null | undefined): ProposalValue => (x == null ? null : { type: 'tax', baseMinor: x.baseMinor, amountMinor: x.amountMinor });

/** De la columna del historial al dato de la ficha. El documento son dos columnas y un solo dato. */
const SHEET_OF_COLUMN: Record<string, keyof OptionSheet> = {
  label: 'label', 'contact:kind': 'kind', 'contact:legal_name': 'legalName', 'contact:tax_id': 'taxId', 'contact:tax_id_kind': 'taxId', 'contact:phone': 'phone', 'contact:email': 'email',
  'contact:address': 'address', 'contact:notes': 'notes', 'contact:credit_days': 'creditDays', 'contact:credit_limit_minor': 'creditLimitMinor',
};
export const sheetOf = (c: Contact): OptionSheet => ({
  label: c.name, kind: c.kind, legalName: c.legalName, taxId: c.taxId, phone: c.phone, email: c.email, address: c.address, notes: c.notes, creditDays: c.creditDays, creditLimitMinor: c.creditLimitMinor,
});
/** Las fichas de esas opciones. Las que no son contactos no salen. */
export async function loadSheets(tx: SqlExecutor, ids: readonly Id[]): Promise<Map<Id, Contact>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.all<ContactRow>(`SELECT ${CONTACT_COLUMNS} FROM ${CONTACT_TABLES} WHERE o.id IN (SELECT value FROM json_each(?))`, [JSON.stringify(ids)]);
  return new Map(rows.map((r) => [r.id, toContact(r)]));
}

const historyText = (json: string | null): string | null => (json === null ? null : (JSON.parse(json) as string | null));

export async function readQuestions(tx: SqlExecutor, where: string, params: Record<string, SqlValue>): Promise<ReviewQuestion[]> {
  const rows = await tx.all<QuestionRecord & { items: string }>(
    `SELECT ${selectColumns('questions', 'q')},
       (SELECT json_group_array(i.transaction_id) FROM question_items i WHERE i.question_id = q.id) AS items
     FROM questions q WHERE ${where} ORDER BY q.asked_at, q.id`,
    params,
  );
  return rows.map((q) => ({
    id: q.id, text: q.text, askedAt: q.asked_at, answer: q.answer, answeredAt: q.answered_at, closedAt: q.closed_at,
    transactionIds: (JSON.parse(q.items) as string[]).sort(),
  }));
}

/** `base`: lo último del cliente que hay en la copia. `since`: desde dónde contar (después de lo que ya aceptó). */
export async function collectChanges(tx: SqlExecutor, ws: WorkspaceContext, base: ChainPoint, since: number = base.pos): Promise<Collected> {
  const scope = ws.workspace.id;
  const at = { ws: scope, since };
  const touched = (
    await tx.all<{ id: Id }>(
      `SELECT DISTINCT s.transaction_id AS id FROM audit_chain c JOIN audit_seals s ON s.action_id = c.action_id
       WHERE c.scope = :ws AND c.pos > :since ORDER BY 1`,
      at,
    )
  ).map((r) => r.id);
  const ids = JSON.stringify(touched);
  const rows = await tx.all<TransactionRecord>(
    `SELECT ${selectColumns('transactions', 't')} FROM json_each(?) j CROSS JOIN transactions t ON t.id = j.value ORDER BY t.id`, [ids]);
  const values = groupFieldValues(
    await tx.all<FieldValueRecord>(
      `SELECT ${selectColumns('transaction_field_values', 'v')} FROM json_each(?) j CROSS JOIN transaction_field_values v ON v.transaction_id = j.value`, [ids]),
  );
  const taxes = new Map<Id, TaxAmount[]>();
  for (const x of await tx.all<TransactionTaxRecord>(
    `SELECT ${selectColumns('transaction_taxes', 'x')} FROM json_each(?) j CROSS JOIN transaction_taxes x ON x.transaction_id = j.value ORDER BY x.transaction_id, x.tax_id`, [ids],
  )) {
    taxes.set(x.transaction_id, [...(taxes.get(x.transaction_id) ?? []), { taxId: x.tax_id, baseMinor: Number(x.base_minor), amountMinor: Number(x.amount_minor) }]);
  }
  // Sello del cliente: el último hasta la base. Un alta suya no tiene: vale el primero de la copia.
  const seals = new Map<Id, { seal: string; pos: number }>();
  for (const s of await tx.all<{ id: Id; hash: string; pos: number }>(
    `SELECT s.transaction_id AS id, s.hash, c.pos FROM json_each(:ids) j CROSS JOIN audit_seals s ON s.transaction_id = j.value
     JOIN audit_chain c ON c.action_id = s.action_id WHERE c.scope = :ws ORDER BY c.pos`,
    { ids, ws: scope },
  )) {
    if (Number(s.pos) <= base.pos || !seals.has(s.id)) seals.set(s.id, { seal: s.hash, pos: Number(s.pos) });
  }
  // Valor de antes de cada cosa que cambió: el de la primera línea que la toca.
  const before = new Map<Id, Map<string, string | null>>();
  for (const l of await tx.all<{ entity_id: Id; path: string; old_value: string | null }>(
    `SELECT l.entity_id, l.path, l.old_value FROM audit_chain c JOIN audit_log_changes l ON l.action_id = c.action_id
     WHERE c.scope = :ws AND c.pos > :since AND l.entity_id IN (SELECT value FROM json_each(:ids)) ORDER BY c.pos, l.ord`,
    { ...at, ids },
  )) {
    const paths = before.get(l.entity_id) ?? new Map<string, string | null>();
    before.set(l.entity_id, paths);
    if (!paths.has(l.path)) paths.set(l.path, l.old_value);
  }
  const newAccounts = new Set(
    (
      await tx.all<{ id: Id }>(
        `SELECT a.entity_id AS id FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
         WHERE c.scope = :ws AND c.pos > :base AND a.entity_type = 'account' AND a.action = 'create'`,
        { ws: scope, base: base.pos },
      )
    ).map((r) => r.id),
  );

  const divided = await dividedGroups();

  const ops: ReviewOp[] = [];
  const proposals: Proposal[] = [];
  const propose = (op: ReviewOp, t: TransactionRecord, lines: ProposalLine[], toAccountId: Id | null = null) => {
    proposals.push({
      index: ops.length, op: op.op, state: 'ready', reason: null, details: null, toAccountId, lines, option: null, entry: null,
      movement: movementRef(t),
    });
    ops.push(op);
  };
  const left = new Map<string, NotReturned>();
  const leave = (what: string, transactionId?: Id, count = 1) => {
    const item = left.get(what) ?? { what, count: 0, transactionIds: [] };
    left.set(what, item);
    item.count += count;
    if (transactionId !== undefined) item.transactionIds.push(transactionId);
  };
  const usedOptions = new Set<Id>();
  const usedTaxes = new Set<Id>();
  const told = new Set<Id>();
  const taxLine = (taxId: Id, old: TaxAmount | null | undefined, now: TaxAmount | null | undefined): ProposalLine => {
    usedTaxes.add(taxId);
    return { path: `tax:${taxId}`, name: ws.taxes.get(taxId)?.name ?? '', old: taxValue(old), new: taxValue(now) };
  };
  const byGroup = new Map(rows.filter((r) => r.transfer_group_id !== null && r.direction === 'in').map((r) => [r.transfer_group_id!, r]));

  for (const t of rows) {
    // De una transferencia habla su lado de salida.
    if (t.transfer_group_id !== null && t.direction === 'in') continue;
    const group = divided.get(t.id);
    if (group !== undefined) {
      if (!told.has(group)) leave('split', t.id);
      told.add(group);
      continue;
    }
    const current = values.get(t.id) ?? {};
    const ownTaxes = taxes.get(t.id) ?? [];
    const seal = seals.get(t.id)!;
    if (seal.pos > base.pos && seal.pos > since) {
      if (t.status !== 'active') continue; // lo anotó y lo anuló: no pasó nada
      const other = t.transfer_group_id === null ? undefined : byGroup.get(t.transfer_group_id);
      if (t.kind === 'opening') {
        leave('opening', t.id);
        continue;
      }
      if (newAccounts.has(t.account_id) || (other !== undefined && newAccounts.has(other.account_id))) {
        leave('new_account', t.id);
        continue;
      }
      const common = { amountMinor: Number(t.amount_minor), date: t.date, description: t.description, notes: t.notes, values: current };
      propose(
        other === undefined
          ? { op: 'add', id: t.id, draft: { accountId: t.account_id, kind: t.kind as 'income' | 'expense', ...common, ...(ownTaxes.length === 0 ? {} : { taxes: ownTaxes }) } }
          : { op: 'add', id: t.id, otherId: other.id, draft: { fromAccountId: t.account_id, toAccountId: other.account_id, ...common } },
        t,
        [...Object.entries(current).map(([k, v]): ProposalLine => ({ path: `field:${k}`, old: null, new: v })), ...ownTaxes.map((x) => taxLine(x.taxId, null, x))],
        other?.account_id ?? null,
      );
      for (const v of Object.values(current)) if (v.type === 'list') usedOptions.add(v.optionId);
      continue;
    }
    const paths = before.get(t.id) ?? new Map<string, string | null>();
    const was = (path: string, now: string): string | null => (paths.has(path) ? historyText(paths.get(path)!) : now);
    const target = { transactionId: t.id, seal: seal.seal };
    if (was('status', t.status) !== t.status) {
      // Anulado: lo demás que se le cambiara ya no importa.
      if (t.status === 'voided') {
        const movedTo = (await linksOf(tx, [t.id])).get(t.id)?.moved?.live?.transactionId;
        propose({ op: 'void', ...target, reason: t.void_reason, ...(movedTo === undefined ? {} : { movedTo }) }, t, [
          { path: 'status', old: 'active', new: 'voided' },
          ...(t.void_reason === null ? [] : [{ path: 'void_reason', old: null, new: t.void_reason }]),
        ]);
        continue;
      }
      leave('restore', t.id);
    }
    const resized = paths.has('amount_minor') && Number(JSON.parse(paths.get('amount_minor')!)) !== Number(t.amount_minor);
    const turned = was('kind', t.kind) !== t.kind;
    if (resized) leave('amount', t.id);
    if (was('date', t.date) !== t.date) leave('date', t.id);
    if (turned) leave('kind', t.id);
    const changed: Record<Id, FieldValue | null> = {};
    const fieldLines: ProposalLine[] = [];
    for (const [path, old] of paths) {
      if (!path.startsWith('field:')) continue;
      const fieldId = path.slice('field:'.length);
      const now = current[fieldId] ?? null;
      if (fieldValueEquals(historyValue(old), now)) continue;
      changed[fieldId] = now;
      fieldLines.push({ path, old: historyValue(old), new: now });
      if (now?.type === 'list') usedOptions.add(now.optionId);
    }
    if (fieldLines.length > 0) propose({ op: 'classify', ...target, values: changed }, t, fieldLines);
    const texts = (['description', 'notes'] as const).filter((k) => was(k, t[k]) !== t[k]);
    if (texts.length > 0) {
      propose({ op: 'note', ...target, ...Object.fromEntries(texts.map((k) => [k, t[k]])) }, t, texts.map((k) => ({ path: k, old: was(k, t[k]), new: t[k] })));
    }
    const oldTaxes = ownTaxes.filter((x) => !paths.has(`tax:${x.taxId}`));
    for (const [path, old] of paths) {
      const x = path.startsWith('tax:') ? historyTax(old, path.slice('tax:'.length)) : null;
      if (x !== null) oldTaxes.push(x);
    }
    if (!sameTaxes(oldTaxes, ownTaxes)) {
      const taxIds = [...new Set([...oldTaxes, ...ownTaxes].map((x) => x.taxId))].sort();
      const of = (list: readonly TaxAmount[], id: Id) => list.find((x) => x.taxId === id);
      // Van con el monto que tiene la copia: si ese no viaja, ellos tampoco. Los que solo siguieron al monto ya están dichos.
      if (resized || turned) {
        if (taxIds.some((id) => (of(oldTaxes, id) === undefined) !== (of(ownTaxes, id) === undefined))) leave('taxes', t.id);
      } else {
        const changed = taxIds.filter((id) => JSON.stringify(taxValue(of(oldTaxes, id))) !== JSON.stringify(taxValue(of(ownTaxes, id))));
        propose({ op: 'taxes', ...target, taxes: ownTaxes }, t, changed.map((id) => taxLine(id, of(oldTaxes, id), of(ownTaxes, id))));
        for (const x of ownTaxes) usedTaxes.add(x.taxId);
      }
    }
  }

  await collectOptions();

  // Asientos de ajuste: los que anotó y siguen en pie. Anular uno del cliente no viaja.
  const entries = await tx.all<{ id: Id; path: string }>(
    `SELECT DISTINCT l.entity_id AS id, l.path FROM audit_chain c JOIN audit_log a ON a.id = c.action_id JOIN audit_log_changes l ON l.action_id = a.id
     WHERE c.scope = :ws AND c.pos > :since AND ((a.entity_type = 'journal_entry' AND l.path IN ('*', 'voided')) OR (a.entity_type = 'review' AND l.path = 'journal'))`,
    at,
  );
  if (entries.length > 0) {
    const mine = new Set(entries.filter((e) => e.path !== 'voided').map((e) => e.id));
    for (const e of entries) if (e.path === 'voided' && !mine.has(e.id)) leave('journal_void');
    const { chart } = await loadBooks(tx, scope);
    for (const j of await readJournal(tx, 'j.id IN (SELECT value FROM json_each(?)) AND j.voided_at IS NULL ORDER BY j.date, j.number', [JSON.stringify([...mine])])) {
      const lines = j.lines.map((l) => {
        const { code, name, class: cls } = chart.byId.get(l.ledgerAccountId)!;
        return { ledgerAccountId: l.ledgerAccountId, code, name, class: cls, debitMinor: l.debitMinor, creditMinor: l.creditMinor, note: l.note };
      });
      const { id, date, memo, totalMinor } = j;
      proposals.push({ index: ops.length, op: 'journal', state: 'ready', reason: null, details: null, movement: null, toAccountId: null, lines: [], option: null, entry: { id, date, memo, totalMinor, lines } });
      ops.push({ op: 'journal', id, date, memo, lines });
    }
  }

  for (const r of await tx.all<{ entity_type: string; n: number }>(
    `SELECT a.entity_type, COUNT(DISTINCT COALESCE(a.entity_id, a.id)) AS n FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
     WHERE c.scope = :ws AND c.pos > :since GROUP BY a.entity_type ORDER BY a.entity_type`,
    at,
  )) {
    if (!NOT_BOOK.has(r.entity_type)) leave(r.entity_type, undefined, Number(r.n));
  }

  const options = [...usedOptions].flatMap((id): ReviewOption[] => {
    const o = ws.options.get(id);
    return o === undefined ? [] : [{ id, fieldId: o.field_id, label: o.label, color: o.color, appliesTo: o.applies_to as AppliesTo }];
  });
  const taxList = [...usedTaxes].flatMap((id): ReviewTax[] => {
    const x = ws.taxes.get(id);
    return x === undefined ? [] : [{ id, key: x.key, name: x.name, kind: x.kind, rateBp: x.rateBp }];
  });
  const questions = await readQuestions(
    tx,
    `q.workspace_id = :ws AND q.id IN (SELECT l.entity_id FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
       JOIN audit_log_changes l ON l.action_id = a.id WHERE c.scope = :ws AND c.pos > :since AND a.entity_type = 'question')`,
    at,
  );
  return { ops, proposals, options, taxes: taxList, questions, left: [...left.values()] };

  /**
   * Partes de una compra del cliente que se repartió de nuevo en la copia, con su grupo. Los montos no viajan: mandar
   * sola la parte nueva sumaría dinero, y anular sola la que se juntó lo quitaría. La compra que ya nació dividida en
   * la copia va entera, como altas; la que se dividió y se volvió a juntar no cambió.
   */
  async function dividedGroups(): Promise<Map<Id, Id>> {
    const splits = await tx.all<{ id: Id; pos: number }>(
      `SELECT a.entity_id AS id, MAX(c.pos) AS pos FROM audit_chain c JOIN audit_log a ON a.id = c.action_id
       WHERE c.scope = :ws AND c.pos > :base AND a.entity_type = 'split' GROUP BY a.entity_id`,
      { ws: scope, base: base.pos },
    );
    const out = new Map<Id, Id>();
    if (splits.length === 0) return out;
    const parts = new Map<Id, Array<{ id: Id; born: number; status: string; amount: number }>>();
    for (const p of await tx.all<{ group_id: Id; id: Id; born: number | null; status: string; amount: number }>(
      `SELECT g.group_id, t.id, t.status, t.amount_minor AS amount,
         (SELECT MIN(c.pos) FROM audit_seals s JOIN audit_chain c ON c.action_id = s.action_id WHERE s.transaction_id = t.id) AS born
       FROM json_each(?) j CROSS JOIN transaction_groups g ON g.group_id = j.value JOIN transactions t ON t.id = g.transaction_id`,
      [JSON.stringify(splits.map((s) => s.id))],
    )) {
      parts.set(p.group_id, [...(parts.get(p.group_id) ?? []), { id: p.id, born: Number(p.born ?? 0), status: p.status, amount: Number(p.amount) }]);
    }
    for (const s of splits) {
      const own = parts.get(s.id) ?? [];
      // Lo que el cliente ya tenía cuando se repartió: lo de su libro y lo que aceptó antes.
      const known = (p: { born: number }) => p.born <= base.pos || (p.born <= since && Number(s.pos) > since);
      if (!own.some(known)) continue;
      const same = own.every((p) => {
        if (!known(p)) return p.status !== 'active';
        const old = before.get(p.id);
        return (!old?.has('amount_minor') || Number(JSON.parse(old.get('amount_minor')!)) === p.amount) && (!old?.has('status') || historyText(old.get('status')!) === p.status);
      });
      if (!same) for (const p of own) out.set(p.id, s.id);
    }
    return out;
  }

  /** Nombres y fichas: van aparte de los movimientos, porque cambian en todos los que los usan. */
  async function collectOptions(): Promise<void> {
    const touched = new Map<Id, Map<string, string | null>>();
    for (const l of await tx.all<{ entity_id: Id; path: string; old_value: string | null }>(
      `SELECT l.entity_id, l.path, l.old_value FROM audit_chain c JOIN audit_log a ON a.id = c.action_id JOIN audit_log_changes l ON l.action_id = c.action_id
       WHERE c.scope = :ws AND c.pos > :since AND a.entity_type <> 'tax'
         AND (l.path IN ('*', 'label', 'active', 'color', 'appliesTo', 'merged_into_id') OR l.path LIKE 'contact:%')
         AND (a.entity_type = 'option' AND l.entity_id = a.entity_id OR l.entity_id IN (SELECT o.id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = :ws))
       ORDER BY c.pos, l.ord`,
      at,
    )) {
      const paths = touched.get(l.entity_id) ?? new Map<string, string | null>();
      touched.set(l.entity_id, paths);
      if (!paths.has(l.path)) paths.set(l.path, l.old_value);
    }
    const sheets = await loadSheets(tx, [...touched.keys()]);
    for (const [id, paths] of touched) {
      const o = ws.options.get(id);
      // La primera línea '*' sin nada antes es su alta; con algo antes, que se borró.
      const isNew = paths.has('*') && historyText(paths.get('*')!) === null;
      if (o === undefined) {
        if (!isNew) leave('option');
        continue;
      }
      const contact = sheets.get(id);
      const now: OptionSheet = contact === undefined ? { label: o.label, ...BLANK_SHEET } : sheetOf(contact);
      const was: OptionSheet = isNew ? { label: o.label, ...BLANK_SHEET } : { ...now };
      if (!isNew) {
        const before = (path: string, value: unknown): unknown => (paths.has(path) ? (paths.get(path) === null ? null : JSON.parse(paths.get(path)!)) : value);
        for (const [path, key] of Object.entries(SHEET_OF_COLUMN)) {
          if (paths.has(path) && key !== 'taxId') Object.assign(was, { [key]: before(path, null) });
        }
        const value = before('contact:tax_id', now.taxId?.value ?? null) as string | null;
        was.taxId = value === null ? null : { kind: before('contact:tax_id_kind', now.taxId?.kind ?? 'rnc') as TaxIdKind, value };
      }
      const keys = o.merged_into_id !== null ? [] : SHEET_KEYS.filter((k) => JSON.stringify(was[k]) !== JSON.stringify(now[k]));
      if (keys.length > 0) {
        const pick = (from: OptionSheet): Partial<OptionSheet> => Object.fromEntries(keys.map((k) => [k, from[k]]));
        proposals.push({
          index: ops.length, op: 'option', state: 'ready', reason: null, details: null, movement: null, toAccountId: null, entry: null,
          option: { id, fieldId: o.field_id, label: was.label, contact: contact !== undefined, isNew },
          lines: keys.map((k) => ({ path: sheetPath(k), old: sheetValue(k, was[k]), new: sheetValue(k, now[k]) })),
        });
        ops.push({ op: 'option', optionId: id, set: pick(now), was: pick(was) });
        usedOptions.add(id);
      }
      const other = ['color', 'appliesTo', 'merged_into_id', 'active'].some((path) => {
        if (!paths.has(path)) return false;
        const value = { color: o.color, appliesTo: o.applies_to, merged_into_id: o.merged_into_id, active: o.deactivated_at === null }[path];
        return JSON.stringify(value) !== (paths.get(path) ?? 'null');
      });
      if (isNew ? !usedOptions.has(id) : other) leave('option');
    }
    const photos = await tx.get<{ n: number }>(
      `SELECT COUNT(DISTINCT l.path) AS n FROM audit_chain c JOIN audit_log_changes l ON l.action_id = c.action_id WHERE c.scope = :ws AND c.pos > :since AND l.path LIKE 'attachment:%'`, at);
    if (Number(photos?.n ?? 0) > 0) leave('attachment', undefined, Number(photos!.n));
  }
}

