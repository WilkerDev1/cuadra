// Lo que es igual para todos los formatos: orden, repetidas, signos, saldos y periodo.
import { MAX_MINOR } from '../money';
import type { IsoDate, Minor } from '../types';
import { charLength, MAX_DESCRIPTION_LENGTH } from '../services/validation';
import { fileInvalid, MAX_REFERENCE_LENGTH, MAX_SKIPPED, MAX_STATEMENT_LINES } from './limits';
import type { BalanceCheck, ParsedLine, ParsedStatement, RawStatement, StatementNote } from './types';

/** Texto de una línea: sin caracteres de control, con un solo espacio y sin pasar del tope del libro. */
export function cleanText(text: string, max: number): string {
  // Se recorta antes de limpiar: una celda de varios MB no debe costar nada.
  const clean = text.slice(0, max * 8).replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\uFEFF]+/g, ' ').replace(/\s+/g, ' ').trim();
  return charLength(clean) <= max ? clean : [...clean].slice(0, max).join('').trimEnd();
}

/** Une los textos de una línea sin repetir lo que otro ya dice («PAGO» y «PAGO RECIBIDO» es «PAGO RECIBIDO»). */
export function joinText(parts: readonly string[]): string {
  let out: string[] = [];
  for (const p of parts) {
    const clean = p.slice(0, 4_000).replace(/\s+/g, ' ').trim();
    const low = clean.toLowerCase();
    if (clean === '' || out.some((o) => o.toLowerCase().includes(low))) continue;
    out = out.filter((o) => !low.includes(o.toLowerCase()));
    out.push(clean);
  }
  return out.join(' ');
}

/** Suma exacta aunque el archivo traiga montos absurdos: null si no cabe en un entero seguro. */
function sumOf(values: Iterable<Minor>): Minor | null {
  let total = 0n;
  for (const v of values) total += BigInt(v);
  return total > BigInt(MAX_MINOR) || total < -BigInt(MAX_MINOR) ? null : Number(total);
}

/** Cuántas líneas seguidas cuadran con el saldo que trae cada una, leyendo el archivo hacia adelante o hacia atrás. */
export function chainOf(lines: ReadonlyArray<Pick<ParsedLine, 'amountMinor' | 'balanceMinor'>>, backwards: boolean): { fits: number; flipped: number } {
  let fits = 0;
  let flipped = 0;
  for (let i = 1; i < lines.length; i++) {
    const older = backwards ? lines[i]! : lines[i - 1]!;
    const newer = backwards ? lines[i - 1]! : lines[i]!;
    if (older.balanceMinor === null || newer.balanceMinor === null) continue;
    const moved = newer.balanceMinor - older.balanceMinor;
    if (moved === newer.amountMinor) fits += 1;
    else if (moved === -newer.amountMinor) flipped += 1;
  }
  return { fits, flipped };
}

/** ¿El archivo va de lo más nuevo a lo más viejo? Lo dicen las fechas y, si son todas iguales, los saldos. */
export function isNewestFirst(lines: readonly ParsedLine[]): boolean {
  const first = lines[0]?.date ?? '';
  const last = lines.at(-1)?.date ?? '';
  if (first !== last) return first > last;
  const forward = chainOf(lines, false);
  const backward = chainOf(lines, true);
  return backward.fits + backward.flipped > forward.fits + forward.flipped;
}

const sameText = (l: ParsedLine): string => `${l.date}|${l.amountMinor}|${l.reference}|${l.description}`;

/** Quita lo que es seguro que se repite y cuenta lo que solo lo parece. */
function withoutRepeats(lines: ParsedLine[], opening: Minor | null, closing: Minor | null): { lines: ParsedLine[]; dropped: number; kept: number } {
  const total = lines.length;
  // Lo mismo pegado dos veces seguidas.
  const half = total / 2;
  if (total >= 6 && Number.isInteger(half) && lines.slice(0, half).every((l, i) => sameText(l) === sameText(lines[half + i]!) && l.balanceMinor === lines[half + i]!.balanceMinor)) {
    lines = lines.slice(0, half);
  }
  const ids = new Set<string>();
  const rows = new Set<string>();
  lines = lines.filter((l) => {
    if (l.bankId !== null) {
      // Hay bancos que repiten un FITID en movimientos distintos: además tiene que coincidir fecha y monto.
      const id = `${l.bankId}|${l.date}|${l.amountMinor}`;
      if (ids.has(id)) return false;
      ids.add(id);
      return true;
    }
    if (l.balanceMinor === null) return true;
    // Dos compras iguales dejan saldos distintos; la misma fila copiada, el mismo.
    const row = `${sameText(l)}|${l.balanceMinor}`;
    if (rows.has(row)) return false;
    rows.add(row);
    return true;
  });
  const seen = new Set<string>();
  const extra = lines.filter((l) => {
    if (l.bankId !== null || l.balanceMinor !== null) return false;
    const key = sameText(l);
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  });
  if (extra.length > 0 && opening !== null && closing !== null) {
    const sum = sumOf(lines.map((l) => l.amountMinor));
    const spare = sumOf(extra.map((l) => l.amountMinor));
    // Los saldos deciden: si solo cuadran sin las copias, sobran.
    if (sum !== null && spare !== null && spare !== 0 && opening + sum - closing === spare) {
      const drop = new Set(extra);
      lines = lines.filter((l) => !drop.has(l));
      return { lines, dropped: total - lines.length, kept: 0 };
    }
    if (sum !== null && opening + sum === closing) return { lines, dropped: total - lines.length, kept: 0 };
  }
  return { lines, dropped: total - lines.length, kept: extra.length };
}

/** ¿Cuadra el papel? Con saldo en cada línea se sabe además dónde se tuerce y cuáles no comprueba nadie. */
function checkOf(raw: RawStatement, lines: readonly ParsedLine[]): BalanceCheck | null {
  if (raw.paper !== true) return null;
  let running = raw.openingMinor ?? null;
  let missing = 0;
  let steps = 0;
  let broken = 0;
  let at: number | null = null;
  // Las líneas desde el último saldo conocido: si no llega otro, no las comprueba nadie.
  let pending = 0;
  let unchecked = 0;
  lines.forEach((l, i) => {
    pending += 1;
    if (running !== null) running += l.amountMinor;
    if (l.balanceMinor === null) return;
    // Sin saldo del que partir, las de antes del primero quedan sin comprobar.
    if (running === null) unchecked += pending - 1;
    else {
      steps += 1;
      const off = l.balanceMinor - running;
      if (off !== 0) {
        broken += 1;
        at ??= i;
      }
      missing += off;
    }
    pending = 0;
    running = l.balanceMinor;
  });
  let page: number | null = at === null ? null : (lines[at]!.page ?? null);
  const closing = raw.closingMinor ?? null;
  if (closing !== null && running !== null) {
    steps += 1;
    if (closing !== running) {
      broken += 1;
      if (at === null && lines.some((l) => l.balanceMinor !== null)) page = lines.at(-1)?.page ?? null;
    }
    missing += closing - running;
  } else unchecked += pending;
  if (steps === 0 || !Number.isSafeInteger(missing)) return null;
  const pages = new Set([...lines, ...(raw.skipped ?? [])].map((l) => l.page));
  // Sin saldos por línea: una sola página, o la única con algo que no se pudo leer.
  const doubtful = new Set((raw.skipped ?? []).map((s) => s.page));
  if (broken > 0 && page === null) page = (pages.size === 1 ? [...pages][0] : doubtful.size === 1 ? [...doubtful][0] : null) ?? null;
  return { differenceMinor: missing, page, broken, at, unchecked };
}

export function finishStatement(raw: RawStatement): ParsedStatement {
  if (raw.lines.length > MAX_STATEMENT_LINES) throw fileInvalid('too_many_lines', { max: MAX_STATEMENT_LINES });
  let lines = raw.lines
    .filter((l) => l.amountMinor !== 0)
    .map((l) => ({
      ...l,
      description: cleanText(l.description, MAX_DESCRIPTION_LENGTH),
      reference: cleanText(l.reference, MAX_REFERENCE_LENGTH),
      bankId: l.bankId === null ? null : cleanText(l.bankId, 200) || null,
    }));
  if (isNewestFirst(lines)) lines.reverse();
  const unique = withoutRepeats(lines, raw.openingMinor ?? null, raw.closingMinor ?? null);
  // El orden del banco se respeta dentro del día (sort es estable).
  lines = unique.lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const sum = sumOf(lines.map((l) => l.amountMinor));
  if (sum === null) throw fileInvalid('broken', { field: 'amount' });
  const first = lines[0];
  const last = lines.at(-1);
  const chain = chainOf(lines, false);
  const balances = first?.balanceMinor != null && last?.balanceMinor != null && chain.fits >= chain.flipped;
  let openingMinor = raw.openingMinor ?? null;
  let closingMinor = raw.closingMinor ?? null;
  closingMinor ??= balances ? last.balanceMinor : openingMinor === null ? null : openingMinor + sum;
  openingMinor ??= balances ? first.balanceMinor! - first.amountMinor : closingMinor === null ? null : closingMinor - sum;
  for (const v of [openingMinor, closingMinor]) if (v !== null && !Number.isSafeInteger(v)) throw fileInvalid('broken', { field: 'balance' });

  const declared = { from: raw.fromDate ?? null, through: raw.throughDate ?? null };
  const min = (a: IsoDate | null, b: IsoDate | undefined) => (a === null || (b !== undefined && b < a) ? (b ?? a) : a);
  const max = (a: IsoDate | null, b: IsoDate | undefined) => (a === null || (b !== undefined && b > a) ? (b ?? a) : a);

  const skipped = raw.skipped ?? [];
  const notes: StatementNote[] = [...(raw.notes ?? [])];
  if (unique.dropped > 0) notes.push({ code: 'repeated_dropped', count: unique.dropped });
  if (unique.kept > 0) notes.push({ code: 'repeated_kept', count: unique.kept });
  const skippedCount = raw.skippedCount ?? skipped.length;
  if (skippedCount > 0) notes.push({ code: 'rows_skipped', count: skippedCount });
  if ((raw.guessedSigns ?? 0) > 0) notes.push({ code: 'signs_guessed', count: raw.guessedSigns! });
  if (openingMinor !== null && closingMinor !== null && openingMinor + sum !== closingMinor) {
    notes.push({ code: 'balance_mismatch', differenceMinor: closingMinor - openingMinor - sum });
  }
  return {
    format: raw.format,
    account: { number: raw.account?.number ?? null, name: raw.account?.name ?? null, currency: raw.account?.currency ?? null },
    fromDate: min(declared.from, first?.date),
    throughDate: max(declared.through, last?.date),
    throughDeclared: declared.through !== null,
    openingMinor,
    closingMinor,
    lines,
    skipped: skipped.slice(0, MAX_SKIPPED),
    notes,
    table: raw.table ?? null,
    check: checkOf(raw, lines),
  };
}
