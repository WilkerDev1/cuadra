// QIF: una letra por renglón y «^» al final de cada movimiento. No dice en qué orden van día y mes: se deduce.
import { dayMonth, isMonthFirst, monthDay, readAmount, type DayParts } from './amount';
import { joinText } from './finish';
import { fileInvalid } from './limits';
import { isOpeningLabel } from './words';
import type { ParsedLine, RawStatement, ReadContext, SkippedRow } from './types';

interface QifRecord {
  row: number;
  fields: Map<string, string>;
}

/** «6/15'26», «15/06/2026», «6-15-26», «2026-06-15». */
function dateParts(text: string): DayParts | null {
  const t = text.replace(/\s+/g, '').split(/[/\-.']/).map(Number);
  if (t.length !== 3 || t.some((n) => !Number.isInteger(n))) return null;
  // Año delante: mes y día van siempre en ese orden.
  if (t[0]! > 31) return [t[2]!, t[1]!, t[0]!];
  return [t[0]!, t[1]!, t[2]!];
}

export function readQif(text: string, ctx: ReadContext): RawStatement[] {
  const sections: Array<{ name: string | null; records: QifRecord[] }> = [];
  let inAccountBlock = false;
  let accountName: string | null = null;
  let records: QifRecord[] | null = null;
  let fields = new Map<string, string>();
  let start = 1;
  let investment = false;
  const lines = text.split(/\r\n|\r|\n/);
  const close = (row: number) => {
    if (fields.size > 0) {
      if (inAccountBlock) accountName = fields.get('N')?.trim() || null;
      else records?.push({ row: start, fields });
    }
    fields = new Map();
    start = row + 1;
  };
  for (const [i, line] of lines.entries()) {
    const row = i + 1;
    if (line.startsWith('!')) {
      close(row - 1);
      const kind = line.slice(1).trim().toLowerCase();
      inAccountBlock = kind === 'account';
      records = null;
      if (/^type:(?:bank|ccard|cash|oth a|oth l)$/.test(kind)) sections.push({ name: accountName, records: (records = []) });
      else if (kind === 'type:invst') investment = true;
      continue;
    }
    if (line.startsWith('^')) {
      close(row);
      continue;
    }
    const code = line[0];
    // S, E y $ son las partes de un movimiento dividido: el total ya está en T.
    if (code !== undefined && code.trim() !== '' && !'SE$'.includes(code) && !fields.has(code)) fields.set(code, line.slice(1, 2_000));
  }
  close(lines.length);
  if (sections.length === 0) throw fileInvalid(investment ? 'investment' : 'broken');

  const dated = sections.flatMap((s) => s.records.map((r) => r.fields.get('D') ?? ''));
  const yearFirst = dated.some((d) => /^\s*\d{4}/.test(d));
  const parts = dated.map(dateParts).filter((p): p is DayParts => p !== null);
  // El apóstrofo delante del año solo lo pone Quicken, que escribe mes/día.
  const read = !yearFirst && (dated.some((d) => d.includes("'")) || isMonthFirst(parts, ctx.today)) ? monthDay : dayMonth;

  return sections.map((s): RawStatement => {
    const out: ParsedLine[] = [];
    const skipped: SkippedRow[] = [];
    let openingMinor: number | null = null;
    for (const { row, fields: f } of s.records) {
      const p = dateParts(f.get('D') ?? '');
      const date = p === null ? null : read(p);
      const amountMinor = readAmount(f.get('T') ?? f.get('U') ?? '', ctx.currency.minorDigits);
      const payee = (f.get('P') ?? '').trim();
      const memo = (f.get('M') ?? '').trim();
      if (amountMinor !== null && isOpeningLabel(payee)) {
        openingMinor = amountMinor;
        continue;
      }
      if (date === null || amountMinor === null) {
        skipped.push({ row, text: [f.get('D'), f.get('T'), payee].filter(Boolean).join(' '), reason: date === null ? 'no_date' : 'invalid_amount' });
        continue;
      }
      out.push({ date, amountMinor, description: joinText([payee, memo]) || (f.get('L') ?? '').trim(), reference: (f.get('N') ?? '').trim(), bankId: null, balanceMinor: null });
    }
    return { format: 'qif', account: { name: s.name }, openingMinor, lines: out, skipped };
  });
}
