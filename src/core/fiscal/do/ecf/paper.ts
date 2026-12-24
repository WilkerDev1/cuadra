// Una factura electrónica que llega en PDF. Primero lo barato: ¿puede serlo? Después, de su texto, solo lo que el QR no
// trae y se lee sin duda: de quién es, el ITBIS, la propina y la fecha. Lo dudoso queda en null y el formulario lo marca:
// nunca un número inventado. Puro: el PDF lo abre `app/data/pdf.ts` y el QR lo lee `app/data/qr.ts`.
import { isIsoDate } from '../../../dates';
import type { EcfReading } from '../../../services/fiscal-ecf';
import { pdfTables, textLines, type PdfText } from '../../../statements/pdf';
import { normalizeSearch } from '../../../text';
import type { IsoDate, Minor } from '../types';
import { parseEcfUrl } from './document';

/** Una factura es de una o dos hojas. Más larga es otra cosa y no se mira: un extracto de un año no paga nada por esto. */
export const MAX_INVOICE_PAGES = 2;

/** ¿El QR trae un enlace de un comprobante electrónico? Entero o roto: cuál de las dos lo dice quien lo lee. */
export const isEcfLink = (text: string): boolean => parseEcfUrl(text) !== null;

// ── ¿Puede ser una factura? ──────────────────────────────────────────────────────────

/** Lo que delata un e-CF impreso: su número, la dirección de la DGII o su título. */
const SIGN = /e-?ncf|dgii\.gov\.do|(?<![a-z0-9])e(?:3[1-4]|4[13-7])\d{10}(?!\d)|(?:factura|comprobante)[a-zéí ]{0,40}electr[oó]nic[ao]/i;
/** Menos que esto por hoja es un papel escaneado, o uno con el texto de lado: hay que dibujarlo para saberlo. */
const FEW_LETTERS = 200;
/** Cinco renglones con fecha y monto son una lista de movimientos: un QR al pie no la convierte en factura. */
const STATEMENT_ROWS = 5;

const DATED = /^\d{1,2}[/\-. ](?:\d{1,2}|[a-z]{3,10})\.?(?:[/\-. ](?:\d{4}|\d{2}))?$|^\d{4}-\d{2}-\d{2}$/i;
const FIGURE = /\d[.,]\d{2}(?!\d)/;

const isStatement = (pages: ReadonlyArray<readonly PdfText[]>, today: IsoDate): boolean =>
  pdfTables(pages, today).some((t) => t.rows.filter((r) => r.length >= 3 && r.some((c) => DATED.test(c.trim())) && r.some((c) => FIGURE.test(c))).length >= STATEMENT_ROWS);

/** Antes de dibujar nada: pocas hojas, y o dicen que son un comprobante electrónico o casi no traen texto. */
export function mightBeEcf(pages: ReadonlyArray<readonly PdfText[]>, today: IsoDate): boolean {
  if (pages.length === 0 || pages.length > MAX_INVOICE_PAGES) return false;
  const words = pages.flatMap((page) => page.map((item) => item.text));
  // Hay programas que colocan letra a letra: se busca también sin espacios.
  const tight = words.join('').replace(/\s+/g, '');
  if (tight.length < FEW_LETTERS * pages.length) return true;
  return (SIGN.test(words.join(' ')) || SIGN.test(tight)) && !isStatement(pages, today);
}

// ── Lo que dice el texto ─────────────────────────────────────────────────────────────

export interface PaperTax {
  rateBp: 1800 | 1600;
  /** La parte gravada, si el papel la dice. */
  baseMinor: Minor | null;
  amountMinor: Minor;
}

export interface PaperFacts {
  /** El nombre de la otra parte: quien emitió la factura o, si es mía, quien compró. */
  name: string | null;
  /** Solo cuando el QR no la trae. */
  date: IsoDate | null;
  /** null: no se sabe. Vacío: el papel dice que no lleva. */
  vat: PaperTax[] | null;
  tipMinor: Minor | null;
}

/** Una lectura con lo que añadió el texto de su PDF. */
export type PaperReading = EcfReading & { paper?: PaperFacts };

export const NO_FACTS: PaperFacts = { name: null, date: null, vat: null, tipMinor: null };

interface TextLine {
  page: number;
  height: number;
  pieces: PdfText[];
}

type Part = 'vat' | 'total' | 'taxed' | 'subtotal' | 'exempt' | 'tip' | 'other' | 'discount';

/** Los rótulos de los totales, enteros: «Retención ITBIS» o «Total ITBIS retenido» no son el ITBIS. */
const LABELS: ReadonlyArray<readonly [Part, RegExp]> = [
  ['vat', /^(?:(?:total|monto)(?: de| del)? )?itbis(?: (?:facturado|total))?(?: (1[68])(?:\.00?)?%)?$/],
  ['total', /^(?:(?:monto|importe|valor) total|total(?: (?:general|a pagar|factura|facturado|de la factura))?|neto a pagar)$/],
  ['taxed', /^(?:(?:sub ?-?total|total|monto) gravado|gravado)(?: total)?(?: (?:i[123]|al)?(?: ?1[68]%)?)?$/],
  ['subtotal', /^sub ?-?total$/],
  ['exempt', /^(?:(?:monto|sub ?-?total|total) )?exento$/],
  ['tip', /^(?:(?:total )?(?:propina(?: legal| de ley)?|ley)(?: 10%)?|10% (?:de )?(?:ley|propina|servicio)|servicio 10%)$/],
  ['other', /^(?:isc|(?:impuesto )?selectivo(?: al consumo)?|cdt|otros impuestos|impuesto adicional|monto no facturable)(?: \d+%)?$/],
  ['discount', /^(?:total )?descuentos?(?: \d+%)?$/],
];

const AMOUNT = /^(?:rd\$|dop|\$)?\s?-?\s?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})$/i;
const TAIL = /^(.*[^\d\s.,$-])[\s:]+((?:rd\$|dop|\$)?\s?-?\d[\d,]*\.\d{2})$/i;

const amountIn = (text: string): Minor | null => {
  const m = AMOUNT.exec(text.trim());
  if (m === null) return null;
  const minor = Number(m[1]!.replaceAll(',', '')) * 100 + Number(m[2]);
  return Number.isSafeInteger(minor) ? minor : null;
};

const labelOf = (text: string): string =>
  normalizeSearch(text)
    .replace(/rd\$|(?<![a-z])dop(?![a-z])|\$/g, ' ')
    .replace(/[():=]+/g, ' ')
    .replace(/(\d) %/g, '$1%')
    .replace(/\s+/g, ' ')
    .replace(/[\s.\-]+$/, '')
    .trim();

/** Cada cifra con el rótulo que lleva pegado a la izquierda, en su mismo renglón. */
function labelled(lines: readonly TextLine[]): Array<{ label: string; minor: Minor }> {
  const out: Array<{ label: string; minor: Minor }> = [];
  for (const line of lines) {
    let words: PdfText[] = [];
    for (const piece of line.pieces) {
      let minor = amountIn(piece.text);
      let own: string | null = null;
      if (minor === null) {
        const tail = TAIL.exec(piece.text.trim());
        if (tail !== null) {
          minor = amountIn(tail[2]!);
          own = tail[1]!;
        }
      }
      if (minor === null) {
        words.push(piece);
        continue;
      }
      // Lo que queda lejos, a la izquierda del rótulo, es otra cosa: «Gracias por su compra      Total».
      let from = words.length - 1;
      while (from > 0 && words[from]!.x - (words[from - 1]!.x + words[from - 1]!.width) < 1.5 * line.height) from -= 1;
      const near = words.slice(Math.max(from, 0)).map((w) => w.text);
      out.push({ label: labelOf([...near, ...(own === null ? [] : [own])].join(' ')), minor });
      words = [];
    }
  }
  return out;
}

const DOUBT = Symbol('dudoso');
type Figure = Minor | undefined | typeof DOUBT;

/** La única cifra de ese rótulo. Con dos distintas no se elige. */
const only = (values: ReadonlySet<Minor>): Figure => (values.size === 0 ? undefined : values.size === 1 ? [...values][0]! : DOUBT);

const near = (a: Minor, b: Minor, by: Minor): boolean => Math.abs(a - b) <= by;
const rated = (base: Minor, rateBp: number): Minor => Math.round((base * rateBp) / 10_000);
/** Lo que el formato de e-CF admite de diferencia por redondear cada línea. */
const ROUNDING: Minor = 100;
/** Los comprobantes que pueden llevar ITBIS. */
const WITH_VAT: ReadonlySet<string> = new Set(['31', '32', '33', '34', '41', '45']);

interface Money {
  vat: PaperTax[] | null;
  tipMinor: Minor | null;
}
const UNSURE: Money = { vat: null, tipMinor: null };

/** El ITBIS y la propina, solo si las partes dan el total del QR. */
function partsOf(lines: readonly TextLine[], total: Minor, type: string): Money {
  const seen = new Map<string, Set<Minor>>();
  for (const { label, minor } of labelled(lines)) {
    const found = LABELS.find(([, pattern]) => pattern.test(label));
    if (found === undefined) continue;
    const rate = found[0] === 'vat' ? (found[1].exec(label)![1] ?? '') : '';
    const key = `${found[0]}${rate}`;
    seen.set(key, (seen.get(key) ?? new Set()).add(minor));
  }
  const get = (key: string): Figure => only(seen.get(key) ?? new Set());
  // Un «Total» que no es el del QR: este papel dice otra cosa y no se le cree nada de sus cuentas.
  if ([...(seen.get('total') ?? [])].some((value) => value !== total)) return UNSURE;

  const figures = ['vat', 'vat18', 'vat16', 'taxed', 'subtotal', 'exempt', 'tip', 'other', 'discount'].map(get);
  if (figures.includes(DOUBT)) return UNSURE;
  const [plain, at18, at16, taxed, subtotal, exempt = 0, tip = 0, other = 0, discount = 0] = figures as Array<Minor | undefined>;
  const byRate = at18 === undefined && at16 === undefined ? undefined : (at18 ?? 0) + (at16 ?? 0);
  if (byRate !== undefined && plain !== undefined && plain !== byRate) return UNSURE;
  const vat = byRate ?? plain;
  const extra = tip + other;

  /** La parte gravada con la que las partes dan el total, si hay una. */
  const baseWith = (tax: Minor): Minor | null => {
    for (const off of discount === 0 ? [0] : [0, discount]) {
      if (taxed !== undefined && near(taxed - off + exempt + tax + extra, total, 1)) return taxed - off;
      // El subtotal lleva lo exento dentro, o va aparte.
      if (subtotal !== undefined && near(subtotal - off + tax + extra, total, 1)) return subtotal - off - exempt;
      if (subtotal !== undefined && near(subtotal - off + exempt + tax + extra, total, 1)) return subtotal - off;
    }
    return null;
  };
  const base = baseWith(vat ?? 0);
  const tipMinor = tip > 0 && base !== null ? tip : null;
  if (vat === undefined || !WITH_VAT.has(type) || vat >= total) return { vat: null, tipMinor };
  if (vat === 0) return { vat: [], tipMinor };

  const rateOfOne: 1800 | 1600 | null = at18 !== undefined && at16 === undefined ? 1800 : at16 !== undefined && at18 === undefined ? 1600 : null;
  if (base === null) {
    // Sin partes que sumar, solo vale cuando es el de toda la factura.
    if (taxed !== undefined || subtotal !== undefined || exempt !== 0 || extra !== 0 || discount !== 0 || (at18 !== undefined && at16 !== undefined)) return { vat: null, tipMinor };
    const rateBp = rateOfOne ?? 1800;
    const within = total - Math.round((total * 10_000) / (10_000 + rateBp));
    return { vat: near(vat, within, 5) ? [{ rateBp, baseMinor: total - vat, amountMinor: vat }] : null, tipMinor };
  }
  // Más que el 18 % de lo gravado no es ITBIS.
  if (vat > rated(base, 1800) + ROUNDING) return { vat: null, tipMinor };
  if (at18 !== undefined && at16 !== undefined) {
    return { vat: ([[1800, at18], [1600, at16]] as const).filter(([, amount]) => amount > 0).map(([rateBp, amountMinor]) => ({ rateBp, baseMinor: null, amountMinor })), tipMinor };
  }
  const rateBp = rateOfOne ?? (near(vat, rated(base, 1600), ROUNDING) && !near(vat, rated(base, 1800), ROUNDING) ? 1600 : 1800);
  return { vat: [{ rateBp, baseMinor: near(vat, rated(base, rateBp), ROUNDING) ? base : null, amountMinor: vat }], tipMinor };
}

// ── El nombre y la fecha ─────────────────────────────────────────────────────────────

const SELLER_LABEL = /^(?:(?:nombre o )?razon social(?: del)? emisor|(?:nombre del )?emisor)$/;
const BUYER_LABEL = /^(?:(?:nombre o )?razon social(?: del)? (?:comprador|cliente)|(?:nombre del )?(?:cliente|comprador)|senor(?:es|a)?)$/;
const DATE_LABEL = /^fecha(?: de)?(?: la)? emision$/;
const LEGAL = /(?<![a-z])(?:s\.? ?r\.? ?l|s\.? ?a\.? ?s|s\.? ?a|e\.? ?i\.? ?r\.? ?l|c\.? por a|c ?x ?a|inc|corp)\.?$/i;
const NOT_A_NAME = /^(?:factura|comprobante|recibo|cotizacion|e-?ncf|ncf|rnc|cedula|fecha|tel|direccion|calle|c\/|av\.?|avenida|www|total|cliente|comprador|razon|emisor|no\.|numero|pagina|original|copia|sucursal)(?![a-z])/;

const nameLike = (text: string): boolean =>
  text.length >= 3 && text.length <= 80 && !/[:@]/.test(text) && (text.match(/\p{L}/gu)?.length ?? 0) >= 3 && (text.match(/\d/g)?.length ?? 0) <= text.length / 5 && !NOT_A_NAME.test(normalizeSearch(text));

/** Lo que sigue a un rótulo, en el mismo trozo («Cliente: Ana») o en el siguiente. */
function after(lines: readonly TextLine[], label: RegExp): string[] {
  const out: string[] = [];
  for (const { pieces } of lines) {
    pieces.forEach((piece, i) => {
      const inline = /^\s*([^:]{3,60}):\s*(.*)$/.exec(piece.text);
      if (inline !== null && label.test(labelOf(inline[1]!))) {
        const value = inline[2]!.trim() || (pieces[i + 1]?.text.trim() ?? '');
        if (value !== '') out.push(value);
      } else if (label.test(labelOf(piece.text)) && pieces[i + 1] !== undefined) out.push(pieces[i + 1]!.text.trim());
    });
  }
  return out;
}

/** Encima del RNC de quien la emitió va su nombre: el que termina como una empresa, va en letra grande o encabeza la hoja. */
function aboveTaxId(lines: readonly TextLine[], taxId: string): string[] {
  const heights = lines.map((l) => l.height).sort((a, b) => a - b);
  const usual = heights[Math.floor(heights.length / 2)] ?? 0;
  const out: string[] = [];
  lines.forEach((line, at) => {
    const found = line.pieces.find((p) => p.text.replace(/\D/g, '') === taxId && /rnc|cedula|^[\d\s-]+$/i.test(normalizeSearch(p.text)));
    const label = found ?? (line.pieces.some((p) => /(?<![a-z])(?:rnc|cedula)(?![a-z])/.test(normalizeSearch(p.text))) ? line.pieces.find((p) => p.text.replace(/\D/g, '') === taxId) : undefined);
    if (label === undefined) return;
    const left = Math.min(...line.pieces.filter((p) => p.x <= label.x).map((p) => p.x));
    for (let i = at - 1; i >= Math.max(0, at - 3) && lines[i]!.page === line.page; i -= 1) {
      for (const piece of lines[i]!.pieces) {
        const beside = Math.abs(piece.x - left) < 60 || Math.abs(piece.x + piece.width / 2 - (label.x + label.width / 2)) < 60;
        const text = piece.text.trim();
        if (beside && nameLike(text) && (LEGAL.test(text) || piece.height >= 1.2 * usual || i === 0)) out.push(text);
      }
    }
  });
  return out;
}

function nameOf(lines: readonly TextLine[], reading: EcfReading): string | null {
  const taxId = reading.draft.counterparty.taxId?.value;
  if (taxId === undefined) return null;
  const sale = reading.draft.direction === 'sale';
  const found = [...after(lines, sale ? BUYER_LABEL : SELLER_LABEL), ...(sale ? [] : aboveTaxId(lines, taxId))]
    .map((name) => name.replace(/\s+/g, ' ').replace(/[\s,;-]+$/, ''))
    .filter(nameLike);
  const distinct = new Map(found.map((name) => [normalizeSearch(name), name]));
  return distinct.size === 1 ? [...distinct.values()][0]! : null;
}

function dateOf(lines: readonly TextLine[], today: IsoDate): IsoDate | null {
  const found = new Set<string>();
  for (const value of after(lines, DATE_LABEL)) {
    // En la República Dominicana se escribe día, mes y año.
    const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+\d{1,2}:\d{2}.*)?$/.exec(value);
    if (m !== null) found.add(`${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`);
  }
  const [date, ...more] = found;
  return date !== undefined && more.length === 0 && isIsoDate(date) && date <= today ? date : null;
}

/** Lo que el texto de esas hojas añade a lo que dice su QR. */
export function readPaperFacts(pages: ReadonlyArray<readonly PdfText[]>, reading: EcfReading, today: IsoDate): PaperFacts {
  const lines: TextLine[] = pages.flatMap((page, i) => textLines(page).map((line) => ({ page: i, ...line })));
  // Si el texto no nombra el comprobante del QR, no se sabe que hable de él.
  const tight = lines.flatMap((l) => l.pieces.map((p) => p.text)).join('').replace(/\s+/g, '').toUpperCase();
  if (!tight.includes(reading.draft.voucher)) return NO_FACTS;
  return {
    name: nameOf(lines, reading),
    date: reading.draft.date === null ? dateOf(lines, today) : null,
    ...partsOf(lines, reading.document.totalMinor, reading.document.type),
  };
}

/** La lectura con lo del texto puesto donde iba lo que faltaba o se había calculado. */
export function withPaper(reading: EcfReading, paper: PaperFacts): PaperReading {
  const draft = { ...reading.draft };
  if (draft.date === null && paper.date !== null) {
    draft.date = paper.date;
    draft.warnings = draft.warnings.filter((w) => w !== 'date_missing');
  }
  if (paper.vat !== null) {
    draft.vatMinor = paper.vat.reduce((n, tax) => n + tax.amountMinor, 0);
    draft.estimated = draft.estimated.filter((e) => e !== 'vat');
  }
  return { ...reading, draft, paper };
}
