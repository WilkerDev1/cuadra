// Estados de cuenta en PDF, inventados de arriba abajo, para probar el lector (src/core/statements/pdf.ts). Los bancos,
// las personas y los números no existen. Cada maqueta sale escrita renglón a renglón y columna a columna: en la hoja se
// ven iguales, pero por dentro el texto viene en otro orden y los montos un pelo más abajo.
//
//   node scripts/gen-estados.ts <carpeta>     (escribe los PDF y su verdad en JSON, para mirarlos)
//
// Las pruebas importan `PAPERS` y `makePdf`; no hay ningún PDF guardado en el repositorio.
import { createCipheriv, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ── Escribir un PDF ───────────────────────────────────────────────────────────────────

// Anchos de Helvetica, del espacio a la virgulilla (métricas públicas de las 14 fuentes del formato).
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, ...Array<number>(10).fill(556), 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const base = (c: string): string => c.normalize('NFD')[0]!;
export const widthOf = (text: string, size: number): number => ([...text].reduce((n, c) => n + (WIDTHS[base(c).charCodeAt(0) - 32] ?? 556), 0) * size) / 1000;

interface Op {
  text: string;
  x: number;
  y: number;
  size: number;
}
type Page = Op[];

export interface PdfImage {
  width: number;
  height: number;
  /** Ya comprimida como diga `dictionary`. */
  data: Uint8Array;
  /** `/ColorSpace`, `/BitsPerComponent` y `/Filter`. */
  dictionary: string;
  /** Dónde va en la hoja, desde abajo a la izquierda: x, y, ancho y alto. */
  at: readonly [number, number, number, number];
}

export interface PdfOptions {
  /** Con contraseña para abrirlo. */
  password?: string;
  cipher?: 'rc4' | 'aes';
  /** Solo una imagen gris por página, sin texto: un papel escaneado. */
  scanned?: boolean;
  /** Lo que cada página dibuja además de su texto: trazos (operadores de PDF) e imágenes. */
  art?: ReadonlyArray<{ raw?: string; images?: readonly PdfImage[] } | undefined>;
  /** La hoja va tumbada por dentro y con la marca de girarla: se ve derecha. */
  rotated?: boolean;
  /** Tumbada y sin marca, como sale de un escáner mal puesto: se ve de lado. */
  sideways?: boolean;
}

const latin = (s: string): Buffer => Buffer.from(s, 'latin1');
const hex = (b: Uint8Array): string => `<${Buffer.from(b).toString('hex')}>`;
const md5 = (...parts: Uint8Array[]): Buffer => createHash('md5').update(Buffer.concat(parts)).digest();

function rc4(key: Uint8Array, data: Uint8Array): Buffer {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 255;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  let i = 0;
  let j = 0;
  return Buffer.from(data.map((b) => {
    i = (i + 1) & 255;
    j = (j + s[i]!) & 255;
    [s[i], s[j]] = [s[j]!, s[i]!];
    return b ^ s[(s[i]! + s[j]!) & 255]!;
  }));
}

const PADDING = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');

/** Cifrado estándar del formato, revisiones 3 (RC4 de 128 bits) y 4 (AES de 128). */
function lock(password: string, cipher: 'rc4' | 'aes', id: Buffer) {
  const padded = Buffer.concat([latin(password), PADDING]).subarray(0, 32);
  const rounds = (key: Buffer, data: Buffer): Buffer => Array.from({ length: 20 }, (_, i) => i).reduce((d, i) => rc4(key.map((b) => b ^ i), d), data);
  let ownerKey = md5(padded);
  for (let i = 0; i < 50; i++) ownerKey = md5(ownerKey);
  const owner = rounds(ownerKey, padded);
  const allowed = Buffer.alloc(4);
  allowed.writeInt32LE(-4);
  let key = md5(padded, owner, allowed, id);
  for (let i = 0; i < 50; i++) key = md5(key);
  const user = Buffer.concat([rounds(key, md5(PADDING, id)), Buffer.alloc(16)]);
  const encrypt = (number: number, data: Buffer): Buffer => {
    const salt = Buffer.from([number & 255, (number >> 8) & 255, (number >> 16) & 255, 0, 0]);
    if (cipher === 'rc4') return rc4(md5(key, salt), data);
    const iv = md5(salt);
    const aes = createCipheriv('aes-128-cbc', md5(key, salt, latin('sAlT')), iv);
    return Buffer.concat([iv, aes.update(data), aes.final()]);
  };
  const how = cipher === 'rc4' ? '/V 2 /R 3 /Length 128' : '/V 4 /R 4 /Length 128 /CF << /StdCF << /CFM /AESV2 /AuthEvent /DocOpen /Length 16 >> >> /StmF /StdCF /StrF /StdCF';
  return { encrypt, dictionary: `<< /Filter /Standard ${how} /O ${hex(owner)} /U ${hex(user)} /P -4 >>` };
}

const HEIGHT = 792;
export function makePdf(pages: readonly Page[], opts: PdfOptions = {}): Uint8Array {
  const id = md5(latin(`cuadra-${pages.length}`));
  const secret = opts.password === undefined ? null : lock(opts.password, opts.cipher ?? 'aes', id);
  const objects: Buffer[] = [];
  const add = (body: string | Buffer): number => objects.push(typeof body === 'string' ? latin(body) : body);
  const stream = (dictionary: string, data: Buffer): number => {
    const bytes = secret === null ? data : secret.encrypt(objects.length + 1, data);
    return add(Buffer.concat([latin(`<< ${dictionary} /Length ${bytes.length} >>\nstream\n`), bytes, latin('\nendstream')]));
  };
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(''); // las páginas, cuando se sepa cuántas son
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const kids = pages.map((ops, n) => {
    const escape = (s: string) => s.replace(/[\\()]/g, '\\$&');
    const art = opts.art?.[n];
    const images = art?.images ?? [];
    const drawn = images.map(({ at: [x, y, w, h] }, i) => `q ${w} 0 0 ${h} ${x} ${y} cm /I${i} Do Q`);
    const words = ops.map((o) => `BT /F ${o.size} Tf 1 0 0 1 ${o.x.toFixed(2)} ${(HEIGHT - o.y).toFixed(2)} Tm (${escape(o.text)}) Tj ET`);
    const upright = [...drawn, ...(art?.raw === undefined ? [] : [art.raw]), ...words].join('\n');
    const turn = opts.rotated === true ? `0 1 -1 0 ${HEIGHT} 0` : opts.sideways === true ? '0 0.77 -0.77 0 612 0' : null;
    const content = opts.scanned === true ? stream('', latin('q 612 0 0 792 0 0 cm /I Do Q')) : stream('', latin(turn === null ? upright : `q ${turn} cm\n${upright}\nQ`));
    const objectsOfImages = opts.scanned === true
      ? [`/I ${stream('/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8', Buffer.from([200, 220, 220, 200]))} 0 R`]
      : images.map((image, i) => `/I${i} ${stream(`/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ${image.dictionary}`, Buffer.from(image.data))} 0 R`);
    const box = opts.rotated === true ? `/MediaBox [0 0 ${HEIGHT} 612] /Rotate 90` : `/MediaBox [0 0 612 ${HEIGHT}]`;
    return add(`<< /Type /Page /Parent 2 0 R ${box} /Contents ${content} 0 R /Resources << /Font << /F 3 0 R >>${objectsOfImages.length === 0 ? '' : ` /XObject << ${objectsOfImages.join(' ')} >>`} >> >>`);
  });
  objects[1] = latin(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`);
  const encrypt = secret === null ? null : add(secret.dictionary);
  const out: Buffer[] = [latin('%PDF-1.6\n%\xe2\xe3\xcf\xd3\n')];
  let at = out[0]!.length;
  const offsets = objects.map((body, i) => {
    const full = Buffer.concat([latin(`${i + 1} 0 obj\n`), body, latin('\nendobj\n')]);
    out.push(full);
    at += full.length;
    return at - full.length;
  });
  out.push(latin(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /ID [${hex(id)} ${hex(id)}]${encrypt === null ? '' : ` /Encrypt ${encrypt} 0 R`} >>\nstartxref\n${at}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(out));
}

// ── La hoja ───────────────────────────────────────────────────────────────────────────

export class Sheet {
  pages: Page[] = [[]];
  y = 40;
  size = 8;
  left(text: string, x: number, y = this.y): this {
    this.pages.at(-1)!.push({ text, x, y, size: this.size });
    return this;
  }
  right(text: string, edge: number, y = this.y): this {
    return this.left(text, edge - widthOf(text, this.size), y);
  }
  center(text: string, middle: number, y = this.y): this {
    return this.left(text, middle - widthOf(text, this.size) / 2, y);
  }
  down(by: number): this {
    this.y += by;
    return this;
  }
  next(y = 50): this {
    this.pages.push([]);
    this.y = y;
    return this;
  }
}

const FIGURE = /^[(-]?(?:RD\$ |US\$ )?[\d.,]+\d\)?(?:-| CR)?$/;
/** Lo mismo, columna a columna: primero todo lo de la izquierda. */
const byColumns = (pages: readonly Page[]): Page[] =>
  pages.map((ops) => ops.map((o) => (FIGURE.test(o.text) ? { ...o, y: o.y + 0.8 } : o)).sort((a, b) => a.x - b.x || a.y - b.y));

// ── Lo que dicen ──────────────────────────────────────────────────────────────────────

export interface PaperLine {
  date: string;
  amountMinor: number;
  description: string;
  reference: string;
  balanceMinor: number;
  page: number;
}
export interface PaperTruth {
  currency: string | null;
  openingMinor: number;
  closingMinor: number;
  lines: PaperLine[];
}
export interface Paper {
  name: string;
  /** Las compras vienen en positivo: es lo que se debe. */
  card?: true;
  /** Trae el saldo de cada línea. */
  running: boolean;
  pages: Page[];
  truth: PaperTruth[];
}

const OUT = ['COMPRA SUPERMERCADO EL SOL', 'RETIRO CAJERO AV. CENTRAL', 'PAGO LUZ', 'PAGO INTERNET HOGAR', 'IMPUESTO 0.15%', 'COMPRA COMBUSTIBLE ESTACION NORTE', 'TRANSFERENCIA A PEDRO EJEMPLO', 'CARGO MANEJO DE CUENTA', 'COMPRA FARMACIA LA CARIDAD'];
const IN = ['DEPOSITO EN EFECTIVO', 'TRANSFERENCIA RECIBIDA DE ANA EJEMPLO', 'PAGO RECIBIDO NOMINA DEMO', 'INTERES GANADO'];
const SHOPS = ['TIENDA LA ESQUINA', 'RESTAURANTE EL FARO', 'LIBRERIA DEMO', 'FERRETERIA EL CLAVO', 'SUSCRIPCION MUSICA'];

function random(seed: number): (n: number) => number {
  let s = seed;
  return (n) => (s = (s * 48271) % 2147483647) % n;
}
interface Making {
  seed: number;
  count: number;
  /** Mes que cierra el papel. */
  month?: string;
  opening?: number;
  small?: boolean;
  /** Lo más que entra de una vez. */
  most?: number;
  out?: readonly string[];
  into?: readonly string[];
}
function movements({ seed, count, month = '2026-11', opening, small = false, most = 30_000_00, out = OUT, into = IN }: Making): PaperTruth {
  const rnd = random(seed);
  const openingMinor = opening ?? 25_000_00 + rnd(50_000_00);
  let balance = openingMinor;
  const lines = Array.from({ length: count }, (_, i): PaperLine => {
    const credit = rnd(4) === 0;
    const amountMinor = (credit ? 1 : -1) * (5_00 + rnd(small ? 90_00 : credit ? most : 4_000_00));
    balance += amountMinor;
    const list = credit ? into : out;
    return { date: `${month}-${String(1 + Math.floor((i * 28) / count)).padStart(2, '0')}`, amountMinor, balanceMinor: balance, description: list[rnd(list.length)]!, reference: String(100_000 + rnd(899_999)), page: 1 };
  });
  return { currency: null, openingMinor, closingMinor: balance, lines };
}

const money = (minor: number, comma = false): string => {
  const [int, dec] = (Math.abs(minor) / 100).toFixed(2).split('.') as [string, string];
  return `${int.replace(/\B(?=(\d{3})+$)/g, comma ? '.' : ',')}${comma ? ',' : '.'}${dec}`;
};
const signed = (minor: number): string => `${minor < 0 ? '-' : ''}${money(minor)}`;
const MONTHS = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
const slash = (iso: string): string => iso.split('-').reverse().join('/');
const word = (iso: string): string => `${iso.slice(8)} ${MONTHS[Number(iso.slice(5, 7)) - 1]!}`;

/** Débito, crédito y balance en tres columnas; la cabecera se repite en cada página y el pie también. */
function threeColumns(): Paper {
  const t = movements({ seed: 11, count: 96 });
  const s = new Sheet();
  const head = () => s.left('FECHA', 40).left('REFERENCIA', 105).left('DESCRIPCIÓN', 180).right('DÉBITO', 440).right('CRÉDITO', 505).right('BALANCE', 572).down(16);
  s.left('Banco Ejemplo del Caribe', 40).down(20).left('Cuenta de ahorros No. 000-123456-7', 40).down(14).left('Del 01/11/2026 al 30/11/2026     Moneda: RD$', 40).down(14).left(`Balance anterior: RD$ ${money(t.openingMinor)}`, 40).down(22);
  head();
  for (const l of t.lines) {
    if (s.y > 700) {
      s.left('Banco Ejemplo del Caribe. Línea de ayuda 000-000-0000', 40, 750).left(`Página ${s.pages.length} de 3`, 500, 750).next();
      s.left('Cuenta de ahorros No. 000-123456-7', 40).down(16);
      head();
    }
    l.page = s.pages.length;
    s.left(slash(l.date), 40).left(l.reference, 105).left(l.description, 180).right(money(l.amountMinor), l.amountMinor < 0 ? 440 : 505).right(money(l.balanceMinor), 572).down(15.5);
  }
  s.down(12).left(`Balance final: RD$ ${money(t.closingMinor)}`, 40);
  t.currency = 'DOP';
  return { name: 'debito-credito', running: true, pages: s.pages, truth: [t] };
}

/** Un solo monto con su signo y sin saldo por línea; los saldos, en un cuadro con su etiqueta encima. */
function oneSigned(): Paper {
  const t = movements({ seed: 23, count: 40 });
  const s = new Sheet();
  s.left('Cooperativa La Palma de Prueba', 40).down(18).left('Cuenta corriente: 77-0009988-1', 40).down(20);
  s.right('Saldo inicial', 160).right('Total créditos', 270).right('Total débitos', 380).right('Saldo final', 490).down(12);
  const sum = (sign: number) => t.lines.filter((l) => l.amountMinor * sign > 0).reduce((n, l) => n + l.amountMinor, 0);
  s.right(money(t.openingMinor), 160).right(money(sum(1)), 270).right(money(sum(-1)), 380).right(money(t.closingMinor), 490).down(26);
  const head = () => s.left('Fecha', 40).left('No. documento', 110).left('Concepto', 200).right('Importe', 560).down(16);
  head();
  for (const l of t.lines) {
    if (s.y > 720) {
      s.next();
      head();
    }
    l.page = s.pages.length;
    s.left(slash(l.date).replaceAll('/', '-'), 40).left(l.reference, 110).left(l.description, 200).right(signed(l.amountMinor), 560).down(18);
  }
  return { name: 'un-monto', running: false, pages: s.pages, truth: [t] };
}

/** Un monto, saldo corrido, el concepto en dos renglones y el menos detrás («1,200.00-»). La cabecera sale una vez. */
function twoLines(): Paper {
  const t = movements({ seed: 37, count: 44 });
  const s = new Sheet();
  s.left('Banco Quisqueya Ficticio', 40).down(18).left('Cuenta 9600-004455-2   Corte: 30 nov 2026', 40).down(14).left(`Saldo inicial ${money(t.openingMinor)}`, 40).down(24);
  s.left('FECHA', 40).left('VALOR', 100).left('CONCEPTO', 160).right('MONTO', 480).right('SALDO', 572).down(16);
  for (const l of t.lines) {
    if (s.y > 700) s.left('Continúa en la página siguiente', 240, 760).next();
    l.page = s.pages.length;
    const day = `${word(l.date).toLowerCase()} 2026`;
    s.left(day, 40).left(day, 100).left(l.description, 160).right(`${money(l.amountMinor)}${l.amountMinor < 0 ? '-' : ''}`, 480).right(money(l.balanceMinor), 572).down(10);
    s.left(`Ref. ${l.reference} Banca por internet`, 160).down(15);
    l.description = `${l.description} Ref. ${l.reference} Banca por internet`;
    l.reference = '';
  }
  s.down(10).left(`Saldo final ${money(t.closingMinor)}`, 40);
  return { name: 'dos-renglones', running: true, pages: s.pages, truth: [t] };
}

/** Dos cuentas en el mismo papel, una en pesos y otra en dólares, cada una con su título y sus saldos. */
function twoCurrencies(): Paper {
  const pesos = movements({ seed: 41, count: 38 });
  const dollars = movements({ seed: 43, count: 9, opening: 800_00, small: true });
  const s = new Sheet();
  s.left('Banco Ejemplo del Caribe', 40).down(16).left('Estado consolidado del 01/11/2026 al 30/11/2026', 40).down(24);
  for (const [t, title, code] of [[pesos, 'Cuenta en pesos (RD$) 000-555111-2', 'DOP'], [dollars, 'Cuenta en dólares (US$) 000-555222-9', 'USD']] as const) {
    t.currency = code;
    const head = () => s.left('Fecha', 40).left('Referencia', 100).center('Descripción', 270).right('Retiros', 430).right('Depósitos', 500).right('Saldo', 572).down(15);
    if (s.y > 640) s.next();
    s.left(title, 40).down(14).left('Saldo anterior', 40).right(money(t.openingMinor), 200).down(18);
    head();
    for (const l of t.lines) {
      if (s.y > 700) {
        s.next();
        head();
      }
      l.page = s.pages.length;
      s.left(slash(l.date), 40).left(l.reference, 100).left(l.description, 165).right(money(l.amountMinor), l.amountMinor < 0 ? 430 : 500).right(money(l.balanceMinor), 572).down(14);
    }
    s.left('Saldo final', 165).right(money(t.closingMinor), 572).down(30);
  }
  return { name: 'dos-monedas', running: true, pages: s.pages, truth: [pesos, dollars] };
}

/** Tarjeta con corte, límite y fecha de pago; las fechas sin año, los pagos con «CR» y una columna por moneda. */
function card(): Paper {
  const make = (seed: number, count: number, opening: number, small: boolean) => movements({ seed, count, month: '2026-12', opening: -opening, small, most: 6_000_00, out: SHOPS, into: ['PAGO RECIBIDO GRACIAS'] });
  const [pesos, dollars] = [make(53, 26, 18_500_00, false), make(59, 7, 120_00, true)];
  pesos.currency = 'DOP';
  dollars.currency = 'USD';
  // El papel cierra en enero: las primeras compras son del año anterior.
  for (const l of [...pesos.lines, ...dollars.lines]) if (Number(l.date.slice(8)) <= 12) l.date = `2027-01-${l.date.slice(8)}`;
  const all = [...pesos.lines.map((l) => ({ l, usd: false })), ...dollars.lines.map((l) => ({ l, usd: true }))].sort((a, b) => a.l.date.localeCompare(b.l.date));
  const s = new Sheet();
  s.left('Tarjeta Demo Clásica', 40).down(16).left('Tarjeta número ****-****-****-4321', 40).down(20);
  s.left('Fecha de corte', 40).left('Fecha límite de pago', 170).left('Límite de crédito', 320).down(11).left('12/01/2027', 40).left('06/02/2027', 170).left('RD$ 100,000.00', 320).down(20);
  s.left('Balance anterior', 40).right(`RD$ ${money(pesos.openingMinor)}`, 260).right(`US$ ${money(dollars.openingMinor)}`, 360).down(12);
  s.left('Balance al corte', 40).right(`RD$ ${money(pesos.closingMinor)}`, 260).right(`US$ ${money(dollars.closingMinor)}`, 360).down(12);
  s.left('Pago mínimo', 40).right('RD$ 1,250.00', 260).right('US$ 10.00', 360).down(26);
  s.left('FECHA', 40).left('FECHA', 95).right('MONTO', 480).right('MONTO', 565).down(9).left('TRANS.', 40).left('POSTEO', 95).left('DESCRIPCIÓN', 160).right('RD$', 480).right('US$', 565).down(15);
  for (const { l, usd } of all) {
    l.page = s.pages.length;
    s.left(word(l.date), 40).left(word(l.date), 95).left(l.description, 160).right(`${money(l.amountMinor)}${l.amountMinor > 0 ? ' CR' : ''}`, (usd ? 565 : 480) + (l.amountMinor > 0 ? widthOf(' CR', 8) : 0)).down(14);
    l.reference = '';
  }
  s.down(10).left('Este papel es de mentira. Úselo solo para probar.', 40);
  for (const t of [pesos, dollars]) t.lines.sort((a, b) => a.date.localeCompare(b.date));
  return { name: 'tarjeta', card: true, running: false, pages: s.pages, truth: [pesos, dollars] };
}

/** Coma decimal, de lo más nuevo a lo más viejo, con arrastre y total en cada página. */
function commas(): Paper {
  const t = movements({ seed: 61, count: 70, opening: 1_200_000_00 });
  const s = new Sheet();
  s.left('Caja Rural del Ejemplo', 40).down(18).left('Producto: 30-112233-4', 40).down(24);
  const head = () => s.left('Fecha', 40).left('Detalle', 120).right('Cargos', 420).right('Abonos', 495).right('Saldo', 572).down(16);
  head();
  for (const l of [...t.lines].reverse()) {
    if (s.y > 700) {
      s.left('Viene a la página siguiente', 120).right(money(l.balanceMinor, true), 572).next();
      head();
    }
    l.page = s.pages.length;
    s.left(slash(l.date).replace('/2026', '/26'), 40).left(l.description, 120).right(money(l.amountMinor, true), l.amountMinor < 0 ? 420 : 495).right(money(l.balanceMinor, true), 572).down(15);
    l.reference = '';
  }
  s.left('TOTALES', 120).right('0,00', 420).right('0,00', 495);
  return { name: 'coma-decimal', running: true, pages: s.pages, truth: [t] };
}

/** Sin cabecera, y la fecha y el concepto escritos en un solo trozo, con espacios en medio. */
function plainLines(): Paper {
  const t = movements({ seed: 71, count: 30 });
  const s = new Sheet();
  s.left('Resumen de cuenta 44-556677-8', 40).down(18).left(`Saldo anterior: ${money(t.openingMinor)}`, 40).down(20);
  for (const l of t.lines) {
    s.left(`${slash(l.date)}  ${l.description}`, 40).right(signed(l.amountMinor), 470).right(money(l.balanceMinor), 572).down(14);
    l.reference = '';
  }
  s.down(8).left(`Saldo final: ${money(t.closingMinor)}`, 40);
  return { name: 'sin-cabecera', running: true, pages: s.pages, truth: [t] };
}

/** Los saldos y el total van fechados, como un movimiento más, y las fechas con el mes en letras. */
function datedBalances(): Paper {
  const t = movements({ seed: 89, count: 24 });
  const s = new Sheet();
  const day = (iso: string) => `${word(iso).toLowerCase()} 2026`;
  s.left('Banco Cibao de Mentira', 40).down(18).left('Cuenta 12-000777-3', 40).down(24);
  s.left('FECHA', 40).left('CONCEPTO', 130).right('CARGOS', 420).right('ABONOS', 495).right('SALDO', 572).down(16);
  s.left('01 nov 2026', 40).left('SALDO ANTERIOR', 130).right(money(t.openingMinor), 572).down(15);
  for (const l of t.lines) {
    s.left(day(l.date), 40).left(l.description, 130).right(money(l.amountMinor), l.amountMinor < 0 ? 420 : 495).right(money(l.balanceMinor), 572).down(15);
    l.reference = '';
  }
  const sum = (sign: number) => t.lines.filter((l) => l.amountMinor * sign > 0).reduce((n, l) => n + l.amountMinor, 0);
  s.left('30 nov 2026', 40).left('TOTAL DEL PERIODO', 130).right(money(sum(-1)), 420).right(money(sum(1)), 495).down(15);
  s.left('30 nov 2026', 40).left('BALANCE AL CORTE', 130).right(money(t.closingMinor), 572);
  return { name: 'saldos-fechados', running: true, pages: s.pages, truth: [t] };
}

/** De muchas páginas, para medir. */
export function longPaper(pages: number): Paper {
  const t = movements({ seed: 83, count: pages * 40 });
  const s = new Sheet();
  s.left('Banco Ejemplo del Caribe', 40).down(14).left(`Balance anterior: RD$ ${money(t.openingMinor)}`, 40).down(20);
  t.lines.forEach((l, i) => {
    if (i % 40 === 0) {
      if (i > 0) s.next();
      s.left('FECHA', 40).left('REFERENCIA', 105).left('DESCRIPCIÓN', 180).right('DÉBITO', 440).right('CRÉDITO', 505).right('BALANCE', 572).down(16);
    }
    l.page = s.pages.length;
    s.left(slash(l.date), 40).left(l.reference, 105).left(l.description, 180).right(money(l.amountMinor), l.amountMinor < 0 ? 440 : 505).right(money(l.balanceMinor), 572).down(15.5);
  });
  t.currency = 'DOP';
  return { name: `largo-${pages}`, running: true, pages: s.pages, truth: [t] };
}

/** El mismo papel con una cifra cambiada: la línea `at` dice `byMinor` de más, y los saldos no se enteran. */
export function broken(paper: Paper, at: number, byMinor: number): Paper {
  const line = paper.truth[0]!.lines[at]!;
  const from = money(line.amountMinor);
  const to = money(Math.abs(line.amountMinor) + byMinor);
  let done = false;
  const pages = paper.pages.map((ops, n) => ops.map((o) => (!done && n + 1 === line.page && o.text === from ? ((done = true), { ...o, text: to }) : o)));
  return { ...paper, name: `${paper.name}-no-cuadra`, pages };
}

export const PAPERS: readonly Paper[] = [threeColumns(), oneSigned(), twoLines(), twoCurrencies(), card(), commas(), plainLines(), datedBalances()];
export const FLOWS = { renglones: (p: Paper) => p.pages, columnas: (p: Paper) => byColumns(p.pages) } as const;

if (process.argv[1]?.endsWith('gen-estados.ts') === true) {
  const dir = process.argv[2];
  if (dir === undefined) throw new Error('Falta la carpeta: node scripts/gen-estados.ts <carpeta>');
  mkdirSync(dir, { recursive: true });
  for (const p of PAPERS) for (const [flow, pages] of Object.entries(FLOWS)) writeFileSync(join(dir, `${p.name}-${flow}.pdf`), makePdf(pages(p)));
  writeFileSync(join(dir, 'con-clave.pdf'), makePdf(PAPERS[0]!.pages, { password: 'clave-de-ejemplo' }));
  writeFileSync(join(dir, 'escaneado.pdf'), makePdf([[], []], { scanned: true }));
  writeFileSync(join(dir, 'verdad.json'), JSON.stringify(PAPERS.map(({ name, truth }) => ({ name, truth })), null, 1));
  console.log(`Escritos en ${dir}`);
}
