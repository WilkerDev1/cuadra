// Encontrar por nombre y por cómo lo diría la gente, sin tildes: lo usan el buscador de Ajustes y el general.
import { editDistance, normalizeSearch } from '../../core/text';

/** No dicen nada de lo que se busca. */
const FILLER = new Set('a al el la los las lo de del en con sin por para que se me mi mis un una y o e como donde quiero puedo'.split(' '));
/** Verbos de quien viene a ajustar algo: ayudan si aparecen, pero su falta no descarta («quitar facturas», «cambiar logo»). */
const ASKING = new Set('cambiar cambio poner quitar activar desactivar apagar encender ver elegir configurar modificar editar usar ajustar ajustes hacer borrar nuevo nueva'.split(' '));

const wordsOf = (text: string): string[] => normalizeSearch(text).split(/[^\p{L}\p{N}/+.-]+/u).filter(Boolean);
/** Raíz de andar por casa: «facturas» y «factura», «bloqueo» y «bloquear» se quedan igual. */
const stem = (word: string): string => (word.length < 5 ? word : word.replace(/(?:ciones|cion|ando|iendo|ar|er|ir|es|s)$/, '').replace(/[aeo]+$/, ''));

/** 0 si no se parecen; más, cuanto mejor. */
function near(term: string, word: string): number {
  if (word === term) return 4;
  if (word.startsWith(term)) return 3;
  if (term.length < 4) return 0;
  const [a, b] = [stem(term), stem(word)];
  if (a.length >= 3 && a === b) return 2;
  if (word.includes(term)) return 1;
  return term.length >= 5 && Math.abs(word.length - term.length) <= 1 && editDistance(term, word) === 1 ? 1 : 0;
}
const best = (term: string, words: readonly string[]): number => words.reduce((m, w) => Math.max(m, near(term, w)), 0);

/** Lo que dice algo de lo escrito. Si todo es relleno, todo. */
function termsOf(query: string): string[] {
  const all = wordsOf(query);
  const telling = all.filter((w) => !FILLER.has(w));
  return telling.length === 0 ? all : telling;
}
const optional = (term: string, terms: readonly string[]): boolean => ASKING.has(term) && terms.some((other) => !ASKING.has(other));

export interface Matchable {
  label: string;
  /** Otras maneras de decirlo, separadas por comas. */
  words?: string | undefined;
  /** Dónde está. Ayuda a desempatar y casi nada más. */
  path?: string | undefined;
}

/** Puntuación de una entrada para una búsqueda. 0: no es. Todo lo que diga algo tiene que aparecer. */
export function matchScore(item: Matchable, query: string): number {
  const terms = termsOf(query);
  if (terms.length === 0) return 1;
  const label = wordsOf(item.label);
  const words = wordsOf(item.words ?? '');
  const path = wordsOf(item.path ?? '');
  let total = 0;
  for (const term of terms) {
    const score = Math.max(best(term, label) * 3, best(term, words) * 2, best(term, path));
    if (score === 0 && !optional(term, terms)) return 0;
    total += score;
  }
  // Dicho tal cual: «modo oscuro» antes que cualquier cosa con «modo».
  const said = terms.join(' ');
  const phrases = [item.label, ...(item.words ?? '').split(',')].map((p) => wordsOf(p).filter((w) => !FILLER.has(w)).join(' '));
  if (phrases.includes(said)) total += 10;
  else if (normalizeSearch(item.label).startsWith(normalizeSearch(query))) total += 4;
  return total;
}

/** Las que coinciden, de mejor a peor; a igualdad, en el orden en que venían. */
export function rank<T>(items: readonly T[], query: string, as: (item: T) => Matchable, limit = Infinity): T[] {
  return items
    .map((item, i) => ({ item, i, score: matchScore(as(item), query) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((r) => r.item);
}

export interface Reason {
  /** Los trozos del nombre que coinciden, para señalarlos: `[desde, hasta)`. */
  marks: Array<[start: number, end: number]>;
  /** Lo que el nombre no dice: la otra manera de decirlo por la que se la encontró. */
  via: string | null;
  /** El nombre dice todo lo escrito. */
  named: boolean;
}

/** Por qué coincide una entrada que `matchScore` dio por buena. */
export function matchReason(item: Matchable, query: string): Reason {
  const terms = termsOf(query);
  const label = [...item.label.matchAll(/[\p{L}\p{N}\p{M}/+.-]+/gu)].map((m) => ({ at: m.index, raw: m[0], word: normalizeSearch(m[0]) }));
  const phrases = (item.words ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  const marks: Reason['marks'] = [];
  let via: string | null = null;
  let named = true;
  for (const term of terms) {
    const top = best(term, label.map((l) => l.word));
    if (top > 0) {
      for (const { at, raw, word } of label) {
        if (near(term, word) !== top) continue;
        // Se señala lo escrito; si lo que se parece es la palabra entera («bloqueo», «Bloquear»), entera.
        const from = word.length === raw.length ? word.indexOf(term) : -1;
        marks.push(from < 0 ? [at, at + raw.length] : [at + from, at + from + term.length]);
      }
      continue;
    }
    if (optional(term, terms)) continue;
    named = false;
    const hidden = phrases.map((phrase) => ({ phrase, score: best(term, wordsOf(phrase)) })).sort((a, b) => b.score - a.score)[0];
    if (via === null && hidden !== undefined && hidden.score > 0) via = hidden.phrase;
  }
  marks.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { marks: joined(marks), via, named };
}

/** Sin trozos pisados: «fac» y «factura» en la misma palabra son uno. */
export function joined(marks: Reason['marks']): Reason['marks'] {
  const out: Reason['marks'] = [];
  for (const [start, end] of marks) {
    const last = out.at(-1);
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}
