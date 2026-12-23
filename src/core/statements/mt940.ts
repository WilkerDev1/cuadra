// MT940 (SWIFT): bloques «:61:» con su detalle «:86:». Un archivo suele traer un estado por día; se juntan los de la
// misma cuenta en read.ts.
import { readAmount, validDate } from './amount';
import { fileInvalid } from './limits';
import type { IsoDate, Minor } from '../types';
import type { ParsedLine, RawStatement, ReadContext, SkippedRow } from './types';

const yymmdd = (s: string): IsoDate | null => validDate(Number(s.slice(0, 2)), Number(s.slice(2, 4)), Number(s.slice(4, 6)));

/** «C260601DOP12345,67» */
function balance(value: string, digits: number): { date: IsoDate | null; currency: string; minor: Minor | null } | null {
  const m = /^([CD])(\d{6})([A-Z]{3})([\d,.]{1,30})/.exec(value);
  if (m === null) return null;
  const amount = readAmount(m[4]!.replace(/,$/, ''), digits);
  return { date: yymmdd(m[2]!), currency: m[3]!, minor: amount === null ? null : m[1] === 'D' ? -amount || 0 : amount };
}

/** El detalle va en renglones cortados a 65 letras y, a veces, en campos numerados («?20Factura?21 118»). */
function detail(value: string): string {
  if (/^\d{3}\?\d{2}/.test(value.replace(/\n/g, ''))) {
    const fields = value.replace(/\n/g, '').split('?').slice(1);
    const text = (from: number, to: number) => fields.filter((f) => Number(f.slice(0, 2)) >= from && Number(f.slice(0, 2)) <= to).map((f) => f.slice(2)).join('');
    return [text(32, 33), text(20, 29) || text(0, 0)].filter((t) => t !== '').join(' ');
  }
  const remittance = /\/REMI\/(?:\/?USTD\/\/?)?([^/]+)/.exec(value.replace(/\n/g, ''))?.[1];
  const name = /\/NAME\/([^/]+)/.exec(value.replace(/\n/g, ''))?.[1];
  return remittance === undefined && name === undefined ? value.replace(/\n/g, ' ') : [name, remittance].filter(Boolean).join(' ');
}

export function readMt940(text: string, ctx: ReadContext): RawStatement[] {
  const digits = ctx.currency.minorDigits;
  // Cada campo empieza en «:NN:» a principio de renglón; lo que sigue hasta el próximo es suyo.
  const fields: Array<{ tag: string; value: string }> = [];
  for (const line of text.split(/\r\n|\r|\n/)) {
    const m = /^(?:\{[^}]{0,200}\}|\{4:)*:(\d{2}[A-Z]?):(.*)$/.exec(line.slice(0, 2_000));
    if (m !== null) fields.push({ tag: m[1]!, value: m[2]! });
    else if (fields.length > 0 && !/^-?\}|^-$/.test(line)) {
      const last = fields.at(-1)!;
      if (last.value.length < 4_000) last.value += `\n${line.slice(0, 500)}`;
    }
  }
  const out: RawStatement[] = [];
  let current: (RawStatement & { skipped: SkippedRow[] }) | null = null;
  let line: ParsedLine | null = null;
  for (const [i, { tag, value }] of fields.entries()) {
    if (tag === '20') {
      current = { format: 'mt940', account: {}, lines: [], skipped: [] };
      out.push(current);
      line = null;
      continue;
    }
    if (current === null) continue;
    if (tag === '25') current.account = { ...current.account, number: value.trim().split('\n')[0]! || null };
    else if (tag === '60F' || tag === '60M') {
      const b = balance(value, digits);
      if (b === null) throw fileInvalid('broken', { field: ':60:' });
      current.openingMinor = b.minor;
      current.fromDate = b.date;
      current.account = { ...current.account, currency: b.currency };
    } else if (tag === '62F' || tag === '62M') {
      const b = balance(value, digits);
      if (b === null) throw fileInvalid('broken', { field: ':62:' });
      current.closingMinor = b.minor;
      current.throughDate = b.date;
    } else if (tag === '61') {
      line = null;
      const [head = '', extra = ''] = value.split('\n');
      const m = /^(\d{6})(\d{4})?(R?[CD])([A-Z])?([\d,.]{1,30})([A-Z][A-Z0-9]{3})?(.*)$/.exec(head);
      const amount = m === null ? null : readAmount(m[5]!.replace(/,$/, ''), digits);
      const date = m === null ? null : yymmdd(m[1]!);
      if (m === null || amount === null || date === null) {
        current.skipped.push({ row: i + 1, text: head, reason: date === null ? 'no_date' : 'invalid_amount' });
        continue;
      }
      const [customer = '', bank = ''] = m[7]!.split('//');
      const reference = /^NONREF$/i.test(customer.trim()) ? '' : customer.trim();
      // RC anula un crédito (sale) y RD anula un débito (entra).
      const out940 = m[3] === 'D' || m[3] === 'RC';
      line = { date, amountMinor: out940 ? -amount || 0 : amount, description: extra.trim(), reference: reference || bank.trim(), bankId: null, balanceMinor: null };
      current.lines.push(line);
    } else if (tag === '86' && line !== null) {
      const text86 = detail(value);
      if (text86.trim() !== '') line.description = text86;
      line = null;
    }
  }
  if (out.length === 0) throw fileInvalid('broken');
  return out;
}
