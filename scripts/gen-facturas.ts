// Facturas electrónicas en PDF, inventadas de arriba abajo, con su QR dibujado dentro: para probar que Cuadra las reconoce
// y lee lo que dicen (src/core/fiscal/do/ecf/paper.ts). Los RNC, los nombres y los números no existen.
//
//   node scripts/gen-facturas.ts <carpeta>     (escribe los PDF, para mirarlos)
//
// Las pruebas importan lo de aquí; no hay ningún PDF guardado en el repositorio.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';
import { makePdf, Sheet, type PdfImage, type PdfOptions } from './gen-estados.ts';

// El de casa: si no, la biblioteca se lo baja de un servidor.
const wasm = readFileSync(createRequire(import.meta.url).resolve('zxing-wasm/writer/zxing_writer.wasm'));
prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer } });

/** RNC que no son de nadie. */
export const SELLER = '999000012';
export const SELLER_NAME = 'Almacén Ficticio SRL';

export interface Invoice {
  voucher: string;
  total: string;
  /** DD-MM-AAAA. Sin ella, es una de consumo, que no lleva la fecha en el QR. */
  date?: string;
  seller?: string;
  buyer?: string;
}

/** El enlace que la DGII pone en el QR. */
export function invoiceLink({ voucher, total, date, seller = SELLER, buyer = '' }: Invoice): string {
  const amount = total.replaceAll(',', '');
  return date === undefined
    ? `https://fc.dgii.gov.do/eCF/ConsultaTimbreFC?RncEmisor=${seller}&ENCF=${voucher}&MontoTotal=${amount}&CodigoSeguridad=a1B2c3`
    : `https://ecf.dgii.gov.do/ecf/ConsultaTimbre?RncEmisor=${seller}&RncComprador=${buyer}&ENCF=${voucher}&FechaEmision=${date}&MontoTotal=${amount}&FechaFirma=${date}%2010:21:00&CodigoSeguridad=a1B2c3`;
}

/** Los módulos de un QR, fila a fila: `true` es negro. */
async function modules(text: string): Promise<boolean[][]> {
  const { symbol } = await writeBarcode(text, { format: 'QRCode', scale: 1 });
  return Array.from({ length: symbol.height }, (_, y) => Array.from({ length: symbol.width }, (_, x) => symbol.data[y * symbol.width + x]! < 128));
}

/** El QR en trazos, de `side` puntos de lado, con su esquina de arriba en `x`, `top` (desde arriba de la hoja). */
async function qrPath(text: string, x: number, top: number, side: number): Promise<string> {
  const grid = await modules(text);
  const unit = side / grid.length;
  return grid.flatMap((row, j) => row.flatMap((black, i) => (black ? [`${(x + i * unit).toFixed(3)} ${(792 - top - (j + 1) * unit).toFixed(3)} ${unit.toFixed(3)} ${unit.toFixed(3)} re`] : []))).join('\n') + '\nf';
}

export interface Item {
  what: string;
  /** Sin ITBIS, en centavos. */
  minor: number;
  rateBp: 1800 | 1600 | 0;
}

export interface Facture {
  voucher: string;
  /** DD-MM-AAAA, como se imprime. */
  date: string;
  items: readonly Item[];
  /** Propina de ley, 10 % de lo gravado y lo exento. */
  tip?: boolean;
  /** Una de consumo: su QR no lleva la fecha. */
  consumo?: boolean;
  seller?: string;
  name?: string;
  /** Dos cifras de ITBIS que no dicen lo mismo: no se le puede creer ninguna. */
  doubtful?: boolean;
}

const money = (minor: number): string => (minor / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export interface Totals {
  taxed: number;
  exempt: number;
  vat18: number;
  vat16: number;
  tip: number;
  total: number;
}

export function totalsOf({ items, tip = false }: Pick<Facture, 'items' | 'tip'>): Totals {
  const sum = (rate: number) => items.filter((i) => i.rateBp === rate).reduce((n, i) => n + i.minor, 0);
  const taxed = sum(1800) + sum(1600);
  const exempt = sum(0);
  const vat18 = Math.round(sum(1800) * 0.18);
  const vat16 = Math.round(sum(1600) * 0.16);
  const service = tip ? Math.round((taxed + exempt) * 0.1) : 0;
  return { taxed, exempt, vat18, vat16, tip: service, total: taxed + exempt + vat18 + vat16 + service };
}

export const linkOf = (f: Facture): string => invoiceLink({ voucher: f.voucher, total: money(totalsOf(f).total), seller: f.seller ?? SELLER, ...(f.consumo === true ? {} : { date: f.date }) });

/** Una hoja de factura como las que mandan los proveedores, con su QR abajo. */
async function page(f: Facture): Promise<{ sheet: Sheet; raw: string }> {
  const s = new Sheet();
  const t = totalsOf(f);
  s.size = 15;
  s.left(f.name ?? SELLER_NAME, 48, 62);
  s.size = 9;
  s.left(`RNC: ${f.seller ?? SELLER}`, 48, 78).left('Calle Inventada 12, Santo Domingo', 48, 90);
  s.size = 11;
  s.right(f.consumo === true ? 'Factura de Consumo Electrónica' : 'Factura de Crédito Fiscal Electrónica', 564, 62);
  s.size = 9;
  s.right(`e-NCF: ${f.voucher}`, 564, 78).right(`Fecha de emisión: ${f.date}`, 564, 90);
  s.left('Cliente: Comprador de Prueba', 48, 120);
  s.y = 150;
  s.left('Descripción', 48).right('Valor', 564).down(16);
  for (const item of f.items) s.left(item.what, 48).right(money(item.minor), 564).down(14);
  s.down(14);
  const line = (label: string, minor: number) => s.left(label, 360).right(money(minor), 564).down(14);
  if (t.taxed > 0) line('Subtotal gravado', t.taxed);
  if (t.exempt > 0) line('Monto exento', t.exempt);
  if (t.vat18 > 0) line('ITBIS (18%)', t.vat18);
  if (t.vat16 > 0) line('ITBIS (16%)', t.vat16);
  if (f.doubtful === true) line('Total ITBIS', t.vat18 + 500_00);
  if (t.tip > 0) line('Propina legal 10%', t.tip);
  line('Total', t.total);
  const raw = await qrPath(linkOf(f), 48, 600, 116);
  s.left('Código de seguridad: a1B2c3', 48, 732).left(`Fecha de firma digital: ${f.date} 10:21:00`, 48, 744);
  return { sheet: s, raw };
}

/** Una o varias facturas en el mismo archivo, una por hoja. */
export async function facturePdf(factures: Facture | readonly Facture[], opts: Omit<PdfOptions, 'art' | 'scanned'> = {}): Promise<Uint8Array> {
  const made = await Promise.all([factures].flat().map(page));
  return makePdf(made.map((m) => m.sheet.pages[0]!), { ...opts, art: made.map(({ raw }) => ({ raw })) });
}

/** La misma, de lado y sin la marca de girarla. */
export const sidewaysPdf = (f: Facture): Promise<Uint8Array> => facturePdf(f, { sideways: true });

// ── Escaneadas: la hoja es una sola imagen ─────────────────────────────────────────────

// Códigos de tramos de un fax (ITU-T T.4): hasta 63 y sus múltiplos de 64, en blanco y en negro.
const WHITE = '00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100'.split(' ');
const WHITE_64 = '11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011'.split(' ');
const BLACK = '0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111'.split(' ');

const BLACK_64 = '0000001111 000011001000 000011001001 000001011011'.split(' ');

/** Grupo 3 de una dimensión, como comprime un escáner de oficina. */
function fax(width: number, rows: ReadonlyArray<Uint8Array>): Uint8Array {
  const bits: string[] = [];
  for (const row of rows) {
    let x = 0;
    let black = false;
    while (x < width) {
      let run = 0;
      while (x + run < width && (row[x + run] === 1) === black) run += 1;
      const [ends, long] = black ? [BLACK, BLACK_64] : [WHITE, WHITE_64];
      if (run >= 64) {
        const code = long[Math.floor(run / 64) - 1];
        if (code === undefined) throw new Error('tramo demasiado largo para esta maqueta');
        bits.push(code);
      }
      bits.push(ends[run % 64]!);
      x += run;
      black = !black;
    }
  }
  const all = bits.join('');
  return Uint8Array.from({ length: Math.ceil(all.length / 8) }, (_, i) => parseInt(all.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2));
}

/** Una factura escaneada en blanco y negro: unas rayas donde iba la letra y el QR. Sin texto que leer. */
export async function faxedPdf(f: Facture, opts: Pick<PdfOptions, 'password'> = {}): Promise<Uint8Array> {
  const [width, height, scale] = [1224, 1584, 8];
  const rows = Array.from({ length: height }, () => new Uint8Array(width));
  const block = (x: number, y: number, w: number, h: number) => rows.slice(y, y + h).forEach((row) => row.fill(1, x, x + w));
  for (let line = 0; line < 9; line += 1) for (let word = 0; word < 6 + (line % 3); word += 1) block(96 + word * 92, 110 + line * 64, 40 + ((line * 7 + word * 13) % 22), 18);
  (await modules(linkOf(f))).forEach((row, j) => row.forEach((black, i) => black && block(96 + i * scale, 1180 + j * scale, scale, scale)));
  const image: PdfImage = { width, height, data: fax(width, rows), dictionary: `/ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K 0 /Columns ${width} /Rows ${height} >>`, at: [0, 0, 612, 792] };
  return makePdf([[]], { ...opts, art: [{ images: [image] }] });
}

/** La foto de un papel, en JPEG, guardada como PDF: lo que hace el teléfono al «escanear». */
export function photoPdf(jpeg: Uint8Array, width: number, height: number): Uint8Array {
  const scale = Math.min(612 / width, 792 / height);
  const at = [(612 - width * scale) / 2, (792 - height * scale) / 2, width * scale, height * scale] as const;
  return makePdf([[]], { art: [{ images: [{ width, height, data: jpeg, dictionary: '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', at }] }] });
}

/** Ni factura ni estado de cuenta: una cotización, con su texto y sin QR. */
export function quotePdf(): Uint8Array {
  const s = new Sheet();
  s.size = 14;
  s.left('Cotización de prueba', 48, 64);
  s.size = 10;
  s.y = 96;
  for (const text of ['Para: Comprador de Prueba', 'Pintura de la fachada del local, dos manos.', 'Incluye materiales y andamios.', 'Esta cotización vale por quince días.', 'Valor aproximado: RD$ 18,500.00', 'Gracias por tomarnos en cuenta. Cualquier cambio se conversa antes de empezar el trabajo.']) s.left(text, 48).down(18);
  return makePdf(s.pages);
}

// ── Las de muestra ────────────────────────────────────────────────────────────────────

const today = (daysAgo: number): string => {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
};

export const sample = (date: string, voucher = 'E310000000451'): Facture => ({ voucher, date, items: [{ what: 'Arroz 50 lb x 4', minor: 7_800_00, rateBp: 1800 }, { what: 'Aceite, caja', minor: 1_450_00, rateBp: 1800 }, { what: 'Azúcar 25 lb', minor: 750_00, rateBp: 1800 }] });
/** Con exento, las dos tasas y propina: el total por partes. */
export const mixed = (date: string, voucher = 'E310000000452'): Facture => ({ voucher, date, tip: true, items: [{ what: 'Consumo del salón', minor: 2_000_00, rateBp: 1800 }, { what: 'Productos con tasa reducida', minor: 500_00, rateBp: 1600 }, { what: 'Productos exentos', minor: 300_00, rateBp: 0 }] });

if (process.argv[1]?.endsWith('gen-facturas.ts') === true) {
  const dir = process.argv[2];
  if (dir === undefined) throw new Error('Falta la carpeta: node scripts/gen-facturas.ts <carpeta>');
  mkdirSync(dir, { recursive: true });
  const f = sample(today(3));
  const made: Array<[string, Uint8Array]> = [
    ['factura', await facturePdf(f)],
    ['por-partes', await facturePdf(mixed(today(2)))],
    ['consumo', await facturePdf({ ...f, voucher: 'E320000000009', consumo: true })],
    ['dudosa', await facturePdf({ ...f, doubtful: true })],
    ['con-clave', await facturePdf(f, { password: 'clave-de-ejemplo' })],
    ['girada', await facturePdf(f, { rotated: true })],
    ['de-lado', await sidewaysPdf(f)],
    ['escaneada', await faxedPdf(f)],
    ['dos-facturas', await facturePdf([f, mixed(today(2))])],
    ['cotizacion', quotePdf()],
  ];
  for (const [name, bytes] of made) writeFileSync(join(dir, `${name}.pdf`), bytes);
  console.log(`Escritos en ${dir}`);
}
