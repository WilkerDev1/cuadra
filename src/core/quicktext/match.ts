// Nombres del libro (cuentas y opciones de lista) dentro del texto: sin tildes, en singular o plural y con una errata.
import { editDistance } from '../text';
import type { AccountType, Field, Id } from '../types';
import { fold, overlaps, tokenize, type Token } from './text';
import type { Confidence, Span } from './types';

export interface NameHit extends Span {
  id: Id;
  /** 3: el nombre entero. 2: la palabra que lo distingue, o un sinónimo. 1: parecido. */
  level: 1 | 2 | 3;
}

export const LEVEL_CONFIDENCE: Record<NameHit['level'], Confidence> = { 3: 'high', 2: 'medium', 1: 'low' };

const LINKS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'o', 'u', 'en', 'a', 'al', 'por', 'para', 'con', 'no', 'n']);
/** Palabras que aparecen en muchos nombres y no distinguen ninguno («Pago de préstamo», «Otros gastos»). */
const GENERIC = new Set([
  'compra', 'venta', 'pago', 'gasto', 'ingreso', 'entrada', 'salida', 'cobro', 'otro', 'otra', 'servicio', 'recibido', 'recibida', 'pagada', 'pagado', 'cuenta',
  'fondo', 'cliente', 'proveedor', 'general', 'ocasional', 'extra', 'local', 'dueno', 'contado', 'banco', 'bancaria', 'tarjeta', 'caja', 'credito', 'debito',
  'actividad', 'proyecto', 'trabajo', 'material', 'automatico', 'movil', 'persona', 'salir', 'social', 'profesional', 'casa', 'mes', 'dia', 'anticipo',
  // El trato no dice quién: «Doña Mercedes» no es «Doña Carmen».
  'don', 'dona', 'senor', 'senora', 'sra', 'doctor', 'doctora',
]);

/** No distingue un concepto de otro: «pago», «compra». */
export const isGeneric = (word: string): boolean => GENERIC.has(stem(word));

/** Singular aproximado: basta para comparar «ofrenda» con «Ofrendas». */
const stem = (w: string): string => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
const same = (a: string, b: string): boolean => stem(a) === stem(b);
const close = (typed: string, name: string): boolean =>
  typed.length >= 5 && name.length >= 5 && typed[0] === name[0] && Math.abs(typed.length - name.length) <= 2 && editDistance(typed, name) <= (name.length >= 9 ? 2 : 1);

interface Name {
  id: Id;
  words: string[];
  /** Sin «de», «la»… */
  core: string[];
}
type Index<T> = Map<string, T[]>;
interface Names {
  /** Por la primera palabra del nombre, y por la primera que no es un enlace, en singular. */
  byFirst: Index<Name>;
  byCore: Index<Name>;
  /** La palabra que solo tiene ese nombre. */
  byWord: Map<string, Name>;
  /** Para las erratas, que conservan la primera letra. */
  byLetter: Index<Name>;
  wordsByLetter: Index<{ name: Name; word: string }>;
}
const push = <T>(index: Index<T>, key: string, value: T) => {
  const list = index.get(key);
  if (list === undefined) index.set(key, [value]);
  else list.push(value);
};

/** Un archivo pregunta miles de veces por los mismos nombres: se preparan una vez. */
const prepared = new WeakMap<ReadonlyArray<{ id: Id; label: string }>, Names>();
function prepare(names: ReadonlyArray<{ id: Id; label: string }>): Names {
  const known = prepared.get(names);
  if (known !== undefined) return known;
  const list = names.map((n): Name => {
    const words = tokenize(fold(n.label.normalize('NFC'))).map((t) => t.text);
    return { id: n.id, words, core: words.filter((w) => !LINKS.has(w)) };
  });
  const owners = new Map<string, Set<Id>>();
  for (const n of list) for (const w of n.words) owners.set(stem(w), (owners.get(stem(w)) ?? new Set()).add(n.id));
  const out: Names = { byFirst: new Map(), byCore: new Map(), byWord: new Map(), byLetter: new Map(), wordsByLetter: new Map() };
  for (const n of list) {
    if (n.words.length === 0) continue;
    push(out.byFirst, stem(n.words[0]!), n);
    if (n.words.length <= 3) push(out.byLetter, n.words[0]![0]!, n);
    if (n.core.length < 2) continue;
    if (n.core.length < n.words.length) push(out.byCore, stem(n.core[0]!), n);
    for (const w of n.core) {
      if (w.length < 3 || GENERIC.has(stem(w)) || owners.get(stem(w))!.size > 1) continue;
      out.byWord.set(stem(w), n);
      if (w.length >= 6) push(out.wordsByLetter, w[0]!, { name: n, word: w });
    }
  }
  prepared.set(names, out);
  return out;
}

function sequenceAt(tokens: readonly Token[], at: number, words: readonly string[], fuzzy: boolean): boolean {
  if (at + words.length > tokens.length) return false;
  return words.every((w, k) => {
    const typed = tokens[at + k]!.text;
    return same(typed, w) || (fuzzy && close(typed, w));
  });
}

/** Todas las apariciones de los nombres en el texto (pueden solaparse; ver `best`). `typos`: también con una errata. */
export function findNames(folded: string, within: Span, names: ReadonlyArray<{ id: Id; label: string }>, typos = true): NameHit[] {
  const tokens = tokenize(folded, within);
  const { byFirst, byCore, byWord, byLetter, wordsByLetter } = prepare(names);
  const hits: NameHit[] = [];
  const hit = (n: Name, from: number, count: number, level: NameHit['level']) => hits.push({ id: n.id, start: tokens[from]!.start, end: tokens[from + count - 1]!.end, level });
  tokens.forEach((tok, i) => {
    const key = stem(tok.text);
    const whole = new Set<Name>();
    for (const n of byFirst.get(key) ?? []) {
      if (!sequenceAt(tokens, i, n.words, false)) continue;
      whole.add(n);
      hit(n, i, n.words.length, 3);
    }
    for (const n of byCore.get(key) ?? []) {
      if (whole.has(n) || !sequenceAt(tokens, i, n.core, false)) continue;
      whole.add(n);
      hit(n, i, n.core.length, 3);
    }
    const own = byWord.get(key);
    if (own !== undefined) hit(own, i, 1, 2);
    if (!typos) return;
    for (const n of byLetter.get(tok.text[0]!) ?? []) if (!whole.has(n) && sequenceAt(tokens, i, n.words, true)) hit(n, i, n.words.length, 1);
    for (const { name, word } of wordsByLetter.get(tok.text[0]!) ?? []) if (!same(tok.text, word) && close(tok.text, word)) hit(name, i, 1, 1);
  });
  return hits;
}

/** Las opciones de un campo que el texto nombra. Una persona, solo si no hay duda de que es ella. */
export function namesOf(f: Pick<Field, 'role'>, options: ReadonlyArray<{ id: Id; label: string }>, folded: string, within: Span): NameHit[] {
  const hits = findNames(folded, within, options, f.role !== 'contact');
  return f.role === 'category' ? [...hits, ...findCategoryWords(folded, within, options)] : hits;
}

/** El mejor hallazgo: más nivel y, a igualdad, más largo. `null` si dos nombres distintos empatan. */
export function best(hits: readonly NameHit[]): NameHit | null {
  const rank = (h: NameHit) => h.level * 1_000 + (h.end - h.start);
  const sorted = [...hits].sort((a, b) => rank(b) - rank(a) || a.start - b.start);
  const top = sorted[0];
  if (top === undefined) return null;
  return sorted.some((h) => h.id !== top.id && h.level === top.level && !(overlaps(h, top) && h.end - h.start < top.end - top.start)) ? null : top;
}

/** Quita los hallazgos contenidos en otro mejor («Caja» dentro de «Caja chica»). */
export function dropCovered(hits: readonly NameHit[]): NameHit[] {
  return hits.filter((h) => !hits.some((o) => o !== h && overlaps(o, h) && (o.level > h.level || (o.level === h.level && o.end - o.start > h.end - h.start))));
}

// ── Cuentas ───────────────────────────────────────────────────────────────────────────

/** Palabras corrientes que son también nombres típicos de cuenta: piden un conector («con Caja», no «una caja»). */
const COMMON = new Set(['caja', 'banco', 'tarjeta', 'efectivo', 'ahorro', 'cartera', 'bolsillo', 'cuenta', 'general', 'principal', 'negocio', 'casa', 'personal']);
const FROM = new Set(['con', 'desde', 'de', 'del', 'usando', 'mediante']);
const TO = new Set(['a', 'al', 'hacia', 'para']);
const NEUTRAL = new Set(['en', 'por']);
const ARTICLES = new Set(['la', 'el', 'mi', 'cuenta', 'cta', 'nuestra', 'tu', 'su']);

export interface AccountHit extends NameHit {
  role: 'from' | 'to' | 'plain';
  /** El conector exacto («con», «desde», «de»…), para distinguir «pagué la tarjeta» de «pagué con la tarjeta». */
  link: string | null;
  /** Con el conector incluido. */
  full: Span;
}

const TYPE_WORDS: ReadonlyArray<{ word: RegExp; types: readonly AccountType[] }> = [
  { word: /^(?:efectivo|cash)$/, types: ['cash', 'wallet'] },
  { word: /^tarjetas?$/, types: ['card'] },
  { word: /^(?:banco|cajero)$/, types: ['bank'] },
  { word: /^ahorros?$/, types: ['savings'] },
];

/** `settles`: verbos de pagar («pagué», «abono»); lo que nombran justo después es lo pagado, no con qué se pagó. */
export function findAccounts(folded: string, within: Span, accounts: ReadonlyArray<{ id: Id; name: string; type: AccountType }>, settles: readonly Span[] = []): AccountHit[] {
  const tokens = tokenize(folded, within);
  const names = findNames(folded, within, accounts.map((a) => ({ id: a.id, label: a.name })));
  // «en efectivo», «con la tarjeta»: si solo hay una cuenta de ese tipo, es esa.
  for (const tok of tokens) {
    for (const t of TYPE_WORDS) {
      if (!t.word.test(tok.text)) continue;
      const of = accounts.filter((a) => t.types.includes(a.type));
      if (of.length === 1 && !names.some((n) => n.level >= 2 && overlaps(n, tok))) names.push({ id: of[0]!.id, start: tok.start, end: tok.end, level: 2 });
    }
  }
  const out: AccountHit[] = [];
  for (const h of dropCovered(names)) {
    const first = tokens.findIndex((t) => t.start === h.start);
    let i = first - 1;
    let start = h.start;
    let link: string | null = null;
    const joined = (k: number) => /^[ :]+$/.test(folded.slice(tokens[k]!.end, tokens[k + 1]?.start ?? h.start));
    while (i >= 0 && ARTICLES.has(tokens[i]!.text) && joined(i)) {
      start = tokens[i]!.start;
      i -= 1;
    }
    const w = i >= 0 && joined(i) ? tokens[i]!.text : undefined;
    if (w !== undefined && (FROM.has(w) || TO.has(w) || NEUTRAL.has(w))) {
      link = w;
      start = tokens[i]!.start;
    }
    // «pagué la tarjeta», «abono a la tarjeta»: el verbo de pagar la señala como destino.
    const object = settles.some((v) => /^ $/.test(folded.slice(v.end, start)));
    const words = tokens.filter((t) => t.start >= h.start && t.end <= h.end).map((t) => t.text);
    const common = words.length === 1 && (COMMON.has(stem(words[0]!)) || TYPE_WORDS.some((t) => t.word.test(words[0]!)));
    const prev = folded.slice(within.start, start).trimEnd().at(-1);
    const tail = folded.slice(h.end, within.end);
    const closed = /^ *(?:$|[\n,;.|)])/.test(tail);
    // «gasolina 1,000 tarjeta»: justo tras el monto, al final. «compré 100 cajas» no.
    const afterAmount = closed && !words[0]!.endsWith('s') && /[\d.,]{3,} *$/.test(folded.slice(within.start, start));
    const alone = afterAmount || (closed && (prev === undefined || /[\n,;|(:]/.test(prev)));
    const noun = /^ (?:de|para) [a-z]/.test(tail) && link !== 'con' && link !== 'desde';
    if (link === null && !alone && !object && common) continue;
    if (common && noun && !(link === 'de' && /^ (?:a|al|hacia|para) /.test(tail))) continue;
    if (h.level === 1 && link === null && !alone && !object) continue;
    const settled = object && (link === null || TO.has(link) || link === 'de');
    const role = settled ? 'to' : link === null || NEUTRAL.has(link) ? 'plain' : FROM.has(link) ? 'from' : 'to';
    out.push({ ...h, role, link, full: { start, end: h.end } });
  }
  return out.sort((a, b) => a.start - b.start);
}

// ── Sinónimos de gastos e ingresos corrientes ─────────────────────────────────────────

/** Palabra escrita → raíces con las que suele llamarse la categoría. Solo se usa si una única opción la contiene o se llama así. */
export const CATEGORY_WORDS: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
  [/^(?:luz|electricidad|energia)$/, ['electricidad', 'luz', 'energia']],
  [/^(?:gasolina|gasoil|combustible|diesel|taxi|uber|pasajes?|guagua|bus)$/, ['combustible', 'transporte', 'gasolina']],
  [/^(?:renta|alquiler|arriendo)$/, ['alquiler', 'renta', 'arriendo']],
  [/^(?:internet|wifi)$/, ['internet']],
  [/^(?:telefono|celular)$/, ['telefono', 'telefonia']],
  [/^(?:sueldos?|nomina|salarios?|quincena)$/, ['nomina', 'salario', 'sueldo']],
  [/^(?:super|supermercado|compras)$/, ['supermercado', 'comida', 'alimentacion']],
  [/^(?:medicinas?|medicamentos?|farmacia|doctor|medico|consulta)$/, ['salud', 'farmacia', 'medicina']],
  [/^(?:almuerzo|cena|desayuno|restaurante|comida)$/, ['restaurante', 'comida', 'alimentacion']],
  [/^(?:mercancia|mercaderia)$/, ['mercancia', 'mercaderia', 'inventario']],
  [/^(?:reparacion|reparaciones|arreglo|mantenimiento)$/, ['mantenimiento', 'reparacion']],
  [/^(?:vendi|vendimos|ventas?)$/, ['ventas', 'venta']],
  [/^(?:diezmos?)$/, ['diezmo']],
  [/^(?:ofrendas?)$/, ['ofrenda']],
  [/^(?:comision|comisiones)$/, ['comision']],
  [/^(?:impuestos?|itbis|iva|isr)$/, ['impuesto']],
];

export function findCategoryWords(folded: string, within: Span, options: ReadonlyArray<{ id: Id; label: string }>): NameHit[] {
  const labels = options.map((o) => ({ id: o.id, words: tokenize(fold(o.label.normalize('NFC'))).map((t) => stem(t.text)) }));
  const out: NameHit[] = [];
  for (const tok of tokenize(folded, within)) {
    const roots = CATEGORY_WORDS.find(([re]) => re.test(tok.text))?.[1];
    if (roots === undefined) continue;
    for (const root of roots) {
      const having = labels.filter((l) => l.words.includes(stem(root)));
      if (having.length === 0) continue;
      // «Ventas» gana a «Cobros de ventas a crédito».
      const whole = having.filter((l) => l.words.length === 1);
      const of = whole.length === 1 ? whole : having;
      if (of.length === 1) out.push({ id: of[0]!.id, start: tok.start, end: tok.end, level: 2 });
      break;
    }
  }
  return out;
}
