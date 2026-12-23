// CAMT.053 (ISO 20022): estado de cuenta en XML. Solo lo contabilizado; lo pendiente se deja fuera y se dice.
import { compactDate, readAmount } from './amount';
import { joinText } from './finish';
import { fileInvalid } from './limits';
import { child, findAll, readMarkup, textAt, type Element } from './markup';
import type { IsoDate, Minor } from '../types';
import type { ParsedLine, RawStatement, ReadContext, SkippedRow } from './types';

const dateAt = (e: Element | undefined): IsoDate | null =>
  compactDate((textAt(e, 'Dt') || textAt(e, 'DtTm') || e?.text || '').replaceAll('-', ''));

function signed(e: Element, digits: number): Minor | null {
  const amount = readAmount(textAt(e, 'Amt'), digits);
  if (amount === null) return null;
  return textAt(e, 'CdtDbtInd') === 'DBIT' ? -amount || 0 : amount;
}

function describe(entry: Element): string {
  const parts: string[] = [];
  const details = findAll(entry, 'TxDtls');
  const out = textAt(entry, 'CdtDbtInd') === 'DBIT';
  // Con un solo detalle se dice con quién fue; un abono que junta muchos se queda con el texto del asiento.
  if (details.length === 1) {
    const parties = child(details[0], 'RltdPties');
    const other = child(parties, out ? 'Cdtr' : 'Dbtr');
    parts.push(textAt(other, 'Nm') || textAt(other, 'Pty', 'Nm'));
    for (const u of findAll(details[0]!, 'Ustrd')) parts.push(u.text);
  }
  parts.push(textAt(entry, 'AddtlNtryInf'));
  if (joinText(parts) === '') for (const u of findAll(entry, 'Ustrd').slice(0, 3)) parts.push(u.text);
  return joinText(parts);
}

const usable = (ref: string): string => (/^(?:NOTPROVIDED|NONREF)$/i.test(ref) ? '' : ref);

export function readCamt(text: string, ctx: ReadContext): RawStatement[] {
  const root = readMarkup(text, 'xml');
  const statements = findAll(root, 'Stmt');
  if (statements.length === 0) throw fileInvalid('broken');
  const digits = ctx.currency.minorDigits;
  return statements.map((s): RawStatement => {
    const balances = new Map<string, { minor: Minor | null; date: IsoDate | null }>();
    for (const b of s.children.filter((c) => c.name === 'Bal')) {
      const code = textAt(b, 'Tp', 'CdOrPrtry', 'Cd');
      if (!balances.has(code) || code === 'CLBD') balances.set(code, { minor: signed(b, digits), date: dateAt(child(b, 'Dt')) });
    }
    const opening = balances.get('OPBD') ?? balances.get('PRCD');
    const closing = balances.get('CLBD');
    const lines: ParsedLine[] = [];
    const skipped: SkippedRow[] = [];
    s.children.filter((c) => c.name === 'Ntry').forEach((e, i) => {
      const date = dateAt(child(e, 'BookgDt')) ?? dateAt(child(e, 'ValDt'));
      const amountMinor = signed(e, digits);
      const status = textAt(e, 'Sts', 'Cd') || textAt(e, 'Sts');
      const description = describe(e);
      if (status === 'PDNG' || status === 'INFO' || date === null || amountMinor === null) {
        skipped.push({ row: i + 1, text: description, reason: status === 'PDNG' || status === 'INFO' ? 'pending' : date === null ? 'no_date' : 'invalid_amount' });
        return;
      }
      const own = usable(textAt(e, 'AcctSvcrRef'));
      const detail = findAll(e, 'Refs')[0];
      lines.push({
        date,
        amountMinor,
        description,
        reference: usable(textAt(detail, 'EndToEndId')) || usable(textAt(detail, 'ChqNb')) || own || usable(textAt(e, 'NtryRef')),
        bankId: own || null,
        balanceMinor: null,
      });
    });
    const account = child(s, 'Acct');
    return {
      format: 'camt',
      account: {
        number: textAt(account, 'Id', 'IBAN') || textAt(account, 'Id', 'Othr', 'Id') || null,
        name: textAt(account, 'Nm') || textAt(account, 'Ownr', 'Nm') || null,
        currency: textAt(account, 'Ccy') || /Ccy\s*=\s*["']([A-Z]{3})["']/.exec(findAll(s, 'Amt')[0]?.attrs ?? '')?.[1] || null,
      },
      fromDate: compactDate(textAt(s, 'FrToDt', 'FrDtTm').replaceAll('-', '')),
      throughDate: compactDate(textAt(s, 'FrToDt', 'ToDtTm').replaceAll('-', '')) ?? closing?.date ?? null,
      openingMinor: opening?.minor ?? null,
      closingMinor: closing?.minor ?? null,
      lines,
      skipped,
    };
  });
}
