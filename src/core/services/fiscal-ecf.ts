// Del enlace de un QR o del XML de un e-CF a un gasto con su comprobante (ARCHITECTURE.md 3.16). Leer no guarda nada.
//
// Cuadra no consulta a la DGII ni comprueba la firma: `signature` lo dice siempre. Del enlace solo salen el total y el
// ITBIS que se le calcula, y queda en `estimated` hasta que alguien lo confirme o llegue el XML.
import { addDays, diffDays } from '../dates';
import { DomainError } from '../errors';
import { parseEcfUrl, parseEcfXml, type EcfDocument } from '../fiscal/do/ecf/document';
import { ecfDraft, type EcfDraft } from '../fiscal/do/ecf/draft';
import { applyRate } from '../fiscal/do/rounding';
import { isCreditNote } from '../fiscal/voucher';
import type { SqlExecutor } from '../ports';
import { inForce, isVatWithholding, type TaxInput } from '../tax-math';
import type { EntityRef, FieldValues, Id, IsoDate, Minor, Mutation, Tax, Voucher } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { profileOn } from './fiscal-profile';
import { loadTaxes } from './taxes';
import { LIVE_LINK } from './voucher-store';
import type { TransactionsService } from './transactions';
import type { VouchersService } from './vouchers';
import type { VoucherDetails, VoucherTarget } from './voucher-store';

export interface EcfCandidate {
  id: Id;
  date: IsoDate;
  description: string;
  amountMinor: Minor;
  /** Es del mismo contacto. */
  sameContact: boolean;
}
export interface EcfReading {
  document: EcfDocument;
  /** Lo que se guardaría, con sus avisos (`warnings`) y lo que hubo que calcular (`estimated`). */
  draft: EcfDraft;
  /** El movimiento que le toca: una nota de crédito va al revés. */
  kind: 'income' | 'expense';
  /** Lo que se movió de verdad: el total menos lo retenido. */
  amountMinor: Minor;
  /** La ficha con ese RNC. null: hay que crearla (`contacts.create`) o elegir otra. */
  contact: { id: Id; name: string } | null;
  /** Ya está en el libro. `upgrades`: entró por el enlace y este XML lo completa. */
  known: { voucherId: Id; ref: EntityRef | null; upgrades: boolean } | null;
  /** Movimientos sin comprobante, del mismo monto y de esos días: puede que ya esté anotado. */
  candidates: EcfCandidate[];
  signature: 'not_checked';
}

export interface SaveEcfInput {
  /** El mismo texto que se leyó. */
  text: string;
  /** Lo ya anotado que respalda. */
  target?: VoucherTarget;
  /** O un movimiento nuevo. */
  create?: { accountId: Id; date?: IsoDate; description?: string; categoryOptionId?: Id | null };
  /** Por defecto, la ficha con ese RNC. */
  contactId?: Id | null;
}

function parse(text: string): EcfDocument {
  const clean = text.trim();
  const parsed = clean.replace(/^\uFEFF/, '').startsWith('<') ? parseEcfXml(clean) : parseEcfUrl(clean);
  if (parsed === null) throw new DomainError('ecf_invalid', { reason: 'no_link' });
  if (!parsed.ok) throw new DomainError('ecf_invalid', { ...parsed.error });
  return parsed.value;
}

type KnownRow = { id: Id; source: string; tax_id: string | null; issuer: string | null; tx: Id | null; debt: Id | null; invoice: Id | null };

export async function readEcf(tx: SqlExecutor, workspaceId: Id, text: string, today: IsoDate): Promise<EcfReading> {
  const document = parse(text);
  const profile = await profileOn(tx, workspaceId, document.date ?? today);
  // Con todo lo que respaldaba anulado, ese número ya no está en el libro: se puede volver a anotar.
  const rows = await tx.all<KnownRow & { side: string }>(
    `SELECT v.id, v.side, v.source, json_extract(v.details, '$.issuerTaxId') AS issuer, l.transaction_id AS tx, l.invoice_id AS invoice, (SELECT e.debt_id FROM debt_entries e WHERE e.id = l.debt_entry_id) AS debt,
       (SELECT c.tax_id FROM field_options s JOIN contacts c ON c.option_id = COALESCE(s.merged_into_id, s.id) WHERE s.id = COALESCE(v.contact_option_id,
          (SELECT x.value_option_id FROM transaction_field_values x JOIN fields f ON f.id = x.field_id AND f.role = 'contact' WHERE x.transaction_id = l.transaction_id LIMIT 1),
          (SELECT d.contact_option_id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.id = l.debt_entry_id))) AS tax_id
     FROM vouchers v LEFT JOIN voucher_links l ON l.voucher_id = v.id AND ${LIVE_LINK}
     WHERE v.workspace_id = ? AND v.number = ? AND v.voided_at IS NULL AND (l.id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM voucher_links o WHERE o.voucher_id = v.id))
     ORDER BY v.created_at, l.id`,
    [workspaceId, document.voucher],
  );
  // Quien lo emitió, si entró por aquí, lo dice aunque la ficha lleve otro RNC. De quien no tiene ninguno anotado no se
  // sabe si es otro: el mismo número se da por repetido.
  const mine = document.issuer.value === profile?.taxId?.value;
  const match = rows.find((r) => (mine
    ? r.side === 'issued' || r.tax_id === null || r.tax_id === document.buyer?.value
    : r.side === 'received' && (r.issuer === document.issuer.value || r.tax_id === null || r.tax_id === document.issuer.value)));
  const draft = ecfDraft(document, { own: profile?.taxId ?? null, today, isKnown: () => match !== undefined });
  const kind = (draft.direction === 'purchase') === isCreditNote(draft.voucher) ? 'income' : 'expense';
  const amountMinor = draft.totalMinor - draft.vatWithheldMinor - draft.isrWithheldMinor;

  const taxId = draft.counterparty.taxId?.value ?? null;
  const contact = taxId === null ? undefined : await tx.get<{ id: Id; name: string }>(
    'SELECT o.id, o.label AS name FROM contacts c JOIN field_options o ON o.id = c.option_id WHERE c.workspace_id = ? AND c.tax_id = ? AND o.merged_into_id IS NULL ORDER BY o.deactivated_at IS NOT NULL, c.created_at LIMIT 1',
    [workspaceId, taxId],
  );
  const near = draft.date ?? today;
  const candidates = match !== undefined ? [] : await tx.all<{ id: Id; date: IsoDate; description: string; amount: number; same: number }>(
    `SELECT t.id, t.date, t.description, t.amount_minor AS amount,
       EXISTS (SELECT 1 FROM transaction_field_values x JOIN field_options o ON o.id = x.value_option_id WHERE x.transaction_id = t.id AND COALESCE(o.merged_into_id, o.id) = :contact) AS same
     FROM transactions t WHERE t.workspace_id = :ws AND t.status = 'active' AND t.kind = :kind AND t.date BETWEEN :from AND :to AND t.amount_minor IN (:amount, :total)
       AND NOT EXISTS (SELECT 1 FROM voucher_links l JOIN vouchers v ON v.id = l.voucher_id WHERE l.transaction_id = t.id AND v.voided_at IS NULL AND v.number IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM transaction_field_values x JOIN fields f ON f.id = x.field_id AND f.role = 'reference' WHERE x.transaction_id = t.id AND trim(x.value_text) <> '')`,
    { ws: workspaceId, kind, amount: amountMinor, total: draft.totalMinor, contact: contact?.id ?? null, from: addDays(near, draft.date === null ? -60 : -5), to: addDays(near, draft.date === null ? 0 : 45) },
  );
  return {
    document, draft, kind, amountMinor, contact: contact ?? null,
    known: match === undefined ? null : {
      voucherId: match.id, upgrades: match.source === 'qr' && document.detail !== 'link',
      ref: match.invoice !== null ? { type: 'invoice', id: match.invoice } : match.tx !== null ? { type: 'movement', id: match.tx } : match.debt !== null ? { type: 'debt', id: match.debt } : null,
    },
    candidates: candidates
      .map((c) => ({ id: c.id, date: c.date, description: c.description, amountMinor: Number(c.amount), sameContact: Number(c.same) === 1 }))
      .sort((a, b) => Number(b.sameContact) - Number(a.sameContact) || Math.abs(diffDays(near, a.date)) - Math.abs(diffDays(near, b.date)) || (a.id < b.id ? -1 : 1))
      .slice(0, 10),
    signature: 'not_checked',
  };
}

/** Los impuestos que dice el documento, con sus montos: el papel manda sobre la tasa. */
function taxesOf(d: EcfDocument, draft: EcfDraft, taxes: readonly Tax[], date: IsoDate): { inputs: TaxInput[]; withheldMinor: Minor } {
  const valid = taxes.filter((t) => inForce(t, date));
  const inputs: TaxInput[] = [];
  const reducedVat = d.taxedMinor.reduced === 0 ? 0 : d.taxedMinor.general === 0 ? draft.vatMinor : Math.min(applyRate(d.taxedMinor.reduced, 1600), draft.vatMinor);
  for (const [rateBp, baseMinor, amountMinor] of [[1800, d.taxedMinor.general, draft.vatMinor - reducedVat], [1600, d.taxedMinor.reduced, reducedVat]] as const) {
    const tax = amountMinor === 0 ? undefined : valid.find((t) => t.kind === 'vat' && t.rateBp === rateBp);
    if (tax !== undefined) inputs.push({ taxId: tax.id, baseMinor, amountMinor });
  }
  if (inputs.length === 0) return { inputs, withheldMinor: 0 };
  // La retención que más se acerca a lo que dice el papel.
  let withheldMinor = 0;
  const net = d.servicesMinor + d.goodsMinor;
  for (const [amountMinor, baseMinor, vat] of [[draft.vatWithheldMinor, draft.vatMinor, true], [draft.isrWithheldMinor, net, false]] as const) {
    if (amountMinor === 0) continue;
    const off = (t: Tax) => Math.abs(applyRate(baseMinor, t.rateBp) - amountMinor);
    const [tax] = valid.filter((t) => t.kind === 'withholding' && isVatWithholding(t) === vat).sort((a, b) => off(a) - off(b));
    if (tax === undefined) continue;
    inputs.push({ taxId: tax.id, baseMinor, amountMinor });
    withheldMinor += amountMinor;
  }
  return { inputs, withheldMinor };
}

/**
 * Guarda lo leído. Con un comprobante que ya estaba, lo completa. Con `create` son dos pasos, anotar y detallar el
 * comprobante: lo que puede fallar en el segundo se comprueba antes del primero.
 */
export async function saveEcf(deps: CoreDeps, services: { transactions: Pick<TransactionsService, 'get' | 'create' | 'update'>; vouchers: Pick<VouchersService, 'attach' | 'update'> }, workspaceId: Id, input: SaveEcfInput): Promise<Mutation<Voucher>> {
  const today = deps.clock.today();
  const { r, taxes, fields } = await readTx(deps, async (tx) => {
    const r = await readEcf(tx, workspaceId, input.text, today);
    const closed = r.draft.date === null ? undefined : await tx.get('SELECT 1 AS x FROM period_closings WHERE workspace_id = ? AND reopened_at IS NULL AND through_date >= ?', [workspaceId, r.draft.date]);
    if (closed !== undefined) throw new DomainError('period_closed', { date: r.draft.date });
    const fields = await tx.all<{ id: Id; role: string }>("SELECT id, role FROM fields WHERE workspace_id = ? AND role IN ('category', 'contact') AND type = 'list' AND deactivated_at IS NULL ORDER BY sort_order, id", [workspaceId]);
    return { r, taxes: await loadTaxes(tx, workspaceId), fields };
  });
  const { document: d, draft } = r;
  const contactId = input.contactId === undefined ? (r.contact?.id ?? null) : input.contactId;
  const details: VoucherDetails = {
    ...(draft.date === null ? {} : { docDate: draft.date }), ...(contactId === null ? {} : { contactId }), ...(draft.modifies === null ? {} : { modifies: draft.modifies }),
    goodsMinor: d.goodsMinor, servicesMinor: d.servicesMinor, selectiveMinor: draft.selectiveMinor, otherTaxesMinor: draft.otherTaxesMinor, tipMinor: draft.tipMinor,
    ...(draft.direction === 'purchase' ? { vatToCostMinor: draft.vatToCostMinor } : draft.incomeType === null ? {} : { incomeType: draft.incomeType }),
    extra: { issuerTaxId: d.issuer.value, estimated: draft.estimated.length === 0 ? undefined : draft.estimated, ...(draft.direction === 'purchase' && draft.paymentMethod !== null ? { paymentMethod: draft.paymentMethod } : {}) },
    source: d.detail === 'link' ? 'qr' : 'xml',
  };
  if (r.known !== null) {
    if (r.known.upgrades && input.create === undefined) return services.vouchers.update(r.known.voucherId, details);
    throw new DomainError('fiscal_number_used', { voucherId: r.known.voucherId, ref: r.known.ref });
  }
  if (input.create !== undefined) {
    const date = input.create.date ?? draft.date ?? today;
    const { inputs, withheldMinor } = taxesOf(d, draft, taxes, date);
    const values: FieldValues = {};
    for (const [role, optionId] of [['category', input.create.categoryOptionId ?? null], ['contact', contactId]] as const) {
      const field = fields.find((f) => f.role === role);
      if (field !== undefined && optionId !== null) values[field.id] = { type: 'list', optionId };
    }
    const m = await services.transactions.create({
      accountId: input.create.accountId, kind: r.kind, amountMinor: draft.totalMinor - withheldMinor, date,
      description: input.create.description ?? draft.description ?? draft.counterparty.name ?? draft.voucher, values, ...(inputs.length === 0 ? {} : { taxes: inputs }),
    });
    const v = await services.vouchers.attach({ transactionId: m.value.id }, { number: draft.voucher, ...details });
    return { ...v, warnings: [...m.warnings, ...v.warnings] };
  }
  if (input.target === undefined) throw new DomainError('ecf_invalid', { reason: 'direction' });
  await assertDirection(deps.driver, input.target, r.kind);
  const before = [];
  if ('transactionId' in input.target) {
    const t = await services.transactions.get(input.target.transactionId);
    const { inputs, withheldMinor } = taxesOf(d, draft, taxes, t.date);
    // Solo si no llevaba ninguno y el monto es el del papel: lo que alguien puso a mano no se toca.
    if (inputs.length > 0 && t.taxes.length === 0 && t.amountMinor === draft.totalMinor - withheldMinor) before.push(...(await services.transactions.update(t.id, { taxes: inputs })).warnings);
  }
  const v = await services.vouchers.attach(input.target, { number: draft.voucher, ...details });
  return { ...v, warnings: [...before, ...v.warnings] };
}

async function assertDirection(tx: SqlExecutor, target: VoucherTarget, kind: 'income' | 'expense'): Promise<void> {
  const r = 'transactionId' in target
    ? await tx.get<{ out: number }>("SELECT direction = 'out' AS out FROM transactions WHERE id = ?", [target.transactionId])
    : 'debtEntryId' in target
      ? await tx.get<{ out: number }>("SELECT (d.side = 'owe') = (e.kind = 'charge') AS out FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.id = ?", [target.debtEntryId])
      : { out: 0 };
  if (r !== undefined && (Number(r.out) === 1) !== (kind === 'expense')) throw new DomainError('ecf_invalid', { reason: 'direction' });
}
