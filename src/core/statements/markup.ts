// Etiquetas de OFX (SGML con etiquetas sin cerrar, o XML) y de CAMT (XML). Un recorrido hacia delante, sin
// expresiones que retrocedan, sin DTD y sin entidades propias: un archivo hostil no puede hacerlo crecer.
import { fileInvalid } from './limits';

export interface Element {
  /** Sin prefijo de espacio de nombres. */
  name: string;
  attrs: string;
  text: string;
  children: Element[];
}

const MAX_DEPTH = 64;
const MAX_ELEMENTS = 1_000_000;

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodeEntities = (s: string): string =>
  !s.includes('&')
    ? s
    : s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,4}));/gi, (all, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
        if (name !== undefined) return NAMED[name.toLowerCase()] ?? all;
        const code = dec !== undefined ? Number(dec) : Number.parseInt(hex!, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      });

/**
 * Texto → árbol. En SGML, una etiqueta con texto detrás es una hoja y no hace falta cerrarla; tampoco una que en todo
 * el documento nunca se cierra. Los nombres salen en mayúsculas en SGML (OFX no distingue) y tal cual en XML.
 */
export function readMarkup(source: string, mode: 'sgml' | 'xml'): Element {
  const nameOf = (raw: string) => (mode === 'sgml' ? raw.toUpperCase() : raw.slice(raw.indexOf(':') + 1));
  const closed = new Set<string>();
  if (mode === 'sgml') for (const m of source.matchAll(/<\/([A-Za-z0-9._]{1,80})\s*>/g)) closed.add(m[1]!.toUpperCase());

  const root: Element = { name: '', attrs: '', text: '', children: [] };
  const stack: Element[] = [root];
  let count = 0;
  let at = 0;
  const skipTo = (end: string, from: number): number => {
    const i = source.indexOf(end, from);
    if (i < 0) throw fileInvalid('broken');
    return i + end.length;
  };
  while (at < source.length) {
    const open = source.indexOf('<', at);
    const text = source.slice(at, open < 0 ? source.length : open);
    if (text.trim() !== '') stack.at(-1)!.text += decodeEntities(text);
    if (open < 0) break;
    if (source.startsWith('<!--', open)) {
      at = skipTo('-->', open);
      continue;
    }
    if (source.startsWith('<![CDATA[', open)) {
      at = skipTo(']]>', open);
      stack.at(-1)!.text += source.slice(open + 9, at - 3);
      continue;
    }
    if (source[open + 1] === '?') {
      at = skipTo('>', open);
      continue;
    }
    if (source[open + 1] === '!') {
      // Un DTD propio no hace falta para un extracto y es la vía clásica de ataque: no se lee.
      const end = skipTo('>', open);
      if (source.slice(open, end).includes('[')) throw fileInvalid('broken', { field: 'doctype' });
      at = end;
      continue;
    }
    const end = source.indexOf('>', open);
    if (end < 0) throw fileInvalid('broken');
    at = end + 1;
    const tag = source.slice(open + 1, end);
    if (tag.startsWith('/')) {
      const name = nameOf(tag.slice(1).trim());
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.name === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const m = /^([A-Za-z_][\w.:-]*)/.exec(tag);
    if (m === null) continue; // «<» suelto en un texto
    count += 1;
    if (count > MAX_ELEMENTS) throw fileInvalid('too_large');
    const name = nameOf(m[1]!);
    const element: Element = { name, attrs: tag.slice(m[1]!.length), text: '', children: [] };
    stack.at(-1)!.children.push(element);
    if (tag.endsWith('/')) continue;
    if (mode === 'sgml') {
      const next = source.indexOf('<', at);
      const value = source.slice(at, next < 0 ? source.length : next);
      if (value.trim() !== '' || !closed.has(name)) {
        element.text = decodeEntities(value);
        at = next < 0 ? source.length : next;
        continue;
      }
    }
    if (stack.length >= MAX_DEPTH) throw fileInvalid('broken', { field: 'depth' });
    stack.push(element);
  }
  return root;
}

/** Todos los elementos con ese nombre, sin entrar en los que ya casan. */
export function findAll(from: Element, name: string): Element[] {
  const out: Element[] = [];
  const pending = [...from.children].reverse();
  while (pending.length > 0) {
    const e = pending.pop()!;
    if (e.name === name) out.push(e);
    else for (let i = e.children.length - 1; i >= 0; i--) pending.push(e.children[i]!);
  }
  return out;
}

/** El hijo que se alcanza por esa ruta. */
export function child(from: Element | undefined, ...path: string[]): Element | undefined {
  let e = from;
  for (const name of path) e = e?.children.find((c) => c.name === name);
  return e;
}
export const textAt = (from: Element | undefined, ...path: string[]): string => child(from, ...path)?.text.trim() ?? '';
