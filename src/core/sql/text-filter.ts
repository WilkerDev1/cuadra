// El texto de un filtro, en SQL. Es la única regla de «qué coincide con lo escrito»: la usan la lista de Movimientos,
// los informes, las acciones en bloque y el buscador, así que lo que sale en uno sale en los otros.
// Cada trozo acota; cada uno se busca en la descripción y las notas, la cuenta, las opciones de los campos (categorías,
// personas y sus datos), los campos de texto y los comprobantes, o por lo que dice (monto o fecha). Lo que se lee como
// fecha o monto puede ser parte de un nombre («Julio Peña», «Caja 2»): también se mira en ellos, por palabras enteras.
import type { PeriodRules } from '../dates';
import { clipSearch, mayBeName, readAsName, readQuery, type QueryPiece } from '../search/read';
import { normalizeSearch } from '../text';
import type { IsoDate } from '../types';

export interface TextSql {
  /** Alias de transactions. */
  t: string;
  /** Marcador del espacio (':f0'). */
  ws: string;
  today: IsoDate;
  /** Cómo cuenta el espacio sus meses y semanas. */
  rules?: PeriodRules | undefined;
  /** Registra un parámetro y devuelve su marcador. */
  add(value: string | number): string;
  /** Ya se miró: nada se llama como todo lo escrito, y la consulta no vuelve a preguntarlo. */
  unnamed?: boolean | undefined;
}

const CLASSES: Record<string, string> = { a: 'aAáÁàÀäÄâÂ', e: 'eEéÉèÈëËêÊ', i: 'iIíÍìÌïÏîÎ', o: 'oOóÓòÒöÖôÔ', u: 'uUúÚùÙüÜûÛ', n: 'nNñÑ', c: 'cCçÇ' };

const literal = (ch: string): string => (ch === '*' || ch === '?' || ch === '[' ? `[${ch}]` : ch);

/** Patrón GLOB de `term` (ya sin tildes y en minúsculas), con o sin tildes y mayúsculas. */
const accented = (term: string): string =>
  [...term].map((ch) => (CLASSES[ch] !== undefined ? `[${CLASSES[ch]}]` : /[a-z]/.test(ch) ? `[${ch}${ch.toUpperCase()}]` : literal(ch))).join('');

/** Lo que no es parte de una palabra. */
const EDGE = `[^0-9${Object.values(CLASSES).join('')}bBdDfFgGhHjJkKlLmMpPqQrRsStTvVwWxXyYzZ]`;

/**
 * Sin las tildes sueltas, por si el nombre llegó descompuesto (NFD). Si todo es ASCII no puede llevarlas, y se ahorran
 * cuatro `replace` por valor: las referencias y los comprobantes son miles y se miran en cada búsqueda.
 */
export const bare = (column: string): string =>
  `CASE WHEN length(${column}) = octet_length(${column}) THEN ${column} ELSE replace(replace(replace(replace(${column}, char(768), ''), char(769), ''), char(771), ''), char(776), '') END`;

/** Cómo se compara un nombre: la condición sobre su columna. */
type Has = (column: string) => string;

const inside = (term: string, { add }: TextSql): Has => {
  const glob = add(`*${accented(term)}*`);
  return (column) => `${bare(column)} GLOB ${glob}`;
};

/** Con todas estas palabras, enteras: «julio» no encuentra «Julián». */
const whole = (words: readonly string[], { add }: TextSql): Has => {
  const globs = words.map((w) => ({
    glob: add(`*${EDGE}${accented(w)}${EDGE}*`),
    // Un número no lleva tildes ni mayúsculas: `instr` descarta casi todos los nombres sin mirar el patrón.
    digits: /^\d+$/.test(w) ? add(w) : null,
  }));
  return (column) => globs.map(({ glob, digits }) => `${digits === null ? '' : `instr(${column}, ${digits}) > 0 AND `}' ' || ${bare(column)} || ' ' GLOB ${glob}`).join(' AND ');
};

/** Los movimientos de una cuenta, una opción o una persona cuyo nombre cumple `has`. `tax`: el final de un documento. */
function namesSql(has: Has, { t, ws }: TextSql, tax: string | null = null): string[] {
  const contact = `SELECT k.option_id FROM contacts k WHERE k.workspace_id = ${ws} AND (${has('k.legal_name')}${tax === null ? '' : ` OR replace(replace(k.tax_id, '-', ''), ' ', '') LIKE ${tax}`})`;
  const options = `SELECT o.id FROM field_options o JOIN fields f ON f.id = o.field_id LEFT JOIN field_options c ON c.id = o.merged_into_id
    WHERE f.workspace_id = ${ws} AND ((${has('o.label')}) OR (${has('c.label')}) OR o.id IN (${contact}))
    UNION SELECT m.merged_into_id FROM field_options m JOIN fields g ON g.id = m.field_id WHERE g.workspace_id = ${ws} AND m.merged_into_id IS NOT NULL AND (${has('m.label')})`;
  return [
    `${t}.account_id IN (SELECT a.id FROM accounts a WHERE a.workspace_id = ${ws} AND (${has('a.name')}))`,
    `${t}.id IN (SELECT v.transaction_id FROM transaction_field_values v WHERE v.value_option_id IN (${options}))`,
  ];
}

/** ¿Hay alguna cuenta, opción o persona con un nombre así? SQLite lo mira una vez por consulta, no en cada fila. */
const anyNamed = (has: Has, ws: string): string => `EXISTS (SELECT 1 FROM accounts a WHERE a.workspace_id = ${ws} AND (${has('a.name')})
    UNION ALL SELECT 1 FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ${ws} AND (${has('o.label')})
    UNION ALL SELECT 1 FROM contacts k WHERE k.workspace_id = ${ws} AND (${has('k.legal_name')}))`;

/**
 * Lo que se lee como fecha, monto o letra, como parte de un nombre: casi nunca lo es, y entonces no cuesta nada.
 * `beside`: el nombre lleva además alguna de estas palabras («Caja 2», no el «Cliente 2» de «juana 2»).
 */
const partOfName = (words: readonly string[], sql: TextSql, beside: readonly string[] = []): string => {
  const all = whole(words, sql);
  const near = beside.map((w) => inside(w, sql));
  const has: Has = near.length === 0 ? all : (column) => `${all(column)} AND (${near.map((n) => n(column)).join(' OR ')})`;
  return `(${anyNamed(has, sql.ws)} AND (${namesSql(has, sql).join(' OR ')}))`;
};

/** En el concepto y las notas. Ya están en minúsculas y sin tildes, como lo buscado: `instr` basta y cuesta menos que `LIKE`. */
const written = (term: string, { t, add }: TextSql): string => `instr(${t}.search_text, ${add(term)}) > 0`;

/**
 * `names`: se busca también dentro de los nombres (la cuenta, las opciones y las personas). `beside`: las demás palabras
 * escritas.
 */
function wordSql(term: string, sql: TextSql, names: boolean, beside: readonly string[] = []): string[] {
  const { t, ws, add } = sql;
  const text = written(term, sql);
  // Una sola letra está dentro de casi todos los nombres: en ellos solo cuenta suelta y junto a lo demás («Caja B»).
  if (term.length < 2) return names && beside.length > 0 ? [text, partOfName([term], sql, beside)] : [text];
  const has = inside(term, sql);
  const number = term.replace(/[-\s]/g, '');
  // Un número de documento, entero o por el final.
  const ending = /^[a-z]{0,3}\d{3,}$/.test(number) ? add(`%${number}`) : null;
  const out = [text];
  if (names) out.push(...namesSql(has, sql, ending));
  out.push(`${t}.id IN (SELECT v.transaction_id FROM transaction_field_values v
    WHERE v.field_id IN (SELECT f.id FROM fields f WHERE f.workspace_id = ${ws} AND f.type = 'text') AND v.value_text IS NOT NULL AND ${has('v.value_text')})`);
  if (ending !== null) {
    const voucher = (column: string, from: string) =>
      `SELECT ${column} FROM vouchers vc JOIN voucher_links vl ON vl.voucher_id = vc.id ${from} WHERE vc.workspace_id = ${ws} AND vc.voided_at IS NULL AND vc.number LIKE ${ending} AND ${column} IS NOT NULL`;
    out.push(`${t}.id IN (${voucher('vl.transaction_id', '')} UNION ALL ${voucher('de.transaction_id', 'JOIN debt_entries de ON de.id = vl.debt_entry_id')})`);
  }
  return out;
}

function amountSql(piece: Extract<QueryPiece, { type: 'amount' }>, { t, ws, add }: TextSql): string {
  const scale = `(SELECT CASE w.minor_digits WHEN 0 THEN 1 WHEN 3 THEN 1000 ELSE 100 END FROM workspaces w WHERE w.id = ${ws})`;
  const whole = `${add(piece.whole)} * ${scale}`;
  if (piece.frac === '') return `${t}.amount_minor BETWEEN ${whole} AND ${whole} + ${scale} - 1`;
  return `${t}.amount_minor = ${whole} + ${add(Number(piece.frac))} * ${scale} / ${add(10 ** piece.frac.length)}`;
}

/** En el concepto y las notas, con las palabras enteras: «mayo» no encuentra «Mayorista». `instr` descarta antes casi todas las filas. */
const wholeWritten = (words: readonly string[], { t, add }: TextSql): string =>
  words.map((w) => `instr(${t}.search_text, ${add(w)}) > 0 AND ' ' || ${t}.search_text || ' ' GLOB ${add(`*[^a-z0-9]${[...w].map(literal).join('')}[^a-z0-9]*`)}`).join(' AND ');

function dateSql(piece: Extract<QueryPiece, { type: 'date' }>, sql: TextSql): string[] {
  const { t, add } = sql;
  return [`${t}.date BETWEEN ${add(piece.from)} AND ${add(piece.to)}`, `(${wholeWritten(piece.terms, sql)})`, partOfName(piece.terms, sql)];
}

/** `beside`: las palabras escritas; con ellas, un número puede ser parte de un nombre («Mil Sabores», «Caja 2 gastos»). */
function pieceSql(piece: QueryPiece, sql: TextSql, beside: readonly string[]): string {
  if (piece.type === 'date') return `(${dateSql(piece, sql).join(' OR ')})`;
  if (piece.type === 'amount') {
    // Un número no se busca dentro de los nombres («500» no es «Cliente 1500»): en ellos, entero. Con separador de miles
    // solo se escribe en los textos: las referencias y los comprobantes van sin él.
    const plain = piece.terms.find((term) => /^\d+(\.\d+)?$/.test(term)) ?? piece.terms[0]!;
    const grouped = piece.terms.filter((term) => term !== plain).map((term) => written(term, sql));
    const name = beside.length === 0 ? [] : [partOfName([piece.terms[0]!], sql, beside)];
    return `(${[amountSql(piece, sql), ...wordSql(plain, sql, false), ...grouped, ...name].join(' OR ')})`;
  }
  if (piece.whole) return `(${wholeWritten(piece.terms, sql)} OR ${partOfName(piece.terms, sql)})`;
  return `(${piece.terms.flatMap((term) => wordSql(term, sql, true, beside)).join(' OR ')})`;
}

/** El nombre entero, escrito así. */
const exactly = (text: string, { add }: Pick<TextSql, 'add'>): Has => {
  const glob = add(accented(normalizeSearch(clipSearch(text))));
  return (column) => `${bare(column)} GLOB ${glob}`;
};

/** ¿Hay una cuenta, una opción o una persona que se llame exactamente así? Devuelve una condición de SQL. */
export const namedSql = (text: string, sql: Pick<TextSql, 'ws' | 'add'>): string => anyNamed(exactly(text, sql), sql.ws);

/** Lo que antes descarta una fila, primero: comparar una fecha o un monto no cuesta nada; mirar nombres, sí. */
const COST: Record<QueryPiece['type'], number> = { date: 0, amount: 1, word: 2 };

export const byCost = (pieces: readonly QueryPiece[]): QueryPiece[] => [...pieces].sort((a, b) => COST[a.type] - COST[b.type]);

/** Las condiciones de estos trozos, una por trozo y en su orden. */
export const pieceConditions = (pieces: readonly QueryPiece[], sql: TextSql): string[] => {
  const words = mayBeName(pieces) ? pieces.flatMap((p) => (p.type === 'word' && p.terms[0]!.length > 1 ? [p.terms[0]!] : [])) : [];
  return pieces.map((piece) => pieceSql(piece, sql, words));
};

/** Lo que hace falta para decidir entre las dos lecturas de «Caja 2 marzo» (`readAsName`). */
function readings(name: readonly QueryPiece[], sql: TextSql) {
  const all = (pieces: readonly QueryPiece[], t: string): string => pieceConditions(byCost(pieces), { ...sql, t }).map((c) => `(${c})`).join(' AND ');
  const some = (pieces: readonly QueryPiece[]): string =>
    `EXISTS (SELECT 1 FROM transactions x NOT INDEXED WHERE x.workspace_id = ${sql.ws} AND x.status = 'active' AND ${all(pieces, 'x')})`;
  /** ¿Completa el número el nombre de una cuenta, una persona o una categoría? */
  const completes = `(${name.flatMap((p) => (p.type === 'word' && p.whole ? [anyNamed(whole(p.terms, sql), sql.ws)] : [])).join(' OR ')})`;
  return { all, some, completes };
}

/**
 * ¿Manda el nombre sobre la fecha? Sí si completa el de algo del libro, o si con la fecha no hay ningún movimiento y sin
 * ella sí. Devuelve una condición de SQL: la misma regla con la que `textConditions` elige.
 */
export function nameWinsSql(date: readonly QueryPiece[], name: readonly QueryPiece[], sql: TextSql): string {
  const { some, completes } = readings(name, sql);
  return `(${completes} OR (NOT ${some(date)} AND ${some(name)}))`;
}

/**
 * Las condiciones de lo escrito: una por trozo. Si trae un número y es, entero, el nombre de algo, una sola: «Caja 2» es
 * esa caja y no «caja» con un dos en cualquier parte. Y si un número y un mes pueden ser un día o un nombre y su mes, va
 * una sola con las dos lecturas: la del nombre si `nameWinsSql`, y si no, la de la fecha.
 */
export function textConditions(input: string, sql: TextSql): string[] {
  const text = clipSearch(input);
  const pieces = byCost(readQuery(text, sql.today, sql.rules));
  const name = readAsName(text, sql.today, sql.rules);
  let conditions: string[];
  if (name === null) conditions = pieceConditions(pieces, sql);
  else {
    const { all, some, completes } = readings(name, sql);
    // Una fila que cumple la lectura de fecha ya dice que con ella hay algo: lo demás solo se mira si no la cumple.
    conditions = [`((NOT ${completes} AND ${all(pieces, sql.t)}) OR ((${completes} OR NOT ${some(pieces)}) AND ${all(name, sql.t)}))`];
  }
  if (sql.unnamed === true || (name === null && !mayBeName(pieces))) return conditions;
  const is = exactly(text, sql);
  const own = [...namesSql(is, sql), written(normalizeSearch(text), sql)];
  const named = anyNamed(is, sql.ws);
  // Una condición por lado y no un CASE: dentro de él SQLite mira todas en cada fila, aunque la primera ya la descarte.
  // La del nombre va detrás: lo que un trozo ya descartó no la mira.
  return [...conditions.map((c) => `(${named} OR ${c})`), `(NOT ${named} OR ${own.join(' OR ')})`];
}
