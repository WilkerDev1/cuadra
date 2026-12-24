// El texto de un filtro, en SQL. Es la única regla de «qué coincide con lo escrito»: la usan la lista de Movimientos,
// los informes, las acciones en bloque y el buscador, así que lo que sale en uno sale en los otros.
// Cada trozo acota; cada uno se busca en la descripción y las notas, la cuenta, las opciones de los campos (categorías,
// personas y sus datos), los campos de texto y los comprobantes, o por lo que dice (monto o fecha).
import { readQuery, type QueryPiece } from '../search/read';
import { escapeLike } from '../text';
import type { IsoDate } from '../types';

export interface TextSql {
  /** Alias de transactions. */
  t: string;
  /** Marcador del espacio (':f0'). */
  ws: string;
  today: IsoDate;
  /** Registra un parámetro y devuelve su marcador. */
  add(value: string | number): string;
}

const CLASSES: Record<string, string> = { a: 'aAáÁàÀäÄâÂ', e: 'eEéÉèÈëËêÊ', i: 'iIíÍìÌïÏîÎ', o: 'oOóÓòÒöÖôÔ', u: 'uUúÚùÙüÜûÛ', n: 'nNñÑ', c: 'cCçÇ' };

const literal = (ch: string): string => (ch === '*' || ch === '?' || ch === '[' ? `[${ch}]` : ch);

/** Patrón GLOB que encuentra `term` (ya sin tildes y en minúsculas) con o sin tildes y mayúsculas. */
function anyAccent(term: string): string {
  return `*${[...term].map((ch) => (CLASSES[ch] !== undefined ? `[${CLASSES[ch]}]` : /[a-z]/.test(ch) ? `[${ch}${ch.toUpperCase()}]` : literal(ch))).join('')}*`;
}

/** Sin las tildes sueltas, por si el nombre llegó descompuesto (NFD). */
const bare = (column: string): string => `replace(replace(replace(replace(${column}, char(768), ''), char(769), ''), char(771), ''), char(776), '')`;

/** `names`: se busca también en los nombres (la cuenta, las opciones y las personas). */
function wordSql(term: string, { t, ws, add }: TextSql, names: boolean): string[] {
  const like = `${t}.search_text LIKE ${add(`%${escapeLike(term)}%`)} ESCAPE '\\'`;
  // Una sola letra está en casi todos los nombres: no dice nada y obliga a mirar medio libro.
  if (term.length < 2) return [like];
  const glob = add(anyAccent(term));
  const has = (column: string) => `${bare(column)} GLOB ${glob}`;
  const number = term.replace(/[-\s]/g, '');
  // Un número de documento, entero o por el final.
  const ending = /^[a-z]{0,3}\d{3,}$/.test(number) ? add(`%${number}`) : null;
  const out = [like];
  if (names) {
    const contact = `SELECT k.option_id FROM contacts k WHERE k.workspace_id = ${ws} AND (${has('k.legal_name')}${ending === null ? '' : ` OR replace(replace(k.tax_id, '-', ''), ' ', '') LIKE ${ending}`})`;
    const options = `SELECT o.id FROM field_options o JOIN fields f ON f.id = o.field_id LEFT JOIN field_options c ON c.id = o.merged_into_id
      WHERE f.workspace_id = ${ws} AND (${has('o.label')} OR ${has('c.label')} OR o.id IN (${contact}))
      UNION SELECT m.merged_into_id FROM field_options m JOIN fields g ON g.id = m.field_id WHERE g.workspace_id = ${ws} AND m.merged_into_id IS NOT NULL AND ${has('m.label')}`;
    out.push(
      `${t}.account_id IN (SELECT a.id FROM accounts a WHERE a.workspace_id = ${ws} AND ${has('a.name')})`,
      `${t}.id IN (SELECT v.transaction_id FROM transaction_field_values v WHERE v.value_option_id IN (${options}))`,
    );
  }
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

function dateSql(piece: Extract<QueryPiece, { type: 'date' }>, { t, add }: TextSql): string[] {
  // Por sus palabras, enteras: «mayo» no encuentra «Mayorista».
  const words = piece.terms.map((w) => `' ' || ${t}.search_text || ' ' GLOB ${add(`*[^a-z0-9]${[...w].map(literal).join('')}[^a-z0-9]*`)}`);
  return [`${t}.date BETWEEN ${add(piece.from)} AND ${add(piece.to)}`, `(${words.join(' AND ')})`];
}

function pieceSql(piece: QueryPiece, sql: TextSql): string {
  if (piece.type === 'date') return `(${dateSql(piece, sql).join(' OR ')})`;
  // Un número no se busca en los nombres: solo en lo escrito, las referencias y los comprobantes.
  if (piece.type === 'amount') return `(${[amountSql(piece, sql), ...piece.terms.flatMap((term) => wordSql(term, sql, false))].join(' OR ')})`;
  return `(${piece.terms.flatMap((term) => wordSql(term, sql, true)).join(' OR ')})`;
}

/** Lo que antes descarta una fila, primero: comparar una fecha o un monto no cuesta nada; mirar nombres, sí. */
const COST: Record<QueryPiece['type'], number> = { date: 0, amount: 1, word: 2 };

/** Una condición por trozo de lo escrito. */
export const textConditions = (text: string, sql: TextSql): string[] =>
  [...readQuery(text, sql.today)].sort((a, b) => COST[a.type] - COST[b.type]).map((piece) => pieceSql(piece, sql));
