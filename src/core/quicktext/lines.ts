// Del texto pegado a sus renglones: viñetas, encabezados («Ayer:», «Gastos:»), mensajes de varias líneas y ruido.
import { isBankMessage, isDeclined, isLabelledLine } from './bank';
import type { IgnoredReason, Span } from './types';

/** Tope de lectura: de sobra para una lista larga y acotado para que pegar un libro entero no congele la pantalla. */
export const MAX_TEXT = 20_000;
export const MAX_ENTRIES = 300;

export interface Entry extends Span {
  bank: boolean;
  /** Fecha y hora que antepone una conversación exportada: `[21/12/26, 9:15 a. m.] Ana: …`. */
  stamp: Span | null;
}

export interface SplitResult {
  entries: Entry[];
  ignored: Array<{ span: Span; reason: IgnoredReason }>;
  truncated: boolean;
}

const BULLET = /^ *(?:(?:[-*•·–—▪●◦✓✔☑]|\d{1,2}[.)]|\[[ x]?\])(?= ) *)+/;
const CHAT = /^\[?(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}),? \d{1,2}:\d{2}(?::\d{2})?(?: ?[ap]\.? ?m\.?)?\]?(?: -)? ?[^:\n]{1,40}: /;

function trim(folded: string, s: Span): Span {
  let { start, end } = s;
  while (start < end && /\s/.test(folded[start]!)) start += 1;
  while (end > start && /\s/.test(folded[end - 1]!)) end -= 1;
  return { start, end };
}

function linesOf(folded: string): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const line of folded.split('\n')) {
    out.push({ start: at, end: at + line.length });
    at += line.length + 1;
  }
  return out;
}

/** `hasMoney` dice si un trozo trae un monto claro (lo sabe el lector de montos). */
export function splitEntries(folded: string, hasMoney: (s: Span) => boolean): SplitResult {
  const entries: Entry[] = [];
  const ignored: SplitResult['ignored'] = [];
  const blocks: Span[][] = [[]];
  for (const line of linesOf(folded)) {
    const s = trim(folded, line);
    if (s.start === s.end) blocks.push([]);
    else blocks.at(-1)!.push(s);
  }
  for (const block of blocks) {
    if (block.length === 0) continue;
    const whole = { start: block[0]!.start, end: block.at(-1)!.end };
    const text = folded.slice(whole.start, whole.end);
    const labelled = block.filter((l) => isLabelledLine(folded.slice(l.start, l.end))).length;
    // Un aviso de varias líneas es un solo movimiento, aunque cada dato vaya en la suya.
    const single = block.length > 1 && !text.includes('|') && (labelled >= 2 || isBankMessage(text)) && block.filter(hasMoney).length <= 1;
    for (const line of single ? [whole] : block) {
      const lineText = folded.slice(line.start, line.end);
      if (!/[a-z0-9]/.test(lineText)) {
        ignored.push({ span: line, reason: 'noise' });
        continue;
      }
      const bank = single || isBankMessage(lineText);
      if (bank && isDeclined(lineText)) {
        ignored.push({ span: line, reason: 'declined' });
        continue;
      }
      const chat = CHAT.exec(lineText);
      let start = line.start + (chat?.[0].length ?? 0);
      const bullet = BULLET.exec(folded.slice(start, line.end));
      if (bullet !== null && !single) start += bullet[0].length;
      const stampAt = chat === null ? 0 : line.start + chat[0].indexOf(chat[1]!);
      entries.push({ start, end: line.end, bank, stamp: chat === null ? null : { start: stampAt, end: stampAt + chat[1]!.length } });
    }
  }
  return { entries: entries.slice(0, MAX_ENTRIES), ignored, truncated: entries.length > MAX_ENTRIES };
}

export const isTotalLine = (foldedLine: string): boolean => /^(?:sub ?)?total(?:es)?(?![a-z])|^suma(?: total)?(?![a-z])/.test(foldedLine);

