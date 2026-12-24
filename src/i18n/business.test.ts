// Cada código que devuelven impuestos, comprobantes, facturas y contactos tiene su texto: la interfaz lo busca por él.
import { describe, expect, it } from 'vitest';
import type { DuplicateReason, ContactStatementWhat } from '../core/contacts';
import type { TaxIdProblem } from '../core/fiscal/tax-id';
import { VOUCHER_TYPES, type VoucherProblem } from '../core/fiscal/voucher';
import { AGING_BUCKETS, type InvoiceState } from '../core/invoice-math';
import type { EcfWarning } from '../core/fiscal/do/ecf/draft';
import type { FilingProblemCode } from '../core/fiscal/do/exports/common';
import type { ObligationKey } from '../core/fiscal/do/obligations';
import type { It1Check } from '../core/fiscal/do/sheets/it1';
import type { BridgeReason, FiscalIssueCode } from '../core/services/fiscal-month';
import type { TaxDoubtCode } from '../core/services/taxes';
import type { TaxRejection } from '../core/tax-math';
import type { InvoiceKind } from '../core/types';
import { dictionary } from './es/index';

/** Un Record obliga a nombrarlos todos: un código nuevo sin texto no compila. */
const keys = <T extends string>(all: Record<T, true>): string[] => Object.keys(all);

describe('textos de los códigos del núcleo', () => {
  it.each([
    ['fiscal.voucher', [...VOUCHER_TYPES.keys()]],
    ['fiscal.doubt', keys<TaxDoubtCode>({ no_voucher: true, voucher_invalid: true, voucher_repeated: true, no_credit: true, credit_unclear: true, no_tax_id: true })],
    ['fiscal.obligation', keys<ObligationKey>({ tss: true, infotep: true, ir3: true, ir13: true, ir17: true, '606': true, '607': true, '608': true, '609': true, it1: true, advance: true, ir1: true, ir2: true, assets: true, rst: true, rst_quota: true })],
    ['fiscal.issue', keys<FiscalIssueCode>({ missing: true, repeated: true, malformed: true, no_tax_id: true, no_credit: true, vat_unusual: true, own_gap: true, notes_exceed: true, month_filed: true, unconfirmed: true, untyped: true, file_blocked: true, withholding_box: true, withheld_ecf: true, card_withheld: true, it1_check: true })],
    ['fiscal.check', keys<It1Check['code']>({ treatment_mismatch: true, charged_differs: true, withheld_differs: true, withheld_rounded: true, withheld_reduced: true, withheld_no_voucher: true, withholding_box_missing: true, withheld_by_missing: true, note_date_missing: true, late_note: true, proportion_exclusions: true, proportion_undefined: true })],
    ['fiscal.bridge', keys<BridgeReason>({ reported_later: true, reported_here: true, no_voucher: true, not_deductible: true, proportional: true, withheld_no_voucher: true, card_withheld: true, rounding: true, other: true })],
    ['fiscal.file', keys<FilingProblemCode>({ taxpayer_missing: true, taxpayer_format: true, taxpayer_digit: true, period_invalid: true, period_open: true, too_many_rows: true, empty: true, party_missing: true, party_kind: true, party_format: true, party_digit: true, party_must_be_self: true, party_must_be_person: true, party_must_be_registered: true, voucher_format: true, voucher_type: true, voucher_electronic: true, voucher_too_old: true, voucher_repeated: true, modifies_missing: true, modifies_unexpected: true, modifies_format: true, modifies_type: true, date_invalid: true, date_future: true, date_too_old: true, month_mismatch: true, late_document: true, paid_before_document: true, paid_month_mismatch: true, payment_date_missing: true, withheld_month_mismatch: true, withheld_date_missing: true, withheld_date_unexpected: true, amount_invalid: true, amount_too_long: true, amount_missing: true, amount_not_allowed: true, below_threshold: true, vat_over_amount: true, vat_rate_exceeded: true, vat_not_allowed: true, vat_part_exceeds: true, vat_withheld_missing: true, isr_type_missing: true, isr_type_invalid: true, isr_amount_missing: true, isr_exceeds_rate: true, isr_rounding: true, cattle_rule: true, tip_exceeds: true, total_mismatch: true, expense_type_missing: true, expense_type_invalid: true, payment_method_missing: true, payment_method_invalid: true, income_type_missing: true, income_type_invalid: true, void_code_missing: true, void_code_invalid: true, text_missing: true, text_characters: true, text_too_long: true, country_invalid: true, service_detail_missing: true, service_detail_invalid: true, presumed_exceeds: true })],
    ['fiscal.ecf', keys<EcfWarning>({ total_mismatch: true, lines_mismatch: true, reference_missing: true, too_many_items: true, own_unknown: true, buyer_other: true, buyer_missing: true, duplicate: true, test: true, date_missing: true, date_future: true, sequence_expired: true, issuer_digit: true, no_credit: true, vat_unusual: true, payments_mismatch: true, foreign_currency: true })],
    ['errors.tax_not_applicable', keys<TaxRejection>({ direction: true, inactive: true, repeated: true, over_amount: true, needs_vat: true, on_payment: true, movement: true })],
    ['errors.fiscal_number_invalid', keys<VoucherProblem>({ empty: true, series: true, type: true, characters: true, length: true, sequence: true, old: true })],
    ['errors.tax_id_invalid', keys<Exclude<TaxIdProblem, 'digit' | 'empty'>>({ characters: true, length: true })],
    ['invoices.state', keys<InvoiceState>({ draft: true, open: true, overdue: true, partial: true, paid: true, voided: true, uncollectible: true, accepted: true, expired: true })],
    ['invoices.aging', [...AGING_BUCKETS]],
    ['invoices.problem', keys<InvoiceKind>({ invoice: true, quote: true, credit_note: true })],
    ['contacts.duplicate', keys<DuplicateReason>({ tax_id: true, phone: true, email: true, name: true })],
    ['contacts.statement', keys<ContactStatementWhat>({ invoice: true, charge: true, payment: true, credit_note: true, forgiven: true, settled: true })],
  ])('%s', (prefix, codes) => {
    expect(codes.filter((code) => dictionary[`${prefix}.${code}`] === undefined)).toEqual([]);
  });
});
