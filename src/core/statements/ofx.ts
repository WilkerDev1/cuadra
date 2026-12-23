// OFX 1.x (SGML con etiquetas sin cerrar) y 2.x (XML): cuentas y tarjetas. Un archivo puede traer varias.
import type { ParsedLine, RawStatement, ReadContext, SkippedRow } from './types';
import { compactDate, readAmount } from './amount';
import { joinText } from './finish';
import { fileInvalid } from './limits';
import { findAll, readMarkup, textAt, type Element } from './markup';

function readLine(t: Element, digits: number): ParsedLine | null {
  const date = compactDate(textAt(t, 'DTPOSTED')) ?? compactDate(textAt(t, 'DTUSER'));
  const amountMinor = readAmount(textAt(t, 'TRNAMT'), digits);
  if (date === null || amountMinor === null) return null;
  return {
    date,
    amountMinor,
    description: joinText([textAt(t, 'NAME') || textAt(t, 'PAYEE', 'NAME'), textAt(t, 'MEMO')]) || textAt(t, 'TRNTYPE'),
    reference: textAt(t, 'CHECKNUM') || textAt(t, 'REFNUM'),
    bankId: textAt(t, 'FITID') || null,
    balanceMinor: null,
  };
}

export function readOfx(text: string, ctx: ReadContext): RawStatement[] {
  const start = text.search(/<OFX>/i);
  if (start < 0) throw fileInvalid('broken');
  const root = readMarkup(text.slice(start), 'sgml');
  const digits = ctx.currency.minorDigits;
  const groups = [...findAll(root, 'STMTRS'), ...findAll(root, 'CCSTMTRS')];
  if (groups.length === 0) throw fileInvalid('no_lines');
  return groups.map((g): RawStatement => {
    const lines: ParsedLine[] = [];
    const skipped: SkippedRow[] = [];
    findAll(g, 'STMTTRN').forEach((t, i) => {
      const line = readLine(t, digits);
      if (line !== null) lines.push(line);
      else skipped.push({ row: i + 1, text: joinText([textAt(t, 'DTPOSTED'), textAt(t, 'TRNAMT'), textAt(t, 'NAME')]), reason: compactDate(textAt(t, 'DTPOSTED')) === null ? 'no_date' : 'invalid_amount' });
    });
    const ledger = findAll(g, 'LEDGERBAL')[0];
    const list = findAll(g, 'BANKTRANLIST')[0];
    const asOf = compactDate(textAt(ledger, 'DTASOF'));
    const end = compactDate(textAt(list, 'DTEND'));
    return {
      format: 'ofx',
      account: {
        number: textAt(findAll(g, 'BANKACCTFROM')[0] ?? findAll(g, 'CCACCTFROM')[0], 'ACCTID') || null,
        currency: textAt(g, 'CURDEF').toUpperCase() || null,
      },
      fromDate: compactDate(textAt(list, 'DTSTART')),
      // El saldo es de su propia fecha: si el periodo pedido acaba después (un mes sin terminar), manda la del saldo.
      throughDate: asOf !== null && (end === null || asOf < end) ? asOf : end,
      closingMinor: readAmount(textAt(ledger, 'BALAMT'), digits),
      lines,
      skipped,
    };
  });
}
