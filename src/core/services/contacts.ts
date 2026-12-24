// Contactos (ARCHITECTURE.md 3.14): las personas y negocios con los que se mueve dinero.
//
// - Un contacto ES una opción del campo con papel `contact`: el que se elige al anotar. Aquí se le cuelga la ficha (RNC o
//   cédula, teléfono, días y tope de crédito) y se junta lo suyo. Quien nunca tuvo ficha también sale.
// - Lo que te debe y lo que le debes no se suma aquí: sale del reparto de sus deudas abiertas, como en las facturas, y
//   da lo mismo que `debts.totals`.
// - Juntar dos fichas y desactivar una es cosa del campo (fields.ts): `mergeOptions(otra, esta)`, `deactivateOption`.
import { DomainError } from '../errors';
import { closedThrough } from '../integrity/period';
import { buildStatement, matchesContact, possibleDuplicates, type DuplicateReason, type ContactStatementData, type StatementLedger } from '../contacts';
import { checkTaxId, guessTaxId, normalizeTaxId, type TaxIdValue } from '../fiscal/tax-id';
import { Money } from '../money';
import { HABIT_MONTHS, habitsOf, outlookOf, type ContactHabits, type HabitEvent, type NextInstallment, type OpenCharge, type PaidCharge, type PeopleOutlook } from '../people';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, toCurrency, type ContactRecord } from '../sql/rows';
import { normalizeSearch } from '../text';
import type { Contact, ContactKind, Currency, DebtSide, Id, IsoDate, Minor, Mutation, Schedule, TransactionRow, TxFilter } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { CONTACT_COLUMNS, CONTACT_TABLES, loadContact, sameContactSql, toContact, type ContactRow } from './contact-store';
import { duesOf, loadDebtStatus, loadLedgers, type DebtLedger, type DebtStatus } from './debt-store';
import { booksOf } from './debts';
import { insertFieldTx, insertOptionsTx, labelKey } from './fields';
import { listInvoices, loadIssuer, type InvoicePage, type Issuer } from './invoices';
import { splitOptionLinks } from './option-links';
import type { QueriesService } from './queries';
import { loadOccurrences, loadSchedules, localDay, nextOpen, rowsOf } from './schedule-store';
import { assertDate, assertMaxLength, loadWorkspaceContext, MAX_DESCRIPTION_LENGTH, MAX_LABEL_LENGTH, MAX_NOTES_LENGTH } from './validation';
import { requireWorkspace } from './workspaces';

export const MAX_CREDIT_DAYS = 3_650;

/** Como se llama el campo que nace con el primer contacto, si la plantilla no lo trajo. */
const CONTACT_FIELD = { key: 'contacto', label: 'Persona' } as const;

export interface ContactPatch {
  name?: string;
  kind?: ContactKind;
  /** Razón social, si no es como lo llamas. */
  legalName?: string;
  /** Como texto se reconoce solo: 9 dígitos son un RNC y 11, una cédula. null: sin documento. */
  taxId?: string | TaxIdValue | null;
  phone?: string;
  email?: string;
  address?: string;
  notes?: string;
  /** Días para pagar. De aquí sale el vencimiento de sus facturas. null: sin plazo. */
  creditDays?: number | null;
  /** Hasta cuánto se le deja deber. Avisa, no impide. null: sin tope. */
  creditLimitMinor?: Minor | null;
}
export interface ContactOptions {
  /** Guarda un RNC o cédula cuyo último dígito no cuadra: los hay reales. El largo sí tiene que ser el suyo. */
  acceptTaxId?: boolean;
}

/** Lo que falta entre los dos, de las deudas abiertas. */
export interface ContactBalance {
  /** «Te debe». */
  owedMinor: Minor;
  /** «Le debes». */
  oweMinor: Minor;
  /** Lo que te pagó de más, y lo que le pagaste de más. */
  owedCreditMinor: Minor;
  oweCreditMinor: Minor;
  /** De lo que falta, lo que ya venció. */
  owedOverdueMinor: Minor;
  oweOverdueMinor: Minor;
  /** La fecha más vieja de lo que falta. Pasada: está atrasado. */
  nextDueDate: IsoDate | null;
}
export interface ContactSummary extends Contact, ContactBalance {
  /** La última vez que se anotó algo con él, sin contar lo que tenga fecha por venir. */
  lastDate: IsoDate | null;
  movementCount: number;
  /** Lo que entró de él y lo que salió hacia él este año, en dinero y hasta hoy: lo fechado después aún no ha pasado (I-1). */
  yearInMinor: Minor;
  yearOutMinor: Minor;
  /** Solo al buscar: el nombre de antes (de una ficha que se juntó con esta) por el que apareció. */
  formerName?: string;
}
export interface ContactFilter {
  /** Nombre, razón social, RNC o cédula, o teléfono; también el nombre de una ficha juntada con esta. Sin acentos ni guiones. */
  text?: string;
  /** 'customer' y 'supplier' traen también a quien es las dos cosas. */
  kind?: ContactKind;
  /** Solo con quien falta algo de ese lado. */
  side?: DebtSide;
  includeInactive?: boolean;
}
export interface ContactList {
  /** Primero lo vencido, después lo que falta de más a menos, y al final sin deuda, por la última vez. */
  items: ContactSummary[];
  /** «Te deben» y «Debes» de todo el espacio, sin importar el filtro: lo mismo que `debts.totals`. */
  totals: ContactBalance;
  /** La parte de `totals` de las deudas sin contacto. */
  unnamed: ContactBalance;
}
export interface ContactDetail extends ContactSummary {
  /** Abiertas primero. */
  debts: DebtStatus[];
  /** De cada lado, la libreta a la que irá lo próximo que se le fíe (`debts.chargeContact`). null: se abrirá una. */
  chargeTo: Record<DebtSide, Id | null>;
  invoices: InvoicePage;
  /** Fijos en marcha con él o que pagan sus deudas. */
  /** Sus fijos, con la próxima fecha que falta por resolver. */
  schedules: Array<Schedule & { nextDate: IsoDate | null }>;
  /** Los últimos, y el filtro para verlos todos en Movimientos. */
  movements: { filter: TxFilter; latest: TransactionRow[] };
}
/** El estado de cuenta, sin forma: lo pintan la vista y el papel. Como texto, `statementText`. */
export interface ContactStatement extends ContactStatementData {
  contact: Contact;
  issuer: Issuer;
  currency: Currency;
}
export interface DuplicatePair {
  reason: DuplicateReason;
  /** La que más se usa. Para juntarlas: `fields.mergeOptions(drop.id, keep.id)`. */
  keep: ContactSummary;
  drop: ContactSummary;
}

export interface ContactsService {
  list(workspaceId: Id, filter?: ContactFilter): Promise<ContactList>;
  /** Todo lo suyo. Con el id de una ficha que se fundió en otra, la otra. */
  get(id: Id): Promise<ContactDetail>;
  /**
   * Cargos, abonos y lo que quedaba después de cada uno. Sin `from`, desde la última vez que la cuenta estuvo en cero;
   * con `from: null`, desde el principio. Sin `side`, el lado que tenga cuenta.
   */
  statement(id: Id, opts?: { side?: DebtSide; from?: IsoDate | null; to?: IsoDate }): Promise<ContactStatement>;
  /** Qué falta, cuándo y de quién, de los dos lados. Suma lo mismo que `list().totals`. */
  outlook(workspaceId: Id): Promise<PeopleOutlook>;
  /** Su costumbre: cada cuánto paga, lo que suele llevar y lo que ha comprado este año. */
  habits(id: Id): Promise<ContactHabits>;
  /** Pares que pueden ser el mismo. */
  duplicates(workspaceId: Id): Promise<DuplicatePair[]>;
  /**
   * Deshace haberla juntado con otra (`fields.mergeOptions`): vuelve a la lista con sus movimientos, sus deudas y sus
   * datos. Lo que se cambió después se respeta.
   */
  unmerge(id: Id): Promise<Mutation<Contact>>;
  /** Con el nombre basta. Si el espacio no tiene dónde anotar personas, crea el campo en el mismo paso. */
  create(input: ContactPatch & { workspaceId: Id; name: string }, opts?: ContactOptions): Promise<Mutation<Contact>>;
  update(id: Id, patch: ContactPatch, opts?: ContactOptions): Promise<Mutation<Contact>>;
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

const noBalance = (): ContactBalance => ({ owedMinor: 0, oweMinor: 0, owedCreditMinor: 0, oweCreditMinor: 0, owedOverdueMinor: 0, oweOverdueMinor: 0, nextDueDate: null });

function addLedger(sum: ContactBalance, l: DebtLedger, today: IsoDate): void {
  const [due, credit, overdue] = l.side === 'owed' ? (['owedMinor', 'owedCreditMinor', 'owedOverdueMinor'] as const) : (['oweMinor', 'oweCreditMinor', 'oweOverdueMinor'] as const);
  const own = duesOf(l, today);
  sum[credit] = Money.add(sum[credit], l.settlement.creditMinor);
  sum[due] = Money.add(sum[due], own.pendingMinor);
  sum[overdue] = Money.add(sum[overdue], own.overdueMinor);
  if (own.nextDueDate !== null && (sum.nextDueDate === null || own.nextDueDate < sum.nextDueDate)) sum.nextDueDate = own.nextDueDate;
}

type SummaryRow = ContactRow & { last_date: IsoDate | null; movements: number; year_in: number; year_out: number };

/** Las personas de un espacio con lo suyo, en una consulta, y sus deudas abiertas en otra. */
async function loadSummaries(tx: SqlExecutor, workspaceId: Id, today: IsoDate, open?: ReadonlyMap<Id, DebtLedger>): Promise<ContactList> {
  const rows = await tx.all<SummaryRow>(
    `WITH who AS (SELECT o.id, COALESCE(o.merged_into_id, o.id) AS contact FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = :ws AND f.role = 'contact'),
       moved AS (
         SELECT w.contact, MAX(CASE WHEN t.date <= :today THEN t.date END) AS last, COUNT(*) AS n,
           SUM(CASE WHEN t.kind = 'income' AND t.date BETWEEN :year AND :today THEN t.amount_minor ELSE 0 END) AS year_in,
           SUM(CASE WHEN t.kind = 'expense' AND t.date BETWEEN :year AND :today THEN t.amount_minor ELSE 0 END) AS year_out
         FROM who w CROSS JOIN transaction_field_values v ON v.value_option_id = w.id CROSS JOIN transactions t ON t.id = v.transaction_id
         WHERE t.status = 'active' GROUP BY w.contact),
       noted AS (
         SELECT w.contact, MAX(e.date) AS last FROM who w JOIN debts d ON d.contact_option_id = w.id JOIN debt_entries e ON e.debt_id = d.id
         WHERE e.transaction_id IS NULL AND e.voided_at IS NULL AND e.date <= :today GROUP BY w.contact)
     SELECT ${CONTACT_COLUMNS}, NULLIF(MAX(COALESCE(m.last, ''), COALESCE(n.last, '')), '') AS last_date, COALESCE(m.n, 0) AS movements, COALESCE(m.year_in, 0) AS year_in, COALESCE(m.year_out, 0) AS year_out
     FROM ${CONTACT_TABLES} LEFT JOIN moved m ON m.contact = o.id LEFT JOIN noted n ON n.contact = o.id
     WHERE f.workspace_id = :ws AND o.merged_into_id IS NULL`,
    { ws: workspaceId, today, year: `${today.slice(0, 4)}-01-01` },
  );
  const balances = new Map<Id, ContactBalance>();
  const totals = noBalance();
  const unnamed = noBalance();
  for (const l of (open ?? await loadLedgers(tx, { workspaceId }, { open: true })).values()) {
    const own = l.contactId === null ? unnamed : (balances.get(l.contactId) ?? noBalance());
    if (l.contactId !== null) balances.set(l.contactId, own);
    for (const sum of [own, totals]) addLedger(sum, l, today);
  }
  const items = rows.map((r): ContactSummary => ({
    ...toContact(r),
    ...(balances.get(r.id) ?? noBalance()),
    lastDate: r.last_date,
    movementCount: Number(r.movements),
    yearInMinor: Number(r.year_in),
    yearOutMinor: Number(r.year_out),
  }));
  return { items: items.sort(byUrgency), totals, unnamed };
}

/** Los nombres de las fichas que se juntaron con otra, por la que se quedó. */
async function formerNames(tx: SqlExecutor, workspaceId: Id): Promise<Map<Id, string[]>> {
  const rows = await tx.all<{ id: Id; label: string }>(
    "SELECT o.merged_into_id AS id, o.label FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ? AND f.role = 'contact' AND o.merged_into_id IS NOT NULL ORDER BY o.updated_at DESC",
    [workspaceId],
  );
  const by = new Map<Id, string[]>();
  for (const r of rows) by.set(r.id, [...(by.get(r.id) ?? []), r.label]);
  return by;
}

const overdueOf = (c: ContactBalance): Minor => c.owedOverdueMinor + c.oweOverdueMinor;
const pendingOf = (c: ContactBalance): Minor => c.owedMinor + c.oweMinor;
const byUrgency = (a: ContactSummary, b: ContactSummary): number =>
  overdueOf(b) - overdueOf(a) || pendingOf(b) - pendingOf(a) || (a.lastDate === b.lastDate ? 0 : (a.lastDate ?? '') < (b.lastDate ?? '') ? 1 : -1) || a.name.localeCompare(b.name, 'es');

const settledOf = (l: DebtLedger): StatementLedger['settled'] => (l.settledAt === null ? null : { on: localDay(l.settledAt), at: l.settledAt, as: l.settledAs ?? 'paid' });

async function requireContact(tx: SqlExecutor, id: Id): Promise<Contact> {
  const contact = await loadContact(tx, id);
  if (contact === null) throw new DomainError('not_found', { entity: 'contact', id });
  return contact;
}

/** Avisa al desactivar a alguien con quien todavía falta algo. En lo que no sea un contacto, nada. */
export async function warnContactBalance(ctx: UowCtx, workspaceId: Id, optionId: Id): Promise<void> {
  const own = noBalance();
  for (const l of (await loadLedgers(ctx.tx, { workspaceId }, { open: true })).values()) if (l.contactId === optionId) addLedger(own, l, ctx.clock.today());
  if (pendingOf(own) > 0) ctx.warn({ code: 'contact_has_balance', contactId: optionId, owedMinor: own.owedMinor, oweMinor: own.oweMinor });
}

// ── Escritura ────────────────────────────────────────────────────────────────────────

const KINDS: readonly ContactKind[] = ['customer', 'supplier', 'both', 'other'];

const clean = (value: string, max: number, field: 'label' | 'description' | 'notes' = 'description'): string => {
  const text = value.trim();
  assertMaxLength(text, max, field);
  return text;
};

function parseTaxId(input: string | TaxIdValue | null, accept: boolean): TaxIdValue | null {
  if (input === null) return null;
  const text = typeof input === 'string' ? input : input.value;
  if (text.trim() === '') return null;
  let id: TaxIdValue;
  if (typeof input === 'string') {
    // Un pasaporte lleva letras; solo números y de otro largo es un RNC o una cédula a medio escribir.
    const found = guessTaxId(input) ?? { kind: /\p{L}/u.test(normalizeTaxId('rnc', input)) ? ('passport' as const) : ('rnc' as const), value: normalizeTaxId('rnc', input) };
    id = { kind: found.kind, value: normalizeTaxId(found.kind, input) };
  } else id = { kind: input.kind, value: normalizeTaxId(input.kind, input.value) };
  assertMaxLength(id.value, MAX_LABEL_LENGTH, 'label');
  const problem = checkTaxId(id);
  if (problem !== null && !(problem === 'digit' && accept)) throw new DomainError('tax_id_invalid', { reason: problem, kind: id.kind });
  return id;
}

/** La ficha como se guarda: solo lo que trae el parche. */
export function columnsOf(patch: ContactPatch, opts: ContactOptions): Partial<ContactRecord> {
  const out: Partial<ContactRecord> = {};
  if (patch.kind !== undefined) {
    if (!KINDS.includes(patch.kind)) throw new RangeError(`tipo de contacto inválido: ${String(patch.kind)}`);
    out.kind = patch.kind;
  }
  if (patch.legalName !== undefined) out.legal_name = clean(patch.legalName, MAX_DESCRIPTION_LENGTH);
  if (patch.taxId !== undefined) {
    const id = parseTaxId(patch.taxId, opts.acceptTaxId === true);
    out.tax_id = id?.value ?? null;
    out.tax_id_kind = id?.kind ?? null;
  }
  if (patch.phone !== undefined) out.phone = clean(patch.phone, MAX_LABEL_LENGTH, 'label');
  if (patch.email !== undefined) out.email = clean(patch.email, MAX_DESCRIPTION_LENGTH);
  if (patch.address !== undefined) out.address = clean(patch.address, MAX_DESCRIPTION_LENGTH);
  if (patch.notes !== undefined) out.notes = clean(patch.notes, MAX_NOTES_LENGTH, 'notes');
  if (patch.creditDays !== undefined) {
    const days = patch.creditDays;
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > MAX_CREDIT_DAYS)) throw new DomainError('invalid_amount', { reason: 'credit_days', amount: days, max: MAX_CREDIT_DAYS });
    out.credit_days = days;
  }
  if (patch.creditLimitMinor !== undefined) {
    if (patch.creditLimitMinor !== null && !Money.isValidAmount(patch.creditLimitMinor)) throw new DomainError('invalid_amount', { amount: patch.creditLimitMinor });
    out.credit_limit_minor = patch.creditLimitMinor;
  }
  return out;
}

const BLANK = { kind: 'other', legal_name: '', tax_id_kind: null, tax_id: null, phone: '', email: '', address: '', notes: '', credit_days: null, credit_limit_minor: null } as const satisfies Partial<ContactRecord>;
type SheetColumn = keyof typeof BLANK;
const SHEET = Object.keys(BLANK) as SheetColumn[];

/** Un documento es de una sola ficha: con dos, no se sabría a quién se le compró. */
async function assertTaxIdFree(tx: SqlExecutor, workspaceId: Id, taxId: string, exceptId: Id | null): Promise<void> {
  const r = await tx.get<{ id: Id; name: string }>(
    'SELECT o.id, o.label AS name FROM contacts c JOIN field_options o ON o.id = c.option_id WHERE c.workspace_id = ? AND c.tax_id = ? AND o.merged_into_id IS NULL AND o.id IS NOT ? LIMIT 1',
    [workspaceId, taxId, exceptId],
  );
  if (r !== undefined) throw new DomainError('contact_exists', { reason: 'same_tax_id', contactId: r.id, name: r.name });
}

async function assertNameFree(tx: SqlExecutor, fieldId: Id, name: string, exceptId: Id | null): Promise<void> {
  const wanted = labelKey(name);
  const rows = await tx.all<{ id: Id; label: string }>('SELECT id, label FROM field_options WHERE field_id = ? AND deactivated_at IS NULL', [fieldId]);
  const other = rows.find((r) => r.id !== exceptId && labelKey(r.label) === wanted);
  if (other !== undefined) throw new DomainError('contact_exists', { reason: 'name', contactId: other.id, name: other.label });
}

/** Escribe la ficha y devuelve sus líneas de historial, con los mismos nombres que al fundir dos (`contact:<columna>`). */
async function saveSheet(ctx: UowCtx, workspaceId: Id, id: Id, before: Contact | null, next: Partial<ContactRecord>): Promise<AuditRecordInput['changes']> {
  const old: Record<SheetColumn, string | number | null> =
    before === null
      ? BLANK
      : {
          kind: before.kind, legal_name: before.legalName, tax_id_kind: before.taxId?.kind ?? null, tax_id: before.taxId?.value ?? null, phone: before.phone, email: before.email, address: before.address, notes: before.notes,
          credit_days: before.creditDays, credit_limit_minor: before.creditLimitMinor,
        };
  const changed = SHEET.filter((c) => next[c] !== undefined && next[c] !== old[c]);
  if (changed.length === 0) return [];
  if (changed.includes('tax_id') && next.tax_id != null) await assertTaxIdFree(ctx.tx, workspaceId, next.tax_id, id);
  const now = ctx.clock.now().toISOString();
  await ctx.tx.run(
    `${insertSql('contacts')} ON CONFLICT (option_id) DO UPDATE SET ${[...changed, 'updated_at'].map((c) => `${c} = excluded.${c}`).join(', ')}`,
    recordValues('contacts', { ...(old as unknown as ContactRecord), ...next, option_id: id, workspace_id: workspaceId, created_at: now, updated_at: now }),
  );
  ctx.touch('contacts');
  return changed.map((c) => ({ entityId: id, path: `contact:${c}`, old: old[c], new: next[c] }));
}

/** Le cambia el nombre, y a las libretas que se llamaban como él. */
async function rename(ctx: UowCtx, contact: Contact, name: string): Promise<AuditRecordInput['changes']> {
  if (name === '') throw new DomainError('name_required', { field: 'name' });
  assertMaxLength(name, MAX_LABEL_LENGTH, 'label');
  const { field_id } = (await ctx.tx.get<{ field_id: Id }>('SELECT field_id FROM field_options WHERE id = ?', [contact.id]))!;
  if (contact.active) await assertNameFree(ctx.tx, field_id, name, contact.id);
  const now = ctx.clock.now().toISOString();
  await ctx.tx.run('UPDATE field_options SET label = ?, updated_at = ? WHERE id = ?', [name, now, contact.id]);
  ctx.touch('field_options');
  const debts = await ctx.tx.all<{ id: Id }>(`SELECT id FROM debts WHERE contact_option_id IN ${sameContactSql('contact')} AND name = :name`, { contact: contact.id, name: contact.name });
  if (debts.length > 0) {
    await ctx.tx.runMany('UPDATE debts SET name = ?, updated_at = ? WHERE id = ?', debts.map((d) => [name, now, d.id]));
    ctx.touch('debts');
  }
  return [{ entityId: contact.id, path: 'label', old: contact.name, new: name }, ...debts.map((d) => ({ entityId: d.id, path: 'name', old: contact.name, new: name }))];
}

/** Cambia lo que traiga el parche y devuelve sus líneas de historial, dentro de la transacción de quien llama. */
export async function patchContact(ctx: UowCtx, current: Contact, patch: ContactPatch, opts: ContactOptions = {}): Promise<AuditRecordInput['changes']> {
  const { name, ...sheet } = patch;
  // El mismo documento que ya tenía no se vuelve a discutir.
  const same = sheet.taxId != null && normalizeSearch(typeof sheet.taxId === 'string' ? sheet.taxId : sheet.taxId.value) === normalizeSearch(current.taxId?.value ?? '');
  const changes = await saveSheet(ctx, current.workspaceId, current.id, current, columnsOf(sheet, { acceptTaxId: opts.acceptTaxId === true || same }));
  const label = name === undefined ? current.name : name.trim();
  return label === current.name ? changes : [...(await rename(ctx, current, label)), ...changes];
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createContactsService(deps: CoreDeps, queries: Pick<QueriesService, 'listTransactions'>): ContactsService {
  const today = (): IsoDate => deps.clock.today();

  const record = (ctx: UowCtx, contact: Contact, action: 'create' | 'edit', message: string, changes: AuditRecordInput['changes'], params: Record<string, unknown> = {}) =>
    ctx.audit.record(ctx.tx, { workspaceId: contact.workspaceId, action, entityType: 'option', entityId: contact.id, accountId: null, batchId: null, message, params: { name: contact.name, ...params }, changes });

  /** El campo donde se eligen personas. Si está desactivado se vuelve a activar; si no hay, nace. */
  async function contactField(ctx: UowCtx, workspaceId: Id): Promise<{ id: Id; changes: AuditRecordInput['changes'] }> {
    const found = await ctx.tx.get<{ id: Id; deactivated_at: string | null }>(
      "SELECT id, deactivated_at FROM fields WHERE workspace_id = ? AND role = 'contact' AND type = 'list' ORDER BY deactivated_at IS NOT NULL, sort_order, created_at, id LIMIT 1",
      [workspaceId],
    );
    if (found?.deactivated_at === null) return { id: found.id, changes: [] };
    ctx.touch('fields');
    if (found !== undefined) {
      await ctx.tx.run('UPDATE fields SET deactivated_at = NULL, updated_at = ? WHERE id = ?', [ctx.clock.now().toISOString(), found.id]);
      return { id: found.id, changes: [{ entityId: found.id, path: 'active', old: false, new: true }] };
    }
    const taken = new Set((await ctx.tx.all<{ key: string }>('SELECT key FROM fields WHERE workspace_id = ?', [workspaceId])).map((f) => f.key));
    const field = await insertFieldTx(ctx, { workspaceId, label: CONTACT_FIELD.label, type: 'list', role: 'contact', showInList: true, ...(taken.has(CONTACT_FIELD.key) ? {} : { key: CONTACT_FIELD.key }) });
    return { id: field.id, changes: [{ entityId: field.id, path: '*', new: { key: field.key, label: field.label, type: field.type, role: field.role } }] };
  }

  return {
    async list(workspaceId, filter = {}) {
      return readTx(deps, async (tx) => {
        const all = await loadSummaries(tx, workspaceId, today());
        if (all.items.length === 0) await requireWorkspace(tx, workspaceId);
        const { text = '', kind, side, includeInactive = false } = filter;
        const former = text.trim() === '' ? undefined : await formerNames(tx, workspaceId);
        const items = all.items.flatMap((c): ContactSummary[] => {
          // Desactivado y con algo pendiente sigue a la vista: si no, la lista no sumaría lo que dice arriba.
          const listed =
            (c.active || includeInactive || pendingOf(c) > 0) &&
            (kind === undefined || c.kind === kind || (c.kind === 'both' && (kind === 'customer' || kind === 'supplier'))) &&
            (side === undefined || (side === 'owed' ? c.owedMinor : c.oweMinor) > 0);
          if (!listed) return [];
          if (matchesContact(c, text)) return [c];
          const formerName = former?.get(c.id)?.find((name) => matchesContact({ name, legalName: '', taxId: null, phone: '' }, text));
          return formerName === undefined ? [] : [{ ...c, formerName }];
        });
        return { ...all, items };
      });
    },

    async get(id) {
      const found = await readTx(deps, async (tx) => {
        const contact = await requireContact(tx, id);
        const { workspaceId } = contact;
        const same = await tx.all<{ id: Id; field_id: Id }>(`SELECT id, field_id FROM field_options WHERE id IN ${sameContactSql('contact')}`, { contact: contact.id });
        const { ids: debtIds, chargeTo } = await booksOf(tx, contact.id);
        // Las libretas abiertas sirven para sus deudas y para su resumen: se leen una vez.
        const ledgers = await loadLedgers(tx, { workspaceId }, { open: true });
        const debts = debtIds.length === 0 ? [] : await loadDebtStatus(tx, { ids: debtIds }, today(), ledgers);
        const summary = (await loadSummaries(tx, workspaceId, today(), ledgers)).items.find((c) => c.id === contact.id)!;
        const ids = new Set(same.map((o) => o.id));
        const schedules = (await loadSchedules(tx, workspaceId, { includeEnded: false })).filter(
          (s) => (s.debtId !== null && debts.some((d) => d.id === s.debtId)) || Object.values(s.values).some((v) => v.type === 'list' && ids.has(v.optionId)),
        );
        const filter: TxFilter = { fields: [{ fieldId: same[0]!.field_id, op: 'any_of', optionIds: [...ids] }] };
        const seen = schedules.length === 0 ? new Map() : await loadOccurrences(tx, { workspaceId });
        const fixed = schedules.map((s) => ({ ...s, nextDate: nextOpen(s, rowsOf(seen, s.id), today())?.date ?? null }));
        return { ...summary, debts, chargeTo, invoices: await listInvoices(tx, workspaceId, { contactId: contact.id }, today()), schedules: fixed, filter };
      });
      const { filter, ...detail } = found;
      const latest = await queries.listTransactions(detail.workspaceId, { filter, limit: 5 });
      return { ...detail, movements: { filter, latest: latest.items } };
    },

    async statement(id, opts = {}) {
      for (const date of [opts.from, opts.to]) if (date != null) assertDate(date, { field: 'date' });
      return readTx(deps, async (tx) => {
        const contact = await requireContact(tx, id);
        const ids = (await tx.all<{ id: Id }>(`SELECT id FROM debts WHERE contact_option_id IN ${sameContactSql('contact')}`, { contact: contact.id })).map((d) => d.id);
        const ledgers = ids.length === 0 ? [] : [...(await loadLedgers(tx, { debtIds: ids })).values()];
        const open = ledgers.filter((l) => l.settledAt === null);
        const side = opts.side ?? ([open, ledgers].flatMap((ls) => (['owed', 'owe'] as const).filter((s) => ls.some((l) => l.side === s)))[0] ?? 'owed');
        const own = ledgers.filter((l) => l.side === side);
        // Lo anotado con fecha por venir también cuenta: es lo que dice «te debe».
        const last = own.flatMap((l) => [...l.charges, ...l.payments]).reduce((m, e) => (e.date > m ? e.date : m), today());
        const { workspace } = await loadWorkspaceContext(tx, contact.workspaceId);
        return {
          ...buildStatement(own.map((l) => ({ ...l, settled: settledOf(l) })), { side, to: opts.to ?? last, from: opts.from }),
          contact,
          issuer: await loadIssuer(tx, workspace, today()),
          currency: toCurrency(workspace),
        };
      });
    },

    async outlook(workspaceId) {
      return readTx(deps, async (tx) => {
        const day = today();
        const ledgers = [...(await loadLedgers(tx, { workspaceId }, { open: true })).values()];
        if (ledgers.length === 0) await requireWorkspace(tx, workspaceId);
        const charges = ledgers.flatMap((l) => l.charges.map((c): OpenCharge => ({ side: l.side, contactId: l.contactId, debtId: l.debtId, name: l.name, dueDate: c.dueDate, amountMinor: l.settlement.pending.get(c.id) ?? 0 })));
        // Las cuotas solo hacen falta si algo de lo que falta no tiene fecha.
        const dateless = charges.some((c) => c.dueDate === null && c.amountMinor > 0);
        const plans = dateless ? (await loadSchedules(tx, workspaceId, { includeEnded: false })).filter((s) => s.debtId !== null) : [];
        const resolved = plans.length === 0 ? new Map() : await loadOccurrences(tx, { workspaceId });
        const installments = plans.flatMap((s): NextInstallment[] => {
          const next = nextOpen(s, rowsOf(resolved, s.id), day);
          return next === null ? [] : [{ debtId: s.debtId!, scheduleId: s.id, date: next.date, amountMinor: s.amountMinor }];
        });
        const names = new Map((await tx.all<{ id: Id; label: string }>("SELECT o.id, o.label FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ? AND f.role = 'contact'", [workspaceId])).map((o) => [o.id, o.label]));
        return outlookOf(charges.map((c) => ({ ...c, name: (c.contactId === null ? undefined : names.get(c.contactId)) ?? c.name })), installments, day);
      });
    },

    async habits(id) {
      return readTx(deps, async (tx) => {
        const contact = await requireContact(tx, id);
        const day = today();
        const since = `${Number(day.slice(0, 4)) - HABIT_MONTHS / 12}${day.slice(4, 8)}01`;
        const ids = (await tx.all<{ id: Id }>(`SELECT id FROM debts WHERE contact_option_id IN ${sameContactSql('contact')}`, { contact: contact.id })).map((d) => d.id);
        const ledgers = ids.length === 0 ? [] : [...(await loadLedgers(tx, { debtIds: ids })).values()];
        const rows = await tx.all<{ id: Id; date: IsoDate; kind: 'income' | 'expense'; amount_minor: number; description: string }>(
          `SELECT DISTINCT t.id, t.date, t.kind, t.amount_minor, t.description FROM transaction_field_values v CROSS JOIN transactions t ON t.id = v.transaction_id
           WHERE v.value_option_id IN ${sameContactSql('contact')} AND t.status = 'active' AND t.kind IN ('income', 'expense') AND t.date BETWEEN :since AND :today`,
          { contact: contact.id, since, today: day },
        );
        // Lo que está en una libreta se cuenta desde ella: el cobro de un fiado no es otra venta.
        const booked = new Set(ledgers.flatMap((l) => [...l.charges, ...l.payments].flatMap((e) => ('transactionId' in e && e.transactionId !== null ? [e.transactionId] : []))));
        const events: HabitEvent[] = rows.filter((r) => !booked.has(r.id)).map((r) => ({ date: r.date, way: r.kind === 'income' ? 'in' : 'out', what: 'trade', money: true, amountMinor: Number(r.amount_minor), text: r.description }));
        const paid: PaidCharge[] = [];
        for (const l of ledgers) {
          const way = l.side === 'owed' ? 'in' : 'out';
          const paidOn = new Map(l.payments.map((p) => [p.id, p.date]));
          for (const c of l.charges) {
            const lent = c.transactionId !== null;
            events.push({ date: c.date, way: lent ? (way === 'in' ? 'out' : 'in') : way, what: lent ? 'loan' : 'trade', money: lent, amountMinor: c.amountMinor, text: c.note });
            const last = l.settlement.applications.flatMap((a) => (a.chargeId === c.id ? [paidOn.get(a.paymentId)!] : [])).sort().at(-1);
            if (c.dueDate !== null && last !== undefined && (l.settlement.pending.get(c.id) ?? 0) === 0) paid.push({ side: l.side, dueDate: c.dueDate, paidDate: last });
          }
          for (const p of l.payments) events.push({ date: p.date, way, what: 'settle', money: p.transactionId !== null, amountMinor: p.amountMinor, text: '' });
        }
        return habitsOf(events, paid, { name: contact.name, today: day });
      });
    },

    async duplicates(workspaceId) {
      return readTx(deps, async (tx) => {
        const active = (await loadSummaries(tx, workspaceId, today())).items.filter((c) => c.active);
        if (active.length === 0) await requireWorkspace(tx, workspaceId);
        const byId = new Map(active.map((c) => [c.id, c]));
        return possibleDuplicates(active).map(({ a, b, reason }) => {
          const [first, second] = [byId.get(a)!, byId.get(b)!];
          return second.movementCount > first.movementCount ? { reason, keep: second, drop: first } : { reason, keep: first, drop: second };
        });
      });
    },

    async unmerge(id) {
      const found = await readTx(deps, (tx) => tx.get<{ workspace_id: Id }>("SELECT f.workspace_id FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = ? AND f.role = 'contact'", [id]));
      if (found === undefined) throw new DomainError('not_found', { entity: 'contact', id });
      const workspaceId = found.workspace_id;
      return mutate(deps, workspaceId, 'contacts.unmerge', async (ctx) => {
        const option = await ctx.tx.get<{ label: string; target: Id | null; target_label: string | null }>('SELECT o.label, o.merged_into_id AS target, t.label AS target_label FROM field_options o LEFT JOIN field_options t ON t.id = o.merged_into_id WHERE o.id = ?', [id]);
        if (option?.target == null) throw new DomainError('not_found', { entity: 'contact', id });
        // Juntarla de nuevo tras reabrir un periodo pasa lo que había quedado: son varias acciones de una misma fusión.
        const merges = await ctx.tx.all<{ entity_id: Id | null; path: string; old_value: string | null; new_value: string | null }>(
          `SELECT c.entity_id, c.path, c.old_value, c.new_value FROM audit_log a JOIN audit_log_changes c ON c.action_id = a.id
           WHERE a.entity_type = 'option' AND a.entity_id = :id AND a.action = 'merge'
             AND a.id > COALESCE((SELECT MAX(r.id) FROM audit_log r WHERE r.entity_type = 'option' AND r.entity_id = :id AND r.action = 'restore'), '')
           ORDER BY a.id DESC, c.ord`,
          { id },
        );
        const read = (v: string | null): unknown => (v === null ? null : JSON.parse(v));
        const moved = await splitOptionLinks(ctx, {
          source: id, target: option.target, closed: await closedThrough(ctx.tx, workspaceId),
          merged: merges.map((c) => ({ entityId: c.entity_id, path: c.path, old: read(c.old_value), new: read(c.new_value) })),
        });
        await ctx.tx.run('UPDATE field_options SET deactivated_at = NULL, merged_into_id = NULL, updated_at = ? WHERE id = ?', [ctx.clock.now().toISOString(), id]);
        ctx.touch('field_options');
        const contact = await requireContact(ctx.tx, id);
        await ctx.audit.record(ctx.tx, {
          workspaceId, action: 'restore', entityType: 'option', entityId: id, accountId: null, batchId: null, message: 'audit.contact.unmerge',
          params: { name: option.label, target: option.target_label ?? '' }, changes: [{ path: 'merged_into_id', old: option.target, new: null }, ...moved],
        });
        return contact;
      });
    },

    async create({ workspaceId, name, ...patch }, opts = {}) {
      const columns = columnsOf(patch, opts);
      return mutate(deps, workspaceId, 'contacts.create', async (ctx) => {
        const ws = await requireWorkspace(ctx.tx, workspaceId);
        if (ws.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
        const field = await contactField(ctx, workspaceId);
        await assertNameFree(ctx.tx, field.id, name, null);
        const [option] = await insertOptionsTx(ctx, field.id, [{ label: name }]);
        ctx.touch('field_options');
        const id = option!.id;
        const sheet = await saveSheet(ctx, workspaceId, id, null, columns);
        const contact = await requireContact(ctx.tx, id);
        await record(ctx, contact, 'create', 'audit.contact.create', [...field.changes, { entityId: id, path: '*', new: { fieldId: field.id, label: option!.label } }, ...sheet]);
        return contact;
      });
    },

    async update(id, patch, opts = {}) {
      const { workspaceId } = await readTx(deps, (tx) => requireContact(tx, id));
      return mutate(deps, workspaceId, 'contacts.update', async (ctx) => {
        const current = await requireContact(ctx.tx, id);
        const changes = await patchContact(ctx, current, patch, opts);
        if (changes.length === 0) return current;
        const next = await requireContact(ctx.tx, current.id);
        await record(ctx, next, 'edit', 'audit.contact.edit', changes, next.name === current.name ? {} : { oldName: current.name });
        return next;
      });
    },
  };
}
