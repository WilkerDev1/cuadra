// Cuánto mide un texto en Helvetica, la letra que todo lector de PDF trae puesta. Con esto se alinea y se parten renglones
// igual en la pantalla, en la impresora y en el archivo. Anchos de las métricas de Adobe, en milésimas del cuerpo.

/** Los que ocupan los códigos 32 a 126. */
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667,
  556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722,
  500, 500, 500, 334, 260, 334, 584,
];
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722,
  611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778,
  556, 556, 500, 389, 280, 389, 584,
];
/** Lo que no es letra con tilde: [normal, negrita]. */
const MORE: Record<string, readonly [number, number]> = {
  '¡': [333, 333], '¿': [611, 611], '«': [556, 556], '»': [556, 556], '·': [278, 278], 'º': [365, 365], 'ª': [370, 370], '°': [400, 400], '–': [556, 556], '—': [1000, 1000], '•': [350, 350], '€': [556, 556], '…': [1000, 1000],
  '‘': [222, 278], '’': [222, 278], '“': [333, 500], '”': [333, 500], '£': [556, 556], '©': [737, 737], '®': [737, 737], '×': [584, 584], '½': [834, 834], '¼': [834, 834], '¾': [834, 834], '²': [333, 333], '³': [333, 333], '±': [584, 584],
  'ß': [611, 611], 'æ': [889, 889], 'Æ': [1000, 1000], 'ø': [611, 611], 'Ø': [778, 778],
};

/** Códigos de WinAnsi (cp1252) por encima de 127 que no coinciden con los de Unicode. */
const WIN: Record<string, number> = {
  '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152, '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159,
};

const codeOf = (ch: string): number | null => {
  const c = ch.codePointAt(0)!;
  if ((c >= 32 && c <= 126) || (c >= 160 && c <= 255)) return c;
  return WIN[ch] ?? null;
};

/** El texto con solo lo que la letra sabe escribir: el menos tipográfico y los espacios finos cambian; un emoji se va. */
export function printable(text: string): string {
  let out = '';
  for (const ch of text.normalize('NFC')) {
    if (ch === '\u2212') out += '–';
    else if (/\s/u.test(ch)) out += ' ';
    else if (codeOf(ch) !== null) out += ch;
    else {
      // «ő» no está: queda «o».
      const base = ch.normalize('NFD').replace(/\p{M}/gu, '');
      if (base !== '' && [...base].every((b) => codeOf(b) !== null)) out += base;
    }
  }
  return out;
}

/** Los bytes de un texto ya pasado por `printable`. */
export const winAnsi = (text: string): number[] => [...text].map((ch) => codeOf(ch) ?? 63);

function charWidth(ch: string, bold: boolean): number {
  const more = MORE[ch];
  if (more !== undefined) return more[bold ? 1 : 0];
  const table = bold ? BOLD : REGULAR;
  const direct = table[ch.charCodeAt(0) - 32];
  if (direct !== undefined) return direct;
  const base = ch.normalize('NFD').charCodeAt(0) - 32; // «ñ» mide lo que «n»
  return table[base] ?? 556;
}

/** En la misma unidad que `size`. */
export function textWidth(text: string, size: number, bold = false): number {
  let sum = 0;
  for (const ch of text) sum += charWidth(ch, bold);
  return (sum * size) / 1000;
}

/** Parte un texto en renglones que caben. Respeta los saltos que traiga y corta la palabra que no quepa sola. */
export function wrapText(text: string, width: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = '';
    for (let word of printable(raw).split(' ').filter((w) => w !== '')) {
      const joined = line === '' ? word : `${line} ${word}`;
      if (textWidth(joined, size, bold) <= width) {
        line = joined;
        continue;
      }
      if (line !== '') lines.push(line);
      while (textWidth(word, size, bold) > width && word.length > 1) {
        let cut = word.length - 1;
        while (cut > 1 && textWidth(word.slice(0, cut), size, bold) > width) cut -= 1;
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      line = word;
    }
    lines.push(line);
  }
  while (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}
