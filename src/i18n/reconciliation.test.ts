import { describe, expect, it } from 'vitest';
import type { MatchReason, NearMatch, DifferenceHint, DifferencePartCode, StatementFileReason, StatementNote, StatementProposal } from '../core';
import { hasKey } from './index';

// Un `Record` obliga a que esté cada código: si el núcleo añade uno, esto deja de compilar.
const reasons: Record<MatchReason['code'], true> = { same_amount: true, sum: true, same_day: true, days_later: true, days_earlier: true, same_reference: true, same_text: true, several_alike: true };
const near: Record<NearMatch['why'], true> = { opposite: true, digits: true, close: true };
const parts: Record<DifferencePartCode, true> = { lines_pending: true, lines_ignored: true, amounts_differ: true, opening_gap: true, file_gap: true, unmarked: true };
const hints: Record<DifferenceHint['code'], true> = { mark: true, unmark: true, opposite: true };
const notes: Record<StatementNote['code'], true> = { repeated_dropped: true, repeated_kept: true, rows_skipped: true, signs_guessed: true, balance_mismatch: true, columns_unknown: true };
const proposals: Record<StatementProposal['as'], true> = { match: true, schedule: true, debt: true, transfer: true, movement: true };
const files: Record<Exclude<StatementFileReason, 'unknown'>, true> = {
  empty: true, too_large: true, too_many_lines: true, broken: true, no_lines: true, excel_old: true, excel: true, pdf: true, html: true, image: true, password: true, wrong_password: true, scanned: true, investment: true, currency: true, already_imported: true,
};

describe('textos de la conciliación', () => {
  it.each([
    ['reconciliation.reason', reasons], ['reconciliation.near', near], ['reconciliation.part', parts], ['reconciliation.hint', hints],
    ['reconciliation.note', notes], ['reconciliation.propose', proposals], ['errors.statement_file_invalid', files],
  ] as const)('%s: cada código del núcleo tiene su frase', (prefix, codes) => {
    for (const code of Object.keys(codes)) expect(hasKey(`${prefix}.${code}`), code).toBe(true);
  });
});
