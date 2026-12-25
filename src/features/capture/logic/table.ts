// Una tabla copiada de Excel o de una hoja de cálculo, puesta en la hoja. Con cabeceras, cada columna va a la suya por el
// nombre; sin ellas, entra desde la celda donde se pega. Puro.
import { normalizeSearch, type Minor, type QuickKind } from '../../../core';
import { parseAmountText } from './amount';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION, parseTsv } from './grid';
import { COL_ACCOUNT, COL_KIND, isBlank, writeCell, type ListField, type SheetRow } from './sheet';

/** Dónde va una columna pegada: una celda de la hoja, o el lado del dinero que dice también el tipo. */
type Target = string;
const SIDE: Record<string, QuickKind> = { in: 'income', moved: 'transfer', out: 'expense' };

const NAMES: Record<Target, readonly string[]> = {
  [COL_DATE]: ['fecha', 'dia', 'date'],
  [COL_DESCRIPTION]: ['concepto', 'descripcion', 'detalle', 'description'],
  [COL_AMOUNT]: ['monto', 'importe', 'valor', 'total', 'amount'],
  in: ['entra', 'entrada', 'entradas', 'ingreso', 'ingresos', 'credito', 'creditos', 'abono', 'abonos', 'haber'],
  out: ['sale', 'salida', 'salidas', 'gasto', 'gastos', 'egreso', 'egresos', 'debito', 'debitos', 'cargo', 'cargos', 'retiro', 'retiros', 'debe'],
  moved: ['se pasa', 'transferencias'],
  [COL_KIND]: ['tipo'],
  [COL_ACCOUNT]: ['cuenta'],
};
const KIND_WORDS: ReadonlyArray<readonly [RegExp, QuickKind]> = [
  [/^transf/, 'transfer'],
  [/^(entr|ingr|vent|cobr|credit|abono)/, 'income'],
  [/^(sal|gast|egr|compr|pag|debit|cargo|retir)/, 'expense'],
];

export interface TableContext {
  fields: readonly ListField[];
  locale: string;
  minorDigits: number;
  /** El tipo de lo que no dice si entra o sale. */
  kind: QuickKind;
  money: (minor: Minor) => string;
  makeId: () => string;
}

export const isTable = (text: string): boolean => text.includes('\t');

function headers(first: readonly string[], fields: readonly ListField[]): Array<Target | null> | null {
  const found = first.map((cell): Target | null => {
    const name = normalizeSearch(cell);
    if (name === '') return null;
    return fields.find((f) => f.active && normalizeSearch(f.label) === name)?.id ?? Object.keys(NAMES).find((k) => NAMES[k]!.includes(name)) ?? null;
  });
  const hits = found.filter((t) => t !== null).length;
  return hits >= 2 || (hits === 1 && first.filter((c) => c.trim() !== '').length === 1) ? found : null;
}

/** «RD$ 1,200.00», «-350», «(350)»: la cifra como se escribe aquí y si venía en negativo. */
function figure(text: string, ctx: TableContext): { text: string; minus: boolean; zero: boolean } {
  const bare = text.replace(/[\p{L}\p{Sc}\s]/gu, '');
  const m = /^(?:[-−](.+)|\((.+)\)|(.+)[-−])$/.exec(bare);
  const body = m === null ? bare : (m[1] ?? m[2] ?? m[3])!;
  const r = parseAmountText(body, ctx.locale, ctx.minorDigits);
  return r.status === 'ok' ? { text: ctx.money(Math.abs(r.minor)), minus: m !== null || r.minor < 0, zero: r.minor === 0 } : { text: text.trim(), minus: false, zero: false };
}

/**
 * Las filas de la hoja con la tabla puesta. `at`: la celda donde se pega y las columnas que hay desde ella. `null`: no hay
 * cabeceras ni celda, y no se sabe qué es cada columna.
 */
export function pasteTable(rows: readonly SheetRow[], text: string, at: { row: string; columns: readonly Target[] } | null, ctx: TableContext): SheetRow[] | null {
  const matrix = parseTsv(text);
  if (matrix.length === 0) return null;
  const named = headers(matrix[0]!, ctx.fields);
  if (named === null && at === null) return null;
  const targets = named ?? at!.columns;
  const body = named === null ? matrix : matrix.slice(1);
  const money = targets.indexOf(COL_AMOUNT);
  const signed = money >= 0 && body.some((line) => figure(line[money] ?? '', ctx).minus);

  const written = rows.filter((r, i) => !isBlank(r) || (named === null && i < rows.length - 1));
  const from = named === null ? rows.findIndex((r) => r.id === at!.row) : -1;
  const out = from >= 0 ? [...rows] : [...written];
  body.forEach((line, i) => {
    const place = from >= 0 ? from + i : out.length;
    let row: SheetRow = out[place] ?? { id: ctx.makeId(), cells: { [COL_KIND]: ctx.kind } };
    line.forEach((value, j) => {
      const to = targets[j];
      if (to == null || (value === '' && named !== null)) return;
      const side = SIDE[to];
      if (side !== undefined || to === COL_AMOUNT) {
        const f = figure(value, ctx);
        // Los extractos llenan con 0.00 la columna que no toca.
        if (value === '' || (side !== undefined && f.zero)) return;
        const kind = side ?? (signed ? (f.minus ? 'expense' : 'income') : undefined);
        row = writeCell(kind === undefined ? row : { ...row, cells: { ...row.cells, [COL_KIND]: kind } }, COL_AMOUNT, f.text);
      } else if (to === COL_KIND) {
        const word = normalizeSearch(value);
        const kind = KIND_WORDS.find(([is]) => is.test(word))?.[1];
        if (kind !== undefined) row = writeCell(row, COL_KIND, kind);
      } else row = writeCell(row, to, value);
    });
    out[place] = row;
  });
  return out;
}
