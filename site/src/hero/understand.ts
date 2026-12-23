// El mismo intérprete que usa la app para anotar por texto. Se descarga cuando alguien va a escribir.
import { parseQuickText } from '../../../src/core/quicktext';
import type { Understood } from './hero';

export function understand(text: string): Understood | null {
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const [draft] = parseQuickText(text, {
    today, currency: { code: 'DOP', minorDigits: 2 }, accounts: [], fields: [], suggestions: [],
  }).drafts;
  if (!draft?.amountMinor) return null;
  return {
    text: draft.description?.value || text,
    cents: draft.kind?.value === 'income' ? draft.amountMinor.value : -draft.amountMinor.value,
  };
}
