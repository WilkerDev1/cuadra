// Qué hacer con una línea del banco que no tiene movimiento en el libro. Puro: los candidatos llegan por parámetro.
// En orden: un fijo pendiente, el abono de una deuda, lo que se hizo la última vez con esa descripción y, si no hay
// nada de eso, un movimiento con el texto del banco. Solo propone; crea quien acepta.
import { diffDays } from '../dates';
import { conceptKey, type FillWhy } from '../autofill';
import type { FieldValues, Id, IsoDate, Minor } from '../types';
import { sharedWords, wordsOf, type MatchLine } from './match';

/** Una fecha pendiente de un fijo, vista desde la cuenta que se concilia. */
export interface PendingCandidate {
  scheduleId: Id;
  dueDate: IsoDate;
  date: IsoDate;
  description: string;
  /** Con signo para esta cuenta. */
  amountMinor: Minor;
  estimate: boolean;
}
export interface DebtCandidate {
  debtId: Id;
  /** Nombre de la deuda y de su contacto. */
  names: string[];
  /** 1: me abonan (entra); −1: abono yo (sale). */
  sign: 1 | -1;
  balanceMinor: Minor;
  dueDate: IsoDate | null;
}
/** Una transferencia hecha antes con una descripción. El primero de la lista es el más reciente. */
export interface TransferCandidate {
  /** La del banco (si viene de una conciliación) o la del libro. */
  text: string;
  sign: 1 | -1;
  description: string;
  otherAccountId: Id;
  last: string;
}
/** Con qué se anota una línea que no encaja con nada: lo que dice el mismo motor que rellena el formulario. */
export interface MovementFill {
  /** Cómo se llama en el libro, si ya se anotó antes. */
  concept: string | null;
  values: FieldValues;
  /** Los impuestos de siempre. Solo se proponen: se anotan si la persona los acepta. */
  taxIds: Id[];
  why: FillWhy | null;
  /** Cuándo se anotó por última vez ese mismo texto como entrada o como gasto. */
  last: string | null;
}

export type LineProposal =
  | { as: 'schedule'; scheduleId: Id; dueDate: IsoDate; description: string; expectedMinor: Minor; sameAmount: boolean }
  | { as: 'debt'; debtId: Id; name: string; balanceMinor: Minor }
  | { as: 'transfer'; otherAccountId: Id; description: string }
  | { as: 'movement'; description: string; values: FieldValues; taxIds: Id[]; from: 'habit' | 'bank'; why: FillWhy | null };

const DAYS_BEFORE = 5;
const DAYS_AFTER = 7;
/** Lo que puede variar un fijo que se marcó como estimado (la luz, el agua). */
const ESTIMATE_PERCENT = 35;

/** «COMPRA SUPERMERCADO EL SOL» → «Compra supermercado el sol»; lo que ya trae minúsculas se deja. */
export function readable(text: string): string {
  if (text !== text.toUpperCase()) return text;
  const lower = text.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function pendingScore(line: MatchLine, words: readonly string[], p: PendingCandidate): number | null {
  if (Math.sign(p.amountMinor) !== Math.sign(line.amountMinor)) return null;
  const delay = diffDays(line.date, p.date);
  if (delay < -DAYS_BEFORE || delay > DAYS_AFTER) return null;
  const same = p.amountMinor === line.amountMinor;
  const shared = sharedWords(words, wordsOf(p.description)).length;
  if (!same) {
    const gap = Math.abs(p.amountMinor - line.amountMinor);
    // Con un estimado hace falta algo más que un monto cercano.
    if (!p.estimate || gap * 100 > Math.abs(p.amountMinor) * ESTIMATE_PERCENT || (shared === 0 && Math.abs(delay) > 3)) return null;
  }
  return (same ? 50 : 20) + 15 * Math.min(2, shared) - 2 * Math.abs(delay);
}

export function proposeForLines(
  lines: readonly MatchLine[],
  candidates: { pending: readonly PendingCandidate[]; debts: readonly DebtCandidate[]; transfers: readonly TransferCandidate[] },
  fillOf: (line: MatchLine) => MovementFill,
): Map<string, LineProposal> {
  const out = new Map<string, LineProposal>();
  const words = new Map(lines.map((l) => [l.id, wordsOf(l.description)]));

  // Fijos: cada fecha se propone para una sola línea, la que mejor encaja.
  const scored = lines.flatMap((line) =>
    candidates.pending.flatMap((p) => {
      const score = pendingScore(line, words.get(line.id)!, p);
      return score === null ? [] : [{ line, p, score }];
    }),
  );
  scored.sort((a, b) => b.score - a.score || a.line.ord - b.line.ord || (a.p.date < b.p.date ? -1 : a.p.date > b.p.date ? 1 : a.p.scheduleId < b.p.scheduleId ? -1 : 1));
  const used = new Set<string>();
  for (const { line, p } of scored) {
    const key = `${p.scheduleId}|${p.dueDate}`;
    if (out.has(line.id) || used.has(key)) continue;
    used.add(key);
    out.set(line.id, { as: 'schedule', scheduleId: p.scheduleId, dueDate: p.dueDate, description: p.description, expectedMinor: Math.abs(p.amountMinor), sameAmount: p.amountMinor === line.amountMinor });
  }

  // Deudas: hace falta su nombre en la línea. Un monto que coincide no basta para tocar la cuenta de otra persona.
  const left = new Map(candidates.debts.map((d) => [d.debtId, d.balanceMinor]));
  const debts = candidates.debts.map((d) => ({ d, names: d.names.map(wordsOf).filter((n) => n.length > 0) }));
  for (const line of lines) {
    if (out.has(line.id)) continue;
    const size = Math.abs(line.amountMinor);
    const own = words.get(line.id)!;
    const fits = debts
      .filter(({ d }) => d.sign === Math.sign(line.amountMinor) && size <= left.get(d.debtId)!)
      .map(({ d, names }) => ({ d, hits: Math.max(0, ...names.map((n) => (sharedWords(n, own).length >= Math.min(2, n.length) ? sharedWords(n, own).length : 0))) }))
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits || Number(b.d.balanceMinor === size) - Number(a.d.balanceMinor === size));
    const best = fits[0];
    // Dos deudas que encajan igual: no está claro, no se propone.
    if (best === undefined || (fits[1]?.hits === best.hits && (fits[1].d.balanceMinor === size) === (best.d.balanceMinor === size))) continue;
    left.set(best.d.debtId, left.get(best.d.debtId)! - size);
    out.set(line.id, { as: 'debt', debtId: best.d.debtId, name: best.d.names[0]!, balanceMinor: best.d.balanceMinor });
  }

  // Lo que se hizo la última vez con esa descripción: una transferencia, o lo que diga el motor de propuestas.
  const exact = new Map<string, TransferCandidate>();
  const byWord = new Map<string, Array<{ t: TransferCandidate; words: string[] }>>();
  for (const t of candidates.transfers) {
    const key = conceptKey(t.text);
    if (key !== '' && !exact.has(`${t.sign}|${key}`)) exact.set(`${t.sign}|${key}`, t);
    const own = wordsOf(t.text);
    if (own.length === 0) continue;
    const list = byWord.get(own[0]!);
    if (list === undefined) byWord.set(own[0]!, [{ t, words: own }]);
    else if (list.length < 50) list.push({ t, words: own });
  }
  for (const line of lines) {
    if (out.has(line.id)) continue;
    const sign = line.amountMinor > 0 ? 1 : -1;
    const own = words.get(line.id)!;
    const fill = fillOf(line);
    const same = exact.get(`${sign}|${conceptKey(line.description)}`);
    // La misma descripción o, si no se ha anotado nunca, una cuyas palabras están todas en la línea; gana la que más dice.
    const transfer = same !== undefined
      ? fill.last === null || same.last > fill.last ? same : undefined
      : fill.last !== null ? undefined : own.flatMap((w) => byWord.get(w) ?? [])
        .filter((x) => x.t.sign === sign && x.words.every((w) => own.includes(w)))
        .sort((a, b) => b.words.length - a.words.length)[0]?.t;
    if (transfer !== undefined) out.set(line.id, { as: 'transfer', otherAccountId: transfer.otherAccountId, description: transfer.description });
    else out.set(line.id, { as: 'movement', description: fill.concept ?? readable(line.description), values: fill.values, taxIds: fill.taxIds, from: fill.why === null ? 'bank' : 'habit', why: fill.why });
  }
  return out;
}
