// Cada código que devuelven impuestos, comprobantes, facturas y contactos tiene su texto: la interfaz lo busca por él.
import { describe, expect, it } from 'vitest';
import type { DuplicateReason, ContactStatementWhat } from '../core/contacts';
import type { TaxIdProblem } from '../core/fiscal/tax-id';
import { VOUCHER_TYPES, type VoucherProblem } from '../core/fiscal/voucher';
import { AGING_BUCKETS, type InvoiceState } from '../core/invoice-math';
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
